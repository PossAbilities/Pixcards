import "server-only";
import sharp from "sharp";
import QRCode from "qrcode";
import { nfcMarkSvg } from "@/lib/nfc-logo";
import { textPath, textOverlay, type FontKey } from "@/lib/text-render";
import {
  applyMerge,
  type CardTemplateSpec,
  type MergeData,
  type SideSpec,
} from "@/lib/card-template";

/** Default output scale — renders at ~2x (≈600 DPI) for crisp printing. */
export const PRINT_SCALE = 2;

/** NFC mark with the "NFC" label rendered as a font path (server-safe). */
function nfcMark(ink: string): string {
  return nfcMarkSvg({
    color: ink,
    label: true,
    labelSvg: textPath({ text: "NFC", x: 60, y: 146, fontSize: 24, color: ink, align: "center", bold: true }),
  });
}

// ~CR80 at 300 DPI (85.6 × 54 mm).
const W = 1013;
const H = 638;

/** Decode a data: URL into raw bytes, or null. */
function dataUrlToBuffer(value?: string): Buffer | null {
  if (!value) return null;
  const m = /^data:[^;,]*(;base64)?,([\s\S]*)$/.exec(value);
  if (!m) return null;
  return m[1]
    ? Buffer.from(m[2], "base64")
    : Buffer.from(decodeURIComponent(m[2]), "utf8");
}

/**
 * Parse a CSS `linear-gradient(...)` into an SVG <linearGradient> def + the
 * fill reference, or return null if the value isn't a usable gradient.
 * The angle is approximated as a 135° diagonal (top-left → bottom-right).
 */
