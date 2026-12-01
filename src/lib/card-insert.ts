import "server-only";
import sharp from "sharp";
import QRCode from "qrcode";
import { PDFDocument, degrees } from "pdf-lib";
import { renderTextPng, escapePango } from "@/lib/text-render";

/**
 * Server-side A5 fold-card insert as a print-ready PDF. Rendered entirely with
 * sharp (raster halves) + pdf-lib (A5 page assembly) — no headless browser —
 * so it prints identically from any browser/device (Safari's print engine was
 * blanking the CSS version). One A5 page per card: the front cover on the
 * bottom half, the activation/inside on the top half (rotated 180° so it reads
 * upright once the sheet is folded in half).
 */

const DPI = 300;
const MM = DPI / 25.4; // px per mm
const HALF_W = Math.round(148 * MM); // A5 width
const HALF_H = Math.round(105 * MM); // half of A5 height
const PT_PER_MM = 72 / 25.4;

type Stop = { off: number; color: string };
export type InsertTheme = {
  coverStops: Stop[];
  accent: string; // step badges / kicker on the inside
  kicker: string; // "WELCOME" on the cover
  brandName: string;
  footerUrl: string;
  stripStops?: Stop[]; // optional gradient strip along the cover bottom
  /** Optional two-tone Pango wordmark (Avenir Black) for dark backgrounds. */
  wordmark?: string;
  /** Optional two-tone wordmark for light backgrounds (e.g. the envelope). */
  wordmarkLight?: string;
};

export const INSERT_THEMES: Record<string, InsertTheme> = {
  default: {
    coverStops: [
      { off: 0, color: "#6366f1" },
      { off: 55, color: "#4f46e5" },
      { off: 100, color: "#3525cd" },
    ],
    accent: "#4f46e5",
    kicker: "#c7d2fe",
    brandName: "Pixcards",
    footerUrl: "pixcards.co.uk",
  },
  perspective: {
    coverStops: [
      { off: 0, color: "#1a2046" },
      { off: 60, color: "#0f1330" },
      { off: 100, color: "#0a0d22" },
    ],
    accent: "#4f46e5",
    kicker: "#c7ec4f",
    brandName: "PERSPECTIVE STUDIO",
    footerUrl: "perspectivestudio.co.uk",
    stripStops: [
      { off: 0, color: "#c7ec4f" },
      { off: 50, color: "#5aa0e0" },
      { off: 100, color: "#ff5a1f" },
    ],
  },
  possabilities: {
    coverStops: [
      { off: 0, color: "#3f2160" },
      { off: 55, color: "#341a52" },
      { off: 100, color: "#2b1547" },
    ],
    accent: "#e0007a",
    kicker: "#4fd1c5",
    brandName: "PossAbilities",
    footerUrl: "possabilities.org.uk",
    wordmark: `<span foreground="#4fd1c5">Poss</span><span foreground="#ffffff">Abilities</span>`,
    wordmarkLight: `<span foreground="#e0007a">Poss</span><span foreground="#550068">Abilities</span>`,
    stripStops: [
      { off: 0, color: "#16a79f" },
      { off: 100, color: "#e0007a" },
    ],
  },
};

/**
 * Resolve the carrier/insert theme key for a card owner. Brand presets
 * (pa-colourbar/-wave/-bigpink, possabilities, perspective) map to their
 * brand; a custom card falls back to the owner's email domain, so a
 * PossAbilities staffer's insert is PossAbilities-branded even when they've
 * customised their card. Keys are shared by the PDF (INSERT_THEMES) and the
 * on-screen insert page (its own THEMES map).
 */
export function insertThemeKeyFor(
  cardPreset?: string | null,
  email?: string | null,
): "default" | "perspective" | "possabilities" {
  const p = (cardPreset ?? "").toLowerCase();
  if (p === "perspective") return "perspective";
  if (p === "possabilities" || p.startsWith("pa-")) return "possabilities";
  const domain = (email ?? "").split("@")[1]?.toLowerCase() ?? "";
  if (domain === "possabilities.org.uk") return "possabilities";
  if (domain.includes("perspectivestudio")) return "perspective";
  return "default";
}

const INK = "#191c1e";
const MUTED = "#5b6166";
const FAINT = "#9aa0a6";

const GREETINGS = [
  { kicker: "PSST… IT'S HERE", title: "Well, hello there", body: "Your brand-new card has landed. The era of “hang on, I think I’ve got one somewhere…” is officially over." },
  { kicker: "DRUMROLL PLEASE", title: "Ta-da!", body: "Meet the only business card you’ll never have to reprint. Tap it, flaunt it, watch people go “ooh”." },
  { kicker: "SPECIAL DELIVERY", title: "It’s heeere!", body: "One tap and your details fly straight to their phone. No app, no fuss, no fumbling for a pen." },
  { kicker: "ABRACADABRA", title: "Surprise!", body: "You just got 100% more memorable. Give it a tap and let the little bit of magic do the talking." },
];
function pickGreeting(seed: string) {
  let sum = 0;
  for (let i = 0; i < seed.length; i++) sum += seed.charCodeAt(i);
  return GREETINGS[sum % GREETINGS.length];
}

function gradientSvgDef(id: string, stops: Stop[], horizontal = false): string {
  const inner = stops
    .map((s) => `<stop offset="${s.off}%" stop-color="${s.color}"/>`)
    .join("");
  const dir = horizontal ? 'x1="0" y1="0" x2="1" y2="0"' : 'x1="0" y1="0" x2="1" y2="1"';
  return `<linearGradient id="${id}" ${dir}>${inner}</linearGradient>`;
}

/** Composite one text block onto a base at a top-left (px). Returns the y after it. */
async function place(
  layers: sharp.OverlayOptions[],
  block: { buf: Buffer; width: number; height: number },
  left: number,
  top: number,
): Promise<number> {
  layers.push({ input: block.buf, left: Math.round(left), top: Math.round(top) });
  return top + block.height;
}

/* ---------------- Tri-fold pocket geometry (A5 portrait, duplex) ----------
 * Panels top→bottom on the flat sheet: COVER (fold down), BASE, POCKET (fold
 * up). Roll/C-fold so both outer panels close onto the BASE's inside face.
 * Closed size = COVER_H. The card drops into the pocket (no cutting). */
const PANEL_W = HALF_W; // 148 mm
const COVER_H = Math.round(88 * MM);
const BASE_H = Math.round(88 * MM);
const POCKET_H = Math.round(34 * MM); // 88 + 88 + 34 = 210

/** Brand-gradient base for a panel of height `ph`. */
async function gradientPanel(theme: InsertTheme, ph: number, strip: number): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PANEL_W}" height="${ph}">
<defs>${gradientSvgDef("cov", theme.coverStops)}${theme.stripStops ? gradientSvgDef("strip", theme.stripStops, true) : ""}</defs>
<rect width="${PANEL_W}" height="${ph}" fill="url(#cov)"/>
<circle cx="${PANEL_W - 38 * MM}" cy="${-24 * MM}" r="${62 * MM}" fill="#ffffff" opacity="0.08"/>
<circle cx="${-16 * MM}" cy="${ph + 18 * MM}" r="${50 * MM}" fill="#ffffff" opacity="0.07"/>
${strip ? `<rect x="0" y="${ph - strip}" width="${PANEL_W}" height="${strip}" fill="url(#strip)"/>` : ""}
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** FRONT COVER (outside) — personalised greeting on the brand gradient. */
async function renderGreetingCover(theme: InsertTheme, firstName: string, ph = COVER_H): Promise<Buffer> {
  const pad = Math.round(14 * MM);
  const strip = theme.stripStops ? Math.round(4 * MM) : 0;
  const base = await gradientPanel(theme, ph, strip);
  const layers: sharp.OverlayOptions[] = [];
  const brand = theme.wordmark
    ? await renderTextPng({ markup: theme.wordmark, fontSize: 32, color: "#ffffff", font: "avenirblk", letterSpacing: 32 * -0.035 })
    : await renderTextPng({ text: theme.brandName, fontSize: 28, color: "#ffffff", font: "montserrat", bold: true, letterSpacing: 0.3 });
  await place(layers, brand, pad, pad);

  const hi = await renderTextPng({ text: `Hi ${firstName},`, fontSize: 70, color: "#ffffff", font: "montserrat", bold: true });
  const msg = await renderTextPng({ text: "Here’s your new digital business card — one tap shares all your details.", fontSize: 28, color: "#ffffff", width: PANEL_W - pad * 2 });
  let y = Math.round(ph * 0.4) - hi.height;
  y = await place(layers, hi, pad, y);
  await place(layers, msg, pad, y + 5 * MM);

  const url = await renderTextPng({ text: theme.footerUrl, fontSize: 22, color: "#ffffff", bold: true });
  layers.push({ input: url.buf, left: pad, top: Math.round(ph - strip - pad) });
  return sharp(base).composite(layers).png().toBuffer();
}