function gradientDef(value: string | undefined, id: string): string | null {
  if (!value || !value.includes("gradient")) return null;
  const stops = [...value.matchAll(/(#[0-9a-fA-F]{6})\s*(\d+)?%?/g)];
  if (stops.length < 2) return null;
  const n = stops.length;
  const inner = stops
    .map((m, i) => {
      const offset = m[2] !== undefined ? Number(m[2]) : Math.round((i / (n - 1)) * 100);
      return `<stop offset="${Math.max(0, Math.min(100, offset))}%" stop-color="${m[1]}"/>`;
    })
    .join("");
  return `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${inner}</linearGradient>`;
}

/** Pick black or white text for legibility against a solid hex background. */
function readableInk(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? "#191c1e" : "#ffffff";
}

/**
 * Render a print-ready PNG of a member's card with their details baked in:
 * brand-colour (solid or gradient) background, name + role + company
 * bottom-left, QR (their profile URL) top-right, optional NFC logo.
 * Full-bleed, server-side (no browser).
 */
export async function renderMemberCardPng(opts: {
  name: string;
  jobTitle?: string;
  company?: string;
  accentColor: string;
  /** Optional brand gradient (CSS linear-gradient) used as the background. */
  brandHeader?: string | null;
  profileUrl: string;
  /** Bake the official NFC "tap" logo onto the card. */
  nfcLogo?: boolean;
  scale?: number;
}): Promise<Buffer> {
  const scale = opts.scale ?? PRINT_SCALE;
  const ow = Math.round(W * scale);
  const oh = Math.round(H * scale);
  const accent = /^#[0-9a-fA-F]{6}$/.test(opts.accentColor)
    ? opts.accentColor
    : "#4f46e5";
  const grad = gradientDef(opts.brandHeader ?? undefined, "bg");
  const fill = grad ? "url(#bg)" : accent;
  // Gradients here always run brand colours → assume light text; for a solid
  // fill choose the readable ink for that colour.
  const ink = grad ? "#ffffff" : readableInk(accent);
  const fade = ink === "#ffffff" ? 0.92 : 0.78;

  const subs = [opts.jobTitle, opts.company].filter(
    (x): x is string => Boolean(x && x.trim()),
  );

  const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ow}" height="${oh}">
    ${grad ? `<defs>${grad}</defs>` : ""}
    <rect width="${ow}" height="${oh}" fill="${fill}"/>
  </svg>`;
  const base = await sharp(Buffer.from(bgSvg)).png().toBuffer();

  const text = await Promise.all([
    textOverlay({ text: opts.name, x: 64 * scale, y: (H - 150) * scale, fontSize: 62 * scale, color: ink, bold: true }),
    subs[0] ? textOverlay({ text: subs[0], x: 66 * scale, y: (H - 98) * scale, fontSize: 33 * scale, color: ink, opacity: fade }) : null,
    subs[1] ? textOverlay({ text: subs[1], x: 66 * scale, y: (H - 54) * scale, fontSize: 33 * scale, color: ink, opacity: fade }) : null,
  ]);

  const qr = await QRCode.toBuffer(opts.profileUrl, {
    width: Math.round(210 * scale),
    margin: 2,
    color: { dark: "#191c1e", light: "#ffffff" },
  });

  const layers: sharp.OverlayOptions[] = [
    ...text.filter((t): t is NonNullable<typeof t> => Boolean(t)),
    { input: qr, top: Math.round(64 * scale), left: Math.round((W - 210 - 64) * scale) },
  ];

  if (opts.nfcLogo) {
    const markH = Math.round(150 * scale);
    const mark = await sharp(Buffer.from(nfcMark(ink)))
      .resize({ height: markH })
      .png()
      .toBuffer();
    // Bottom-right corner, clear of the name (bottom-left) and QR (top-right).
    layers.push({ input: mark, top: oh - markH - Math.round(48 * scale), left: Math.round((W - 120 - 64) * scale) });
  }

  return sharp(base)
    .composite(layers)
    .withMetadata({ density: Math.round(300 * scale) })
    .png()
    .toBuffer();
}

/**
 * Fit a rendered card side onto an Apple Wallet "strip" canvas at all three
 * required resolutions. The card keeps its aspect ratio (contained, never
 * cropped) and any letterbox is filled with the card's own background colour
 * so it reads as one seamless branded banner rather than a boxed-in image.
 *
 * Standard storeCard strip sizes: 375×123pt → 1x 375×123, 2x 750×246,
 * 3x 1125×369.
 */
export async function renderWalletStripSet(
  cardSide: Buffer,
  bgHex: string,
): Promise<{ x1: Buffer; x2: Buffer; x3: Buffer }> {
  const background = /^#[0-9a-fA-F]{6}$/.test(bgHex) ? bgHex : "#12142f";
  // Fill the wide Wallet strip (cover) instead of letterboxing the whole card
  // into it (which left brand-coloured bars down both sides). Centre-crop keeps
  // the card's central band — used only for custom designs; the two presets get
  // a purpose-built banner instead.
  const make = async (w: number, h: number) =>
    sharp(cardSide)
      .resize(w, h, { fit: "cover", position: "centre", background })
      .png()
      .toBuffer();
  const [x1, x2, x3] = await Promise.all([
    make(375, 123),
    make(750, 246),
    make(1125, 369),
  ]);
  return { x1, x2, x3 };
}

/** First #hex colour in a CSS value (gradient or plain), or null. */
export function firstHex(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = /#[0-9a-fA-F]{6}/.exec(value);
  return m ? m[0] : null;
}

/** Dominant colour of an image (average, via a 1×1 downscale) as #hex. */
export async function dominantHex(png: Buffer): Promise<string> {
  const { data } = await sharp(png)
    .resize(1, 1, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${hex(data[0])}${hex(data[1])}${hex(data[2])}`;
}

/** Squared RGB distance between two #hex colours (0 = identical). */
export function hexDistance(a: string, b: string): number {
  const rgb = (h: string) => {
    const s = h.replace("#", "");
    return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) || 0);
  };
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return (r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2;
}

/* -------------------------- Template rendering --------------------------- */

/**
 * Render one side of a card template (org or personal) with details merged
 * in. `scale` multiplies the base CR80 canvas (1013×638) for print-grade
 * output — text uses sharp's native Pango engine (proper shaping/kerning;
 * the per-glyph path renderer produces fill artifacts on some heavy/bold
 * fonts at long line lengths).
 */
export async function renderTemplateSidePng(
  side: SideSpec,
  merge: MergeData,
  scale = PRINT_SCALE,
): Promise<Buffer> {
  const ow = Math.round(W * scale);
  const oh = Math.round(H * scale);

  // Background: image, gradient, or solid colour.
  let base: Buffer;
  const bgImg = side.bg.startsWith("url(")
    ? dataUrlToBuffer(side.bg.slice(side.bg.indexOf("(") + 1, side.bg.lastIndexOf(")")).replace(/['"]/g, ""))
    : null;
  if (bgImg) {
    base = await sharp(bgImg).resize(ow, oh, { fit: "cover" }).png().toBuffer();
  } else {
    const grad = gradientDef(side.bg, "bg");
    const fill = grad ? "url(#bg)" : /^#[0-9a-fA-F]{6}$/.test(side.bg) ? side.bg : "#ffffff";
    const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ow}" height="${oh}">${grad ? `<defs>${grad}</defs>` : ""}<rect width="${ow}" height="${oh}" fill="${fill}"/></svg>`;
    base = await sharp(Buffer.from(bgSvg)).png().toBuffer();
  }

  const layers: sharp.OverlayOptions[] = [];

  // A PossAbilities card side (identified by its "PossAbilities" wordmark)
  // renders in the Avenir brand font by role — this upgrades older stored
  // order designs (seeded before Avenir) to the brand font at download time.
  const isPaSide = side.elements.some(
    (e) =>
      e.kind === "text" &&
      ((e.richText ?? "").includes("Poss") || e.text === "PossAbilities"),
  );

  for (const el of side.elements) {
    const left = Math.round(el.x * ow);
    const top = Math.round(el.y * oh);
    const w = Math.max(1, Math.round(el.w * ow));
    const h = Math.max(1, Math.round(el.h * oh));

    if (el.kind === "text") {
      const content = applyMerge(el.text ?? "", merge);
      const markup = el.richText ? applyMerge(el.richText, merge) : undefined;
      if (!content && !markup) continue;
      const size = Math.round((el.fontSize ?? 34) * scale);
      const color = el.color ?? "#ffffff";
      const tx = el.align === "center" ? left + w / 2 : el.align === "right" ? left + w : left;
      const ty = top + size; // baseline
      const weight = el.fontWeight ?? 600;
      // Resolve the font face. "nunito" selects a real Nunito Sans weight
      // (regular/bold/black) by fontWeight — the face carries the weight, so
      // faux-bold is disabled to avoid double-weighting.
      let font: FontKey = "sans";
      let bold = weight >= 700;
      // On a PossAbilities side, pick the Avenir face by role (Black = logo,
      // Heavy = name, Medium = job title, Regular = everything else) — this
      // overrides whatever an older stored design had (e.g. "nunito").
      let face = el.font;
      if (isPaSide) {
        const txt = el.text ?? "";
        const rt = el.richText ?? "";
        face =
          rt.includes("Poss") || txt === "PossAbilities"
            ? "avenirblk"
            : /\{\{\s*name\s*\}\}/i.test(txt)
              ? "avenirhvy"
              : /\{\{\s*(title|jobtitle|role)\s*\}\}/i.test(txt)
                ? "avenirmed"
                : "avenir";
      }
      if (face === "nunito") {
        font = weight >= 850 ? "nunitobk" : weight >= 650 ? "nunitob" : "nunito";
        bold = false;
      } else if (face) {
        // Any explicitly-set face (e.g. the Avenir weights) carries its own
        // weight — never faux-bold on top of it.
        font = face as FontKey;
        bold = false;
      }
      // The logo (Avenir Black) is tracked tighter to match the brand mark.
      const letterSpacing = font === "avenirblk" ? size * -0.035 : undefined;
      const draw = (fs: number) =>
        textOverlay({
          text: content,
          markup,
          x: tx,
          y: ty,
          fontSize: fs,
          color,
          align: el.align ?? "left",
          bold,
          font,
          letterSpacing: letterSpacing === undefined ? undefined : fs * -0.035,
        });
      let layer = await draw(size);
      // Shrink a line that overflows its box (long names/titles) so it never
      // runs under the QR or off the card.
      if (layer) {
        const lw = (await sharp(layer.input).metadata()).width ?? 0;
        if (lw > w) layer = await draw(Math.max(8, Math.floor((size * w) / lw)));
      }
      if (layer) layers.push(layer);
    } else if (el.kind === "image") {
      const buf = dataUrlToBuffer(el.src);
      if (!buf) continue;
      const img = await sharp(buf)
        .resize(w, h, { fit: "inside" })
        .png()
        .toBuffer();
      layers.push({ input: img, top, left });
    } else if (el.kind === "qr") {
      const qr = await QRCode.toBuffer(merge.url || "https://pixcards.co.uk", {
        width: Math.max(w, h),
        margin: 1,
        color: { dark: "#191c1e", light: "#ffffff" },
      });
      layers.push({ input: qr, top, left });
    } else if (el.kind === "nfc") {
      const mark = await sharp(
        Buffer.from(nfcMark(el.nfcColor ?? "#ffffff")),
      )
        .resize({ height: h })
        .png()
        .toBuffer();
      layers.push({ input: mark, top, left });
    }
  }

  // Tag the true DPI (base canvas is CR80 at 300dpi) — without it, print
  // software assumes 72dpi and rescales, softening the output.
  return sharp(base)
    .composite(layers)
    .withMetadata({ density: Math.round(300 * scale) })
    .png()
    .toBuffer();
}

/**
 * Render a member's card side: use the org's designed template when present,
 * otherwise the built-in auto layout (front = details+QR, back = company+NFC).
 */
export async function renderCardSide(opts: {
  side: "front" | "back";
  template?: CardTemplateSpec | null;
  name: string;
  jobTitle?: string;
  company?: string;
  accentColor: string;
  brandHeader?: string | null;
  profileUrl: string;
  nfcLogo?: boolean;
  scale?: number;
}): Promise<Buffer> {
  const merge: MergeData = {
    name: opts.name,
    jobTitle: opts.jobTitle ?? "",
    company: opts.company ?? "",
    url: opts.profileUrl,
  };
  if (opts.template) {
    const side = opts.side === "front" ? opts.template.front : opts.template.back;
    return renderTemplateSidePng(side, merge, opts.scale ?? PRINT_SCALE);
  }
  // No template — auto layout.
  if (opts.side === "front") {
    return renderMemberCardPng({
      name: opts.name,
      jobTitle: opts.jobTitle,
      company: opts.company,
      accentColor: opts.accentColor,
      brandHeader: opts.brandHeader,
      profileUrl: opts.profileUrl,
      nfcLogo: opts.nfcLogo,
      scale: opts.scale,
    });
  }
  return renderAutoBackPng(opts);
}

/** Built-in back side: company centred on the brand colour + NFC prompt. */
async function renderAutoBackPng(opts: {
  company?: string;
  name: string;
  accentColor: string;
  brandHeader?: string | null;
  nfcLogo?: boolean;
  scale?: number;
}): Promise<Buffer> {
  const scale = opts.scale ?? PRINT_SCALE;
  const ow = Math.round(W * scale);
  const oh = Math.round(H * scale);
  const accent = /^#[0-9a-fA-F]{6}$/.test(opts.accentColor) ? opts.accentColor : "#4f46e5";
  const grad = gradientDef(opts.brandHeader ?? undefined, "bg");
  const fill = grad ? "url(#bg)" : accent;
  const ink = grad ? "#ffffff" : readableInk(accent);
  const title = opts.company || opts.name;

  const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ow}" height="${oh}">
    ${grad ? `<defs>${grad}</defs>` : ""}
    <rect width="${ow}" height="${oh}" fill="${fill}"/>
  </svg>`;
  const base = await sharp(Buffer.from(bgSvg)).png().toBuffer();

  const text = (
    await Promise.all([
      textOverlay({ text: title, x: (W / 2) * scale, y: (H / 2 - 6) * scale, fontSize: 56 * scale, color: ink, align: "center", bold: true }),
      textOverlay({ text: "Tap to connect", x: (W / 2) * scale, y: (H / 2 + 52) * scale, fontSize: 28 * scale, color: ink, align: "center", opacity: 0.8 }),
    ])
  ).filter((t): t is NonNullable<typeof t> => Boolean(t));

  const layers: sharp.OverlayOptions[] = [...text];
  if (opts.nfcLogo) {
    const markH = Math.round(150 * scale);
    const mark = await sharp(Buffer.from(nfcMark(ink)))
      .resize({ height: markH })
      .png()
      .toBuffer();
    layers.push({ input: mark, top: oh - markH - Math.round(40 * scale), left: Math.round((W / 2 - 60) * scale) });
  }
  return sharp(base)
    .composite(layers)
    .withMetadata({ density: Math.round(300 * scale) })
    .png()
    .toBuffer();
}