/** BACK COVER (outside) — brand gradient, centred wordmark + URL. */
async function renderBackCover(theme: InsertTheme, ph = BASE_H): Promise<Buffer> {
  const strip = theme.stripStops ? Math.round(4 * MM) : 0;
  const cx = PANEL_W / 2;
  const base = await gradientPanel(theme, ph, strip);
  const layers: sharp.OverlayOptions[] = [];
  const brand = theme.wordmark
    ? await renderTextPng({ markup: theme.wordmark, fontSize: 54, color: "#ffffff", font: "avenirblk", letterSpacing: 54 * -0.035 })
    : await renderTextPng({ text: theme.brandName, fontSize: 44, color: "#ffffff", font: "montserrat", bold: true, letterSpacing: 0.3 });
  layers.push({ input: brand.buf, left: Math.round(cx - brand.width / 2), top: Math.round(ph / 2 - brand.height / 2 - 4 * MM) });
  const url = await renderTextPng({ text: theme.footerUrl, fontSize: 24, color: "#ffffff", bold: true });
  layers.push({ input: url.buf, left: Math.round(cx - url.width / 2), top: Math.round(ph - strip - 14 * MM) });
  return sharp(base).composite(layers).png().toBuffer();
}

/** POCKET FRONT (inside) — the flap that folds up over the card's lower edge.
 *  Brand gradient with an accent lip at the top (the pocket mouth). */
async function renderPocketFront(theme: InsertTheme, ph = POCKET_H): Promise<Buffer> {
  const base = await gradientPanel(theme, ph, 0);
  const layers: sharp.OverlayOptions[] = [];
  // Thin accent line at the mouth of the pocket.
  const mouth = await sharp(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PANEL_W}" height="${Math.round(1.6 * MM)}"><rect width="${PANEL_W}" height="${Math.round(1.6 * MM)}" fill="${theme.accent}"/></svg>`,
  )).png().toBuffer();
  layers.push({ input: mouth, left: 0, top: 0 });
  const label = theme.wordmark
    ? await renderTextPng({ markup: theme.wordmark, fontSize: 24, color: "#ffffff", font: "avenirblk", letterSpacing: 24 * -0.035 })
    : await renderTextPng({ text: theme.brandName, fontSize: 22, color: "#ffffff", font: "montserrat", bold: true });
  layers.push({ input: label.buf, left: Math.round((PANEL_W - label.width) / 2), top: Math.round(ph / 2 - label.height / 2 + 1 * MM) });
  return sharp(base).composite(layers).png().toBuffer();
}

/** BASE INSIDE (behind the card) — mostly covered by the card; a small kicker
 *  sits above where the card's top edge lands. */
async function renderBaseInside(theme: InsertTheme, ph = BASE_H): Promise<Buffer> {
  const base = await sharp({ create: { width: PANEL_W, height: ph, channels: 4, background: "#ffffff" } }).png().toBuffer();
  const layers: sharp.OverlayOptions[] = [];
  const kicker = await renderTextPng({ text: "YOUR CARD", fontSize: 20, color: theme.accent, font: "montserrat", bold: true, letterSpacing: 4 });
  layers.push({ input: kicker.buf, left: Math.round((PANEL_W - kicker.width) / 2), top: Math.round(9 * MM) });
  return sharp(base).composite(layers).png().toBuffer();
}

/** INSIDE OF COVER: greeting, activation steps, QR, footer. */
async function renderInside(
  theme: InsertTheme,
  firstName: string,
  code: string,
  tapUrl: string,
  ph = COVER_H,
): Promise<Buffer> {
  const pad = Math.round(11 * MM);
  const g = pickGreeting(code + firstName);
  const base = await sharp({ create: { width: PANEL_W, height: ph, channels: 4, background: "#ffffff" } }).png().toBuffer();
  const layers: sharp.OverlayOptions[] = [];

  const kicker = await renderTextPng({ text: g.kicker, fontSize: 19, color: theme.accent, font: "montserrat", bold: true, letterSpacing: 3 });
  const title = await renderTextPng({ text: g.title, fontSize: 48, color: INK, font: "montserrat", bold: true });
  const bodyMarkup = firstName !== "there"
    ? `<span foreground="${INK}" weight="bold">Hey ${escapePango(firstName)} — </span>${escapePango(g.body)}`
    : escapePango(g.body);
  const body = await renderTextPng({ markup: bodyMarkup, fontSize: 25, color: MUTED, width: PANEL_W - pad * 2 });

  let y = pad;
  y = await place(layers, kicker, pad, y);
  y = await place(layers, title, pad, y + 2 * MM);
  y = await place(layers, body, pad, y + 3 * MM);

  const stepsX = pad;
  const stepsW = PANEL_W - pad * 2 - 34 * MM;
  let sy = y + 7 * MM;
  const heading = await renderTextPng({ text: "Up and running in seconds", fontSize: 26, color: INK, font: "montserrat", bold: true });
  sy = await place(layers, heading, stepsX, sy);
  sy += 4 * MM;

  const steps = [
    "Tap the card to the back of your phone — your profile opens. No app needed.",
    "No NFC? Point your camera at the QR code instead.",
    "Hit “Save contact”, then share your link anywhere.",
  ];
  const badge = Math.round(6 * MM);
  for (let i = 0; i < steps.length; i++) {
    const num = await renderTextPng({ text: String(i + 1), fontSize: 20, color: "#ffffff", font: "montserrat", bold: true });
    const circle = await sharp(Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${badge}" height="${badge}"><circle cx="${badge / 2}" cy="${badge / 2}" r="${badge / 2}" fill="${theme.accent}"/></svg>`,
    )).png().toBuffer();
    layers.push({ input: circle, left: stepsX, top: Math.round(sy) });
    layers.push({ input: num.buf, left: stepsX + Math.round((badge - num.width) / 2), top: Math.round(sy + (badge - num.height) / 2) });
    const txt = await renderTextPng({ text: steps[i], fontSize: 21, color: MUTED, width: stepsW - badge - 3 * MM });
    const h = await place(layers, txt, stepsX + badge + 3 * MM, sy);
    sy = Math.max(h, sy + badge) + 3 * MM;
  }

  const qrPx = Math.round(28 * MM);
  const qr = await QRCode.toBuffer(tapUrl, { width: qrPx, margin: 1, color: { dark: INK, light: "#ffffff" } });
  const qrX = PANEL_W - pad - qrPx;
  const qrY = y + 8 * MM;
  const plate = await sharp(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${qrPx + 4 * MM}" height="${qrPx + 4 * MM}"><rect width="${qrPx + 4 * MM}" height="${qrPx + 4 * MM}" rx="${2 * MM}" fill="#ffffff" stroke="#e6e8ea" stroke-width="${Math.round(0.4 * MM)}"/></svg>`,
  )).png().toBuffer();
  layers.push({ input: plate, left: Math.round(qrX - 2 * MM), top: Math.round(qrY - 2 * MM) });
  layers.push({ input: qr, left: qrX, top: Math.round(qrY) });

  const fy = ph - pad - 5 * MM;
  layers.push({ input: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PANEL_W - pad * 2}" height="2"><rect width="${PANEL_W - pad * 2}" height="2" fill="#e6e8ea"/></svg>`)).png().toBuffer(), left: pad, top: Math.round(fy) });
  const fl = await renderTextPng({ text: `Card ${code}`, fontSize: 17, color: FAINT });
  const fr = await renderTextPng({ text: theme.footerUrl, fontSize: 17, color: FAINT, bold: true });
  await place(layers, fl, pad, fy + 2.5 * MM);
  layers.push({ input: fr.buf, left: PANEL_W - pad - fr.width, top: Math.round(fy + 2.5 * MM) });

  return sharp(base).composite(layers).png().toBuffer();
}

/** The rendered panels for the tri-fold pocket insert (PNG buffers). */
export async function renderInsertPanels(opts: {
  firstName: string;
  theme: InsertTheme;
  code: string;
  tapUrl: string;
}): Promise<{
  frontCover: Buffer;
  backCover: Buffer;
  insideCover: Buffer;
  baseInside: Buffer;
  pocketFront: Buffer;
}> {
  const [frontCover, backCover, insideCover, baseInside, pocketFront] = await Promise.all([
    renderGreetingCover(opts.theme, opts.firstName, COVER_H),
    renderBackCover(opts.theme, BASE_H),
    renderInside(opts.theme, opts.firstName, opts.code, opts.tapUrl, COVER_H),
    renderBaseInside(opts.theme, BASE_H),
    renderPocketFront(opts.theme, POCKET_H),
  ]);
  return { frontCover, backCover, insideCover, baseInside, pocketFront };
}

/**
 * Build the print-ready A5 tri-fold pocket PDF — TWO pages per card (duplex):
 *   Page 1 (OUTSIDE): greeting cover (top panel), back cover (middle),
 *     pocket-front (bottom).
 *   Page 2 (INSIDE):  inside-of-cover welcome (top), base (middle),
 *     blank pocket interior (bottom).
 * Print double-sided (flip on LONG edge). Fold the bottom pocket panel UP,
 * drop the card in, then fold the cover DOWN.
 */
export async function renderInsertPdf(opts: {
  firstName: string;
  theme: InsertTheme;
  cards: { code: string; tapUrl: string }[];
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const pageW = 148 * PT_PER_MM;
  const pageH = 210 * PT_PER_MM;
  const coverPt = 88 * PT_PER_MM;
  const basePt = 88 * PT_PER_MM;
  const pocketPt = 34 * PT_PER_MM;
  // Region bottoms in PDF space (origin bottom-left, y up).
  const coverBottom = pageH - coverPt; // top panel
  const baseBottom = pocketPt; // middle panel
  const pocketBottom = 0; // bottom panel

  for (const card of opts.cards) {
    const panels = await renderInsertPanels({
      firstName: opts.firstName,
      theme: opts.theme,
      code: card.code,
      tapUrl: card.tapUrl,
    });
    const [fc, bc, ic, bi, pf] = await Promise.all([
      pdf.embedPng(panels.frontCover),
      pdf.embedPng(panels.backCover),
      pdf.embedPng(panels.insideCover),
      pdf.embedPng(panels.baseInside),
      pdf.embedPng(panels.pocketFront),
    ]);

    // helpers: draw upright at a region, or rotated 180° to read upright after a fold
    const up = (page: ReturnType<typeof pdf.addPage>, img: typeof fc, bottom: number, h: number) =>
      page.drawImage(img, { x: 0, y: bottom, width: pageW, height: h });
    const flip = (page: ReturnType<typeof pdf.addPage>, img: typeof fc, bottom: number, h: number) =>
      page.drawImage(img, { x: pageW, y: bottom + h, width: pageW, height: h, rotate: degrees(180) });

    // Page 1 — OUTSIDE. Cover folds DOWN and pocket folds UP, so both are
    // printed flipped to read upright once folded; the back cover doesn't fold.
    const p1 = pdf.addPage([pageW, pageH]);
    flip(p1, fc, coverBottom, coverPt); // greeting cover (top) — folds down
    up(p1, bc, baseBottom, basePt); // back cover (middle) — fixed
    flip(p1, pf, pocketBottom, pocketPt); // pocket front (bottom) — folds up

    // Page 2 — INSIDE (long-edge duplex keeps top=top). The cover's inside and
    // the base both sit in their flat position when open, so both upright.
    const p2 = pdf.addPage([pageW, pageH]);
    up(p2, ic, coverBottom, coverPt); // welcome (top)
    up(p2, bi, baseBottom, basePt); // base behind card (middle)
    // bottom pocket interior left blank
  }

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

/**
 * Build a print-ready A4 PDF of a foldable C6 envelope template that fits the
 * folded A6 insert. Solid lines = cut, dashed lines = fold. The front (address
 * face) carries the brand + recipient; flaps fold to the back and glue.
 */
export async function renderEnvelopePdf(opts: {
  theme: InsertTheme;
  name: string;
}): Promise<Buffer> {
  const theme = opts.theme;
  const A4W = Math.round(210 * MM);
  const A4H = Math.round(297 * MM);
  // C6 body + flaps (mm).
  const bodyW = 116;
  const bodyH = 163;
  const side = 34;
  const bottom = 48;
  const topFlap = 70;
  const leftM = (210 - (bodyW + side * 2)) / 2;
  const topM = (297 - (topFlap + bodyH + bottom)) / 2;
  const bx = (leftM + side) * MM; // body left
  const by = (topM + topFlap) * MM; // body top
  const bw = bodyW * MM;
  const bh = bodyH * MM;
  const s = side * MM;
  const bf = bottom * MM;
  const tf = topFlap * MM;
  const cut = "#c7ccd1";
  const fold = "#d9dde1";
  const cutW = Math.round(0.5 * MM);
  const foldW = Math.round(0.4 * MM);
  const dash = `stroke-dasharray="${Math.round(2.4 * MM)} ${Math.round(1.8 * MM)}"`;
  // Flap tint.
  const tint = theme.coverStops[0]?.color ?? "#3f2160";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${A4W}" height="${A4H}">
<rect width="${A4W}" height="${A4H}" fill="#ffffff"/>
<defs><clipPath id="trim"><rect x="0" y="0" width="${A4W}" height="${A4H}"/></clipPath></defs>
<g opacity="0.06">
  <rect x="${bx - s}" y="${by}" width="${s}" height="${bh}" fill="${tint}"/>
  <rect x="${bx + bw}" y="${by}" width="${s}" height="${bh}" fill="${tint}"/>
  <rect x="${bx}" y="${by + bh}" width="${bw}" height="${bf}" fill="${tint}"/>
  <polygon points="${bx},${by} ${bx + bw},${by} ${bx + bw / 2},${by - tf}" fill="${tint}"/>
</g>
<!-- CUT outline (solid) -->
<path d="M ${bx} ${by}
 L ${bx + bw / 2} ${by - tf}
 L ${bx + bw} ${by}
 L ${bx + bw + s} ${by}
 L ${bx + bw + s} ${by + bh}
 L ${bx + bw} ${by + bh + bf}
 L ${bx} ${by + bh + bf}
 L ${bx - s} ${by + bh}
 L ${bx - s} ${by}
 Z" fill="none" stroke="${cut}" stroke-width="${cutW}" stroke-linejoin="round"/>
<!-- FOLD lines (dashed) around the body -->
<line x1="${bx}" y1="${by}" x2="${bx + bw}" y2="${by}" stroke="${fold}" stroke-width="${foldW}" ${dash}/>
<line x1="${bx}" y1="${by + bh}" x2="${bx + bw}" y2="${by + bh}" stroke="${fold}" stroke-width="${foldW}" ${dash}/>
<line x1="${bx}" y1="${by}" x2="${bx}" y2="${by + bh}" stroke="${fold}" stroke-width="${foldW}" ${dash}/>
<line x1="${bx + bw}" y1="${by}" x2="${bx + bw}" y2="${by + bh}" stroke="${fold}" stroke-width="${foldW}" ${dash}/>
</svg>`;
  const base = await sharp(Buffer.from(svg)).png().toBuffer();
  const layers: sharp.OverlayOptions[] = [];

  // Brand wordmark, top of the body (address face).
  const brand = theme.wordmark
    ? await renderTextPng({ markup: theme.wordmarkLight ?? theme.wordmark, fontSize: 40, color: theme.accent, font: "avenirblk", letterSpacing: 40 * -0.035 })
    : await renderTextPng({ text: theme.brandName, fontSize: 34, color: theme.accent, font: "montserrat", bold: true, letterSpacing: 0.3 });
  layers.push({ input: brand.buf, left: Math.round(bx + 12 * MM), top: Math.round(by + 14 * MM) });

  // "To:" + recipient, centred on the body.
  const toKicker = await renderTextPng({ text: "TO", fontSize: 18, color: FAINT, font: "montserrat", bold: true, letterSpacing: 4 });
  layers.push({ input: toKicker.buf, left: Math.round(bx + 12 * MM), top: Math.round(by + bh / 2 - 6 * MM) });
  const to = await renderTextPng({ text: opts.name, fontSize: 40, color: INK, font: "montserrat", bold: true });
  layers.push({ input: to.buf, left: Math.round(bx + 12 * MM), top: Math.round(by + bh / 2 + 1 * MM) });
  // Address guide lines.
  for (let i = 0; i < 3; i++) {
    const ly = Math.round(by + bh / 2 + 16 * MM + i * 11 * MM);
    layers.push({ input: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bw - 24 * MM}" height="2"><rect width="${bw - 24 * MM}" height="2" fill="#eceef0"/></svg>`)).png().toBuffer(), left: Math.round(bx + 12 * MM), top: ly });
  }
  // Footer URL on the body.
  const url = await renderTextPng({ text: theme.footerUrl, fontSize: 18, color: FAINT, bold: true });
  layers.push({ input: url.buf, left: Math.round(bx + bw - 12 * MM - url.width), top: Math.round(by + bh - 12 * MM) });

  const png = await sharp(base).composite(layers).png().toBuffer();

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([210 * PT_PER_MM, 297 * PT_PER_MM]);
  const img = await pdf.embedPng(png);
  page.drawImage(img, { x: 0, y: 0, width: 210 * PT_PER_MM, height: 297 * PT_PER_MM });
  const bytes = await pdf.save();
  return Buffer.from(bytes);
}
