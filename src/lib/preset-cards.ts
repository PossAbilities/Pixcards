import "server-only";
import sharp from "sharp";
import { PRINT_SCALE } from "@/lib/card-artwork";
import { textOverlay } from "@/lib/text-render";
import type { CardTemplateSpec, SideSpec, TemplateElement } from "@/lib/card-template";

// Base CR80 canvas; decorative chrome is pre-baked at PRINT_SCALE so it stays
// crisp once it becomes the SideSpec background image.
const BASE_W = 1013;
const BASE_H = 638;
const W = BASE_W * PRINT_SCALE;
const H = BASE_H * PRINT_SCALE;
const u = (n: number) => n * PRINT_SCALE;

const NAVY = "#12142f";
const LIME = "#c7ec4f";
const ORANGE = "#ff5a1f";

let _id = 0;
const eid = () => `seed_${Date.now().toString(36)}_${_id++}`;

/** Decorative chrome only (no text) — the editable elements sit on top. */
async function frontChromeDataUrl(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<defs>
 <linearGradient id="ng" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1a2046"/><stop offset="0.6" stop-color="#0f1330"/><stop offset="1" stop-color="#0a0d22"/></linearGradient>
 <linearGradient id="strip" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${LIME}"/><stop offset="0.5" stop-color="#5aa0e0"/><stop offset="1" stop-color="${ORANGE}"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#ng)"/>
<circle cx="${u(930)}" cy="${u(540)}" r="${u(15)}" fill="none" stroke="${ORANGE}" stroke-width="${u(7)}"/>
<rect x="0" y="${u(BASE_H - 18)}" width="${W}" height="${u(18)}" fill="url(#strip)"/>
</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Decorative chrome only (no text) — lime, navy blob, white QR plate, pill. */
async function backChromeDataUrl(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="${LIME}"/>
<circle cx="${u(BASE_W - 70)}" cy="${u(60)}" r="${u(120)}" fill="${NAVY}"/>
<rect x="${u(64)}" y="${u(540)}" width="${u(360)}" height="${u(60)}" rx="${u(30)}" fill="${ORANGE}"/>
<rect x="${u(775)}" y="${u(392)}" width="${u(180)}" height="${u(180)}" rx="${u(22)}" fill="#ffffff"/>
</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

async function iconDataUrl(kind: "mail" | "phone" | "globe"): Promise<string> {
  const shapes: Record<typeof kind, string> = {
    mail: `<rect x="0" y="3" width="28" height="19" rx="3.5" fill="none" stroke="${ORANGE}" stroke-width="2.6"/><path d="M1.5 6 L14 15 L26.5 6" fill="none" stroke="${ORANGE}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,
    phone: `<rect x="6" y="1" width="16" height="24" rx="3.5" fill="none" stroke="${ORANGE}" stroke-width="2.6"/><line x1="11" y1="20.5" x2="17" y2="20.5" stroke="${ORANGE}" stroke-width="2.6" stroke-linecap="round"/>`,
    globe: `<circle cx="13" cy="13" r="12" fill="none" stroke="${ORANGE}" stroke-width="2.4"/><ellipse cx="13" cy="13" rx="5.5" ry="12" fill="none" stroke="${ORANGE}" stroke-width="2.2"/><line x1="1.5" y1="13" x2="24.5" y2="13" stroke="${ORANGE}" stroke-width="2.2"/>`,
  };
  // The width/viewBox ratio already rasterises at PRINT_SCALE — no transform
  // (an extra scale() here double-scales and crops the artwork to a corner).
  // The 2-unit padding keeps stroke edges from clipping at the viewBox.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${u(32)}" height="${u(30)}" viewBox="-2 -2 32 30">${shapes[kind]}</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

let _cache: Promise<{
  front: string;
  back: string;
  mail: string;
  phone: string;
  globe: string;
}> | null = null;
/** Bake (once per server instance) and cache the decorative chrome + icons. */
function chromeBackgrounds() {
  if (!_cache) {
    _cache = Promise.all([
      frontChromeDataUrl(),
      backChromeDataUrl(),
      iconDataUrl("mail"),
      iconDataUrl("phone"),
      iconDataUrl("globe"),
    ]).then(([front, back, mail, phone, globe]) => ({ front, back, mail, phone, globe }));
  }
  return _cache;
}

/**
 * The "Perspective Studio" starting template: polished navy/lime chrome as
 * the background, with name/role/contact/CTA as real, fully-editable text
 * elements (move, resize, restyle, delete, or replace with a logo image —
 * same drag/drop tools as the organisation card designer).
 */
export async function defaultPerspectiveSpec(): Promise<CardTemplateSpec> {
  const chrome = await chromeBackgrounds();
  return {
    front: {
      bg: `url("${chrome.front}")`,
      elements: [
        { id: eid(), kind: "text", x: 0.063, y: 0.121, w: 0.45, h: 0.06, text: "PERSPECTIVE", color: "#ffffff", fontSize: 30, fontWeight: 700, align: "left" },
        { id: eid(), kind: "text", x: 0.063, y: 0.179, w: 0.45, h: 0.06, text: "STUDIO", color: "#ffffff", fontSize: 30, fontWeight: 700, align: "left" },
        { id: eid(), kind: "text", x: 0.059, y: 0.58, w: 0.75, h: 0.16, text: "{{name}}", color: "#ffffff", fontSize: 86, fontWeight: 800, align: "left" },
        { id: eid(), kind: "text", x: 0.063, y: 0.73, w: 0.7, h: 0.08, text: "{{title}}", color: LIME, fontSize: 34, fontWeight: 700, align: "left" },
        { id: eid(), kind: "text", x: 0.063, y: 0.81, w: 0.7, h: 0.07, text: "perspectivestudio.co.uk", color: "#9aa6c8", fontSize: 28, fontWeight: 500, align: "left" },
      ],
    },
    back: {
      bg: `url("${chrome.back}")`,
      elements: [
        { id: eid(), kind: "text", x: 0.063, y: 0.121, w: 0.5, h: 0.06, text: "PERSPECTIVE", color: NAVY, fontSize: 32, fontWeight: 700, align: "left" },
        { id: eid(), kind: "text", x: 0.063, y: 0.179, w: 0.5, h: 0.06, text: "STUDIO", color: NAVY, fontSize: 32, fontWeight: 700, align: "left" },
        { id: eid(), kind: "text", x: 0.063, y: 0.345, w: 0.65, h: 0.09, text: "Bold creative work that’s", color: NAVY, fontSize: 42, fontWeight: 800, align: "left" },
        { id: eid(), kind: "text", x: 0.063, y: 0.42, w: 0.65, h: 0.09, text: "impossible to ignore.", color: NAVY, fontSize: 42, fontWeight: 800, align: "left" },
        { id: eid(), kind: "image", x: 0.059, y: 0.578, w: 0.028, h: 0.042, src: chrome.mail },
        { id: eid(), kind: "text", x: 0.103, y: 0.578, w: 0.45, h: 0.06, text: "{{email}}", color: NAVY, fontSize: 26, fontWeight: 500, align: "left" },
        { id: eid(), kind: "image", x: 0.059, y: 0.673, w: 0.028, h: 0.042, src: chrome.phone },
        { id: eid(), kind: "text", x: 0.103, y: 0.673, w: 0.45, h: 0.06, text: "{{phone}}", color: NAVY, fontSize: 26, fontWeight: 500, align: "left" },
        { id: eid(), kind: "image", x: 0.059, y: 0.768, w: 0.028, h: 0.042, src: chrome.globe },
        { id: eid(), kind: "text", x: 0.103, y: 0.768, w: 0.45, h: 0.06, text: "perspectivestudio.co.uk", color: NAVY, fontSize: 26, fontWeight: 500, align: "left" },
        // Sits exactly over the orange pill baked into the chrome (x 64→424,
        // y 540→600 base px) — same x/width so centred text stays inside it.
        { id: eid(), kind: "text", x: 0.063, y: 0.868, w: 0.355, h: 0.07, text: "Scan · See the work →", color: "#ffffff", fontSize: 24, fontWeight: 700, align: "center" },
        { id: eid(), kind: "qr", x: 0.765, y: 0.614, w: 0.178, h: 0.282 },
      ],
    },
  };
}

/* ========================================================================== *
 *  PossAbilities — deep purple + magenta wordmark, teal accent.
 *  White info side (front) / purple brand side (back).
 * ========================================================================== */

const PA_PURPLE = "#3f2160"; // "Poss" / dark brand purple
const PA_DEEP = "#2b1547"; // darkest gradient stop
const PA_MAGENTA = "#e0007a"; // "Abilities" / accent
const PA_TEAL = "#16a79f"; // TAP circle, dividers
const PA_INK = "#2b1747"; // body text on white

/** White contact icon glyph on a magenta disc. */
async function paIcon(kind: "phone" | "mail" | "globe" | "pin"): Promise<string> {
  const glyphs: Record<typeof kind, string> = {
    phone: `<path d="M11 10.5c-0.3 2.4 3.1 5.8 5.5 5.5l1.4-1.7 2.6 1.1-0.3 2.4c-4.6 1-9.5-3.9-8.5-8.5l2.4-0.3 1.1 2.6z" fill="#fff"/>`,
    mail: `<rect x="7.5" y="9.5" width="13" height="9" rx="1.8" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M8 10.5 14 15 20 10.5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    globe: `<circle cx="14" cy="14" r="6.2" fill="none" stroke="#fff" stroke-width="1.7"/><ellipse cx="14" cy="14" rx="2.8" ry="6.2" fill="none" stroke="#fff" stroke-width="1.5"/><line x1="7.8" y1="14" x2="20.2" y2="14" stroke="#fff" stroke-width="1.5"/>`,
    pin: `<path d="M14 7.5c-3 0-5.2 2.3-5.2 5.2 0 3.6 5.2 8.3 5.2 8.3s5.2-4.7 5.2-8.3c0-2.9-2.2-5.2-5.2-5.2z" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="14" cy="12.6" r="1.9" fill="#fff"/>`,
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${u(30)}" height="${u(30)}" viewBox="0 0 28 28"><circle cx="14" cy="14" r="14" fill="${PA_MAGENTA}"/>${glyphs[kind]}</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** A bold "P" brandmark (purple stem + bowl, magenta lower accent), drawn in
 *  a local 0–240 space so it can be scaled/placed anywhere. */
function paPeeMark(scale: number, tx: number, ty: number, holeFill: string): string {
  // stem + bowl (donut via even-odd), magenta quarter accent behind the base.
  return `<g transform="translate(${u(tx)} ${u(ty)}) scale(${u(scale)})">
    <path d="M52 340 a70 70 0 0 0 0 -140 h-52 v140 z" fill="${PA_MAGENTA}"/>
    <rect x="0" y="0" width="60" height="340" rx="6" fill="${PA_PURPLE}"/>
    <path d="M60 20 a95 95 0 0 1 0 190 h-60 v-40 h60 a55 55 0 0 0 0 -110 h-60 v-40 z" fill="${PA_PURPLE}"/>
    <circle cx="60" cy="115" r="46" fill="${holeFill}"/>
  </g>`;
}

/** Front chrome (white): brand mark watermark, divider, teal NFC disc, QR plate. */
async function paFrontChromeDataUrl(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<!-- large "P" brandmark, bottom edge, cropped (clear of the contact text) -->
${paPeeMark(0.6, 250, 540, "#ffffff")}
<!-- teal accent divider below the role -->
<rect x="${u(128)}" y="${u(322)}" width="${u(64)}" height="${u(5)}" rx="${u(2.5)}" fill="${PA_TEAL}"/>
<!-- faint vertical divider between details and the tap/QR area -->
<rect x="${u(662)}" y="${u(120)}" width="${u(2)}" height="${u(400)}" fill="#e7e2ee"/>
<!-- teal TAP disc + white NFC arcs -->
<circle cx="${u(858)}" cy="${u(188)}" r="${u(82)}" fill="${PA_TEAL}"/>
<g fill="none" stroke="#ffffff" stroke-width="${u(6)}" stroke-linecap="round">
 <path d="M ${u(838)} ${u(168)} a ${u(20)} ${u(20)} 0 0 1 ${u(40)} 0"/>
 <path d="M ${u(826)} ${u(176)} a ${u(32)} ${u(32)} 0 0 1 ${u(64)} 0"/>
 <path d="M ${u(814)} ${u(184)} a ${u(44)} ${u(44)} 0 0 1 ${u(88)} 0"/>
</g>
<!-- QR plate border -->
<rect x="${u(715)}" y="${u(360)}" width="${u(200)}" height="${u(200)}" rx="${u(18)}" fill="none" stroke="${PA_PURPLE}" stroke-width="${u(4)}"/>
</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Back chrome (purple): gradient, faint P watermarks, centred teal divider. */
async function paBackChromeDataUrl(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<defs>
 <linearGradient id="pg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${PA_PURPLE}"/><stop offset="0.55" stop-color="#341a52"/><stop offset="1" stop-color="${PA_DEEP}"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#pg)"/>
<!-- faint oversized brandmarks -->
<circle cx="${u(120)}" cy="${u(120)}" r="${u(150)}" fill="#ffffff" opacity="0.04"/>
<circle cx="${u(900)}" cy="${u(560)}" r="${u(190)}" fill="#ffffff" opacity="0.04"/>
<circle cx="${u(760)}" cy="${u(90)}" r="${u(90)}" fill="${PA_MAGENTA}" opacity="0.10"/>
<!-- centred teal divider under the wordmark -->
<rect x="${u(BASE_W / 2 - 45)}" y="${u(330)}" width="${u(90)}" height="${u(5)}" rx="${u(2.5)}" fill="${PA_TEAL}"/>
<!-- small footer brandmark dot -->
<circle cx="${u(360)}" cy="${u(556)}" r="${u(14)}" fill="${PA_MAGENTA}"/>
</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

let _paCache: Promise<{
  front: string;
  back: string;
  phone: string;
  mail: string;
  globe: string;
  pin: string;
}> | null = null;
function paChrome() {
  if (!_paCache) {
    _paCache = Promise.all([
      paFrontChromeDataUrl(),
      paBackChromeDataUrl(),
      paIcon("phone"),
      paIcon("mail"),
      paIcon("globe"),
      paIcon("pin"),
    ]).then(([front, back, phone, mail, globe, pin]) => ({ front, back, phone, mail, globe, pin }));
  }
  return _paCache;
}

/** Two-tone "PossAbilities" wordmark as a SINGLE element — rendered via Pango
 *  markup so the two colours abut perfectly with no measurement/gap. `centerX`
 *  centres it; otherwise `leftX` left-aligns. */
function paWordmark(opts: {
  y: number;
  size: number;
  possColor: string;
  abilColor: string;
  leftX?: number;
  centerX?: number;
}): TemplateElement {
  const richText = `<span foreground="${opts.possColor}">Poss</span><span foreground="${opts.abilColor}">Abilities</span>`;
  const centered = opts.centerX != null;
  return {
    id: eid(),
    kind: "text",
    x: centered ? (opts.centerX as number) - 0.4 : (opts.leftX ?? 0.126),
    y: opts.y / BASE_H,
    w: 0.8,
    h: 0.09,
    text: "PossAbilities",
    richText,
    color: opts.possColor,
    fontSize: opts.size,
    fontWeight: 800,
    align: centered ? "center" : "left",
  };
}

/**
 * The "PossAbilities" starting template — white info side (logo, name, role,
 * contacts, teal NFC disc, QR) and a purple brand side (wordmark, tagline,
 * EMPOWER · INCLUDE · ACHIEVE, footer). All text is editable, same as the
 * Perspective preset.
 */
export async function defaultPossabilitiesSpec(): Promise<CardTemplateSpec> {
  const c = await paChrome();
  const empowerRich = `EMPOWER  <span foreground="${PA_MAGENTA}">·</span>  INCLUDE  <span foreground="${PA_MAGENTA}">·</span>  ACHIEVE`;
  return {
    front: {
      bg: `url("${c.front}")`,
      elements: [
        paWordmark({ y: 58, size: 44, possColor: PA_PURPLE, abilColor: PA_MAGENTA, leftX: 0.126 }),
        { id: eid(), kind: "text", x: 0.127, y: 0.2, w: 0.5, h: 0.05, text: "ENABLING INCLUSIVE POSSIBILITIES", color: PA_PURPLE, fontSize: 15, fontWeight: 600, align: "left" },
        { id: eid(), kind: "text", x: 0.126, y: 0.34, w: 0.5, h: 0.1, text: "{{name}}", color: PA_INK, fontSize: 42, fontWeight: 800, align: "left" },
        { id: eid(), kind: "text", x: 0.127, y: 0.435, w: 0.5, h: 0.06, text: "{{title}}", color: PA_MAGENTA, fontSize: 20, fontWeight: 700, align: "left" },
        // contact rows (phone / email / website / location)
        { id: eid(), kind: "image", x: 0.126, y: 0.52, w: 0.03, h: 0.047, src: c.phone },
        { id: eid(), kind: "text", x: 0.178, y: 0.522, w: 0.4, h: 0.05, text: "{{phone}}", color: PA_INK, fontSize: 21, fontWeight: 500, align: "left" },
        { id: eid(), kind: "image", x: 0.126, y: 0.6, w: 0.03, h: 0.047, src: c.mail },
        { id: eid(), kind: "text", x: 0.178, y: 0.602, w: 0.45, h: 0.05, text: "{{email}}", color: PA_INK, fontSize: 21, fontWeight: 500, align: "left" },
        { id: eid(), kind: "image", x: 0.126, y: 0.68, w: 0.03, h: 0.047, src: c.globe },
        { id: eid(), kind: "text", x: 0.178, y: 0.682, w: 0.45, h: 0.05, text: "possabilities.org.uk", color: PA_INK, fontSize: 21, fontWeight: 500, align: "left" },
        { id: eid(), kind: "image", x: 0.126, y: 0.76, w: 0.03, h: 0.047, src: c.pin },
        { id: eid(), kind: "text", x: 0.178, y: 0.762, w: 0.45, h: 0.05, text: "{{location}}", color: PA_INK, fontSize: 21, fontWeight: 500, align: "left" },
        // tap disc labels
        { id: eid(), kind: "text", x: 0.757, y: 0.31, w: 0.2, h: 0.06, text: "TAP", color: "#ffffff", fontSize: 26, fontWeight: 800, align: "center" },
        { id: eid(), kind: "text", x: 0.757, y: 0.375, w: 0.2, h: 0.04, text: "WITH NFC", color: "#ffffff", fontSize: 13, fontWeight: 700, align: "center" },
        // scan + QR + platform mark
        { id: eid(), kind: "text", x: 0.7, y: 0.5, w: 0.235, h: 0.04, text: "SCAN TO CONNECT", color: PA_PURPLE, fontSize: 15, fontWeight: 700, align: "center" },
        { id: eid(), kind: "qr", x: 0.732, y: 0.585, w: 0.166, h: 0.263 },
        { id: eid(), kind: "text", x: 0.7, y: 0.885, w: 0.235, h: 0.04, text: "Pixcards", color: PA_PURPLE, fontSize: 20, fontWeight: 800, align: "center" },
        { id: eid(), kind: "text", x: 0.7, y: 0.93, w: 0.235, h: 0.03, text: "DIGITAL BUSINESS CARD", color: "#9aa0ab", fontSize: 11, fontWeight: 600, align: "center" },
      ],
    },
    back: {
      bg: `url("${c.back}")`,
      elements: [
        paWordmark({ y: 200, size: 62, possColor: "#ffffff", abilColor: PA_MAGENTA, centerX: 0.5 }),
        { id: eid(), kind: "text", x: 0.15, y: 0.45, w: 0.7, h: 0.05, text: "ENABLING INCLUSIVE POSSIBILITIES", color: "#ffffff", fontSize: 18, fontWeight: 600, align: "center" },
        { id: eid(), kind: "text", x: 0.1, y: 0.6, w: 0.8, h: 0.06, text: "EMPOWER  ·  INCLUDE  ·  ACHIEVE", richText: empowerRich, color: "#ffffff", fontSize: 22, fontWeight: 700, align: "center" },
        { id: eid(), kind: "text", x: 0.42, y: 0.845, w: 0.45, h: 0.05, text: "possabilities.org.uk", color: "#ffffff", fontSize: 24, fontWeight: 600, align: "left" },
      ],
    },
  };
}

/* ========================================================================== *
 *  PossAbilities official brand set — three selectable designs.
 *  Authoritative palette from the brand's own card artwork:
 *    purple #550068 · magenta #ff0092 · teal #66cccc · light tint #f4eef6.
 *  A · Colour Bar   — white, brand colour-bar motif. Clean, formal.
 *  B · Purple Wave  — purple with a sweeping teal wave + pink rim.
 *  C · Big Pink     — white with an oversized magenta tap symbol.
 *  Each is a full front+back template with editable text + {{merge}} fields.
 * ========================================================================== */

const B_PURPLE = "#550068";
const B_MAGENTA = "#ff0092";
const B_TEAL = "#66cccc";

async function toPng(svg: string): Promise<string> {
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** The three-arc NFC "tap" glyph as SVG markup, placed at (xBase,yBase) with a
 *  given on-card pixel size. Opens to the right by default; set `flip` to mirror
 *  it (opening left). strokeW is in the 24-unit glyph space. */
function arcsMarkup(
  xBase: number,
  yBase: number,
  sizeBase: number,
  color: string,
  strokeW = 2.4,
  flip = false,
): string {
  const s = sizeBase / 24;
  const tx = flip ? u(xBase + sizeBase) : u(xBase);
  const sx = flip ? -u(s) : u(s);
  return `<g transform="translate(${tx} ${u(yBase)}) scale(${sx} ${u(s)})"><path d="M6 8.5a6.5 6.5 0 0 1 0 7M10 6a10 10 0 0 1 0 12M14 3.5a13.5 13.5 0 0 1 0 17" fill="none" stroke="${color}" stroke-width="${strokeW}" stroke-linecap="round"/></g>`;
}

/** A two-tone "PossAbilities" wordmark element (editable), any alignment. */
function wordmarkEl(opts: {
  x: number;
  y: number;
  w: number;
  size: number;
  possColor: string;
  abilColor: string;
  align: "left" | "center" | "right";
}): TemplateElement {
  return {
    id: eid(),
    kind: "text",
    x: opts.x,
    y: opts.y,
    w: opts.w,
    h: 0.08,
    text: "PossAbilities",
    richText: `<span foreground="${opts.possColor}">Poss</span><span foreground="${opts.abilColor}">Abilities</span>`,
    color: opts.possColor,
    fontSize: opts.size,
    fontWeight: 800,
    align: opts.align,
  };
}

/** Avenir weight for a text element by its role:
 *  Heavy = PossAbilities logo + the person's name, Medium = job title,
 *  Regular = everything else. */
function brandFontFor(e: TemplateElement): string {
  const text = e.text ?? "";
  const rich = e.richText ?? "";
  if (rich.includes("Poss") || text === "PossAbilities") return "avenirblk"; // logo
  if (/\{\{\s*name\s*\}\}/i.test(text)) return "avenirhvy"; // person's name
  if (/\{\{\s*(title|jobtitle|role)\s*\}\}/i.test(text)) return "avenirmed"; // job title
  return "avenir";
}

/** Render every text element of a spec in the Avenir brand font (by role). */
function withBrandFont(spec: CardTemplateSpec): CardTemplateSpec {
  const fix = (s: SideSpec): SideSpec => ({
    ...s,
    elements: s.elements.map((e) =>
      e.kind === "text" && !e.font ? { ...e, font: brandFontFor(e) } : e,
    ),
  });
  return { front: fix(spec.front), back: fix(spec.back) };
}

/* --------------------------------- A · Colour Bar ------------------------- */

async function cardAFrontChrome(): Promise<string> {
  const bh = 30;
  const y0 = BASE_H - bh * 3;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<rect x="0" y="${u(y0)}" width="${W}" height="${u(bh)}" fill="${B_TEAL}"/>
<rect x="0" y="${u(y0 + bh)}" width="${W}" height="${u(bh)}" fill="${B_PURPLE}"/>
<rect x="0" y="${u(y0 + bh * 2)}" width="${W}" height="${u(bh)}" fill="${B_MAGENTA}"/>
${arcsMarkup(892, 66, 60, B_TEAL)}
</svg>`;
  return toPng(svg);
}

async function cardABackChrome(): Promise<string> {
  const bh = 30;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="${B_PURPLE}"/>
<rect x="0" y="0" width="${W}" height="${u(bh)}" fill="${B_TEAL}"/>
<rect x="0" y="${u(bh)}" width="${W}" height="${u(bh)}" fill="${B_MAGENTA}"/>
<rect x="${u(726)}" y="${u(150)}" width="${u(216)}" height="${u(216)}" rx="${u(16)}" fill="#ffffff"/>
${arcsMarkup(70, 496, 54, B_TEAL)}
</svg>`;
  return toPng(svg);
}

export async function cardAColourBarSpec(): Promise<CardTemplateSpec> {
  const [front, back] = await Promise.all([cardAFrontChrome(), cardABackChrome()]);
  return {
    front: {
      bg: `url("${front}")`,
      elements: [
        // Sizes match Jordan Robb's printed card (order #YWODVZE1), the house standard.
        wordmarkEl({ x: 0.061, y: 0.0915, w: 0.7, size: 70, possColor: B_MAGENTA, abilColor: B_PURPLE, align: "left" }),
        { id: eid(), kind: "text", x: 0.064, y: 0.244, w: 0.6, h: 0.05, text: "Live The Life You Choose", color: B_PURPLE, fontSize: 24, fontWeight: 700, align: "left" },
      ],
    },
    back: {
      bg: `url("${back}")`,
      elements: [
        { id: eid(), kind: "text", x: 0.065, y: 0.25, w: 0.62, h: 0.12, text: "{{name}}", color: "#ffffff", fontSize: 67, fontWeight: 800, align: "left" },
        { id: eid(), kind: "text", x: 0.066, y: 0.412, w: 0.62, h: 0.07, text: "{{title}}", color: B_TEAL, fontSize: 35, fontWeight: 700, align: "left" },
        { id: eid(), kind: "text", x: 0.16, y: 0.765, w: 0.5, h: 0.06, text: "Tap to connect", color: "#ffffff", fontSize: 32, fontWeight: 800, align: "left" },
        { id: eid(), kind: "text", x: 0.16, y: 0.844, w: 0.5, h: 0.063, text: "possabilities.org.uk", color: "#d9c3e6", fontSize: 29, fontWeight: 500, align: "left" },
        wordmarkEl({ x: 0.52, y: 0.88, w: 0.42, size: 41, possColor: B_TEAL, abilColor: "#ffffff", align: "right" }),
        { id: eid(), kind: "qr", x: 0.734, y: 0.264, w: 0.178, h: 0.283 },
      ],
    },
  };
}

/* --------------------------------- B · Purple Wave ------------------------ */

async function cardBFrontChrome(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="${B_PURPLE}"/>
<svg x="0" y="0" width="${W}" height="${H}" viewBox="0 0 428 270" preserveAspectRatio="none">
 <path d="M0 161 C120 111 230 225 428 143 L428 270 L0 270 Z" fill="${B_MAGENTA}"/>
 <path d="M0 168 C120 118 230 232 428 150 L428 270 L0 270 Z" fill="${B_TEAL}"/>
</svg>
${arcsMarkup(892, 66, 60, "#ffffff")}
</svg>`;
  return toPng(svg);
}

async function cardBBackChrome(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<svg x="0" y="0" width="${W}" height="${H}" viewBox="0 0 428 270" preserveAspectRatio="none">
 <path d="M0 0 L428 0 L428 96 C300 150 150 42 0 100 Z" fill="${B_TEAL}"/>
 <path d="M0 0 L428 0 L428 78 C300 132 150 24 0 82 Z" fill="${B_PURPLE}"/>
</svg>
</svg>`;
  return toPng(svg);
}

export async function cardBPurpleWaveSpec(): Promise<CardTemplateSpec> {
  const [front, back] = await Promise.all([cardBFrontChrome(), cardBBackChrome()]);
  return {
    front: {
      bg: `url("${front}")`,
      elements: [
        wordmarkEl({ x: 0.063, y: 0.13, w: 0.7, size: 46, possColor: B_TEAL, abilColor: "#ffffff", align: "left" }),
        { id: eid(), kind: "text", x: 0.064, y: 0.225, w: 0.6, h: 0.05, text: "Live The Life You Choose", color: "#ffffff", fontSize: 20, fontWeight: 700, align: "left" },
      ],
    },
    back: {
      bg: `url("${back}")`,
      elements: [
        wordmarkEl({ x: 0.5, y: 0.08, w: 0.44, size: 28, possColor: B_TEAL, abilColor: "#ffffff", align: "right" }),
        { id: eid(), kind: "text", x: 0.063, y: 0.52, w: 0.62, h: 0.12, text: "{{name}}", color: B_PURPLE, fontSize: 46, fontWeight: 800, align: "left" },
        { id: eid(), kind: "text", x: 0.064, y: 0.65, w: 0.62, h: 0.07, text: "{{title}}", color: B_MAGENTA, fontSize: 22, fontWeight: 700, align: "left" },
        { id: eid(), kind: "text", x: 0.145, y: 0.84, w: 0.5, h: 0.06, text: "Tap to connect", color: B_PURPLE, fontSize: 22, fontWeight: 800, align: "left" },
        { id: eid(), kind: "qr", x: 0.74, y: 0.58, w: 0.178, h: 0.283 },
      ],
    },
  };
}

/* --------------------------------- C · Big Pink --------------------------- */

/** A single bold left-facing arc stroke, centred near the right edge. */
function bigArc(cx: number, cy: number, r: number): string {
  const a1 = (118 * Math.PI) / 180;
  const a2 = (242 * Math.PI) / 180;
  const x1 = (cx + r * Math.cos(a1)).toFixed(1);
  const y1 = (cy + r * Math.sin(a1)).toFixed(1);
  const x2 = (cx + r * Math.cos(a2)).toFixed(1);
  const y2 = (cy + r * Math.sin(a2)).toFixed(1);
  return `<path d="M${u(Number(x1))} ${u(Number(y1))} A ${u(r)} ${u(r)} 0 0 1 ${u(Number(x2))} ${u(Number(y2))}" fill="none" stroke="${B_MAGENTA}" stroke-width="${u(26)}" stroke-linecap="round"/>`;
}

async function cardCFrontChrome(): Promise<string> {
  const cx = BASE_W - 10;
  const cy = BASE_H * 0.5;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="#ffffff"/>
${bigArc(cx, cy, 150)}
${bigArc(cx, cy, 290)}
${bigArc(cx, cy, 430)}
</svg>`;
  return toPng(svg);
}

async function cardCBackChrome(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="${B_TEAL}"/>
<rect x="${u(726)}" y="${u(96)}" width="${u(216)}" height="${u(216)}" rx="${u(16)}" fill="#ffffff"/>
<rect x="${u(64)}" y="${u(520)}" width="${u(420)}" height="${u(72)}" rx="${u(36)}" fill="${B_PURPLE}"/>
${arcsMarkup(92, 536, 42, "#ffffff")}
</svg>`;
  return toPng(svg);
}

export async function cardCBigPinkSpec(): Promise<CardTemplateSpec> {
  const [front, back] = await Promise.all([cardCFrontChrome(), cardCBackChrome()]);
  return {
    front: {
      bg: `url("${front}")`,
      elements: [
        wordmarkEl({ x: 0.063, y: 0.12, w: 0.6, size: 46, possColor: B_MAGENTA, abilColor: B_PURPLE, align: "left" }),
        { id: eid(), kind: "text", x: 0.064, y: 0.215, w: 0.5, h: 0.14, text: "Live The Life You Choose", color: B_PURPLE, fontSize: 30, fontWeight: 800, align: "left" },
      ],
    },
    back: {
      bg: `url("${back}")`,
      elements: [
        { id: eid(), kind: "text", x: 0.063, y: 0.22, w: 0.6, h: 0.14, text: "{{name}}", color: B_PURPLE, fontSize: 52, fontWeight: 800, align: "left" },
        { id: eid(), kind: "text", x: 0.064, y: 0.5, w: 0.6, h: 0.07, text: "{{title}}", color: B_PURPLE, fontSize: 24, fontWeight: 700, align: "left" },
        { id: eid(), kind: "text", x: 0.2, y: 0.8, w: 0.3, h: 0.06, text: "Tap to connect", color: "#ffffff", fontSize: 22, fontWeight: 800, align: "left" },
        wordmarkEl({ x: 0.52, y: 0.82, w: 0.42, size: 28, possColor: B_PURPLE, abilColor: B_PURPLE, align: "right" }),
        { id: eid(), kind: "qr", x: 0.734, y: 0.17, w: 0.178, h: 0.283 },
      ],
    },
  };
}

/** Build a preset's starting card spec by id (defaults to Perspective). */
export async function presetSpec(preset?: string | null): Promise<CardTemplateSpec> {
  if (preset === "possabilities") return defaultPossabilitiesSpec();
  if (preset === "pa-colourbar") return withBrandFont(await cardAColourBarSpec());
  if (preset === "pa-wave") return withBrandFont(await cardBPurpleWaveSpec());
  if (preset === "pa-bigpink") return withBrandFont(await cardCBigPinkSpec());
  return defaultPerspectiveSpec();
}

/** Registry of built-in card starting templates (extensible). */
export const CARD_PRESETS = [
  "perspective",
  "possabilities",
  "pa-colourbar",
  "pa-wave",
  "pa-bigpink",
] as const;
export type CardPreset = (typeof CARD_PRESETS)[number];

/* --------------------------- Apple Wallet banner -------------------------- */
// A purpose-built brand banner for the Wallet pass strip. Unlike cropping the
// whole business card into the short/wide strip (which letterboxes with side
// bars), this draws each brand's identity laid out for the banner shape:
// gradient background + wordmark + accent, mirroring the printed card.

// Strip @3x is 1125×369 (matches renderWalletStripSet's largest size).
const BANNER_W = 1125;
const BANNER_H = 369;

type Layer = { input: Buffer; top: number; left: number };

/** Downscale one @3x banner into the {x1,x2,x3} strip set Wallet expects. */
async function bannerStripSet(
  x3: Buffer,
): Promise<{ x1: Buffer; x2: Buffer; x3: Buffer }> {
  const [x2, x1] = await Promise.all([
    sharp(x3).resize(750, 246).png().toBuffer(),
    sharp(x3).resize(375, 123).png().toBuffer(),
  ]);
  return { x1, x2, x3 };
}

/**
 * Render the Wallet strip banner for a built-in preset, plus the solid pass
 * background colour that blends with it. Returns null for unknown presets
 * (the route then falls back to the cover-cropped card side).
 */
export async function renderWalletBanner(
  preset: string | null | undefined,
): Promise<{ strip: { x1: Buffer; x2: Buffer; x3: Buffer }; bgHex: string } | null> {
  const cx = BANNER_W / 2;

  if (preset === "possabilities") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${BANNER_W}" height="${BANNER_H}">
<defs><linearGradient id="pg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${PA_PURPLE}"/><stop offset="0.55" stop-color="#341a52"/><stop offset="1" stop-color="${PA_DEEP}"/></linearGradient></defs>
<rect width="${BANNER_W}" height="${BANNER_H}" fill="url(#pg)"/>
<circle cx="150" cy="70" r="150" fill="#ffffff" opacity="0.04"/>
<circle cx="1010" cy="320" r="170" fill="#ffffff" opacity="0.04"/>
<rect x="${cx - 65}" y="236" width="130" height="6" rx="3" fill="${PA_TEAL}"/>
</svg>`;
    const wordmark = await textOverlay({
      text: "PossAbilities",
      markup: `<span foreground="#ffffff">Poss</span><span foreground="${PA_MAGENTA}">Abilities</span>`,
      color: "#ffffff",
      fontSize: 92,
      bold: true,
      align: "center",
      x: cx,
      y: 172,
    });
    const tagline = await textOverlay({
      text: "ENABLING INCLUSIVE POSSIBILITIES",
      color: "#d9cceb",
      fontSize: 27,
      align: "center",
      x: cx,
      y: 300,
    });
    const layers = [wordmark, tagline].filter(Boolean) as Layer[];
    const x3 = await sharp(Buffer.from(svg)).composite(layers).png().toBuffer();
    return { strip: await bannerStripSet(x3), bgHex: PA_DEEP };
  }

  if (preset === "perspective") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${BANNER_W}" height="${BANNER_H}">
<defs>
 <linearGradient id="ng" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1a2046"/><stop offset="0.6" stop-color="#0f1330"/><stop offset="1" stop-color="#0a0d22"/></linearGradient>
 <radialGradient id="glow" cx="0.8" cy="0.2" r="0.5"><stop offset="0" stop-color="#3a4684" stop-opacity="0.5"/><stop offset="1" stop-color="#3a4684" stop-opacity="0"/></radialGradient>
 <linearGradient id="strip" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${LIME}"/><stop offset="0.5" stop-color="#5aa0e0"/><stop offset="1" stop-color="${ORANGE}"/></linearGradient>
</defs>
<rect width="${BANNER_W}" height="${BANNER_H}" fill="url(#ng)"/>
<rect width="${BANNER_W}" height="${BANNER_H}" fill="url(#glow)"/>
<rect x="${cx - 100}" y="248" width="200" height="8" rx="4" fill="url(#strip)"/>
</svg>`;
    const line1 = await textOverlay({
      text: "PERSPECTIVE",
      color: "#ffffff",
      fontSize: 66,
      bold: true,
      align: "center",
      x: cx,
      y: 104,
    });
    const line2 = await textOverlay({
      text: "STUDIO",
      color: "#ffffff",
      fontSize: 66,
      bold: true,
      align: "center",
      x: cx,
      y: 190,
    });
    const layers = [line1, line2].filter(Boolean) as Layer[];
    const x3 = await sharp(Buffer.from(svg)).composite(layers).png().toBuffer();
    return { strip: await bannerStripSet(x3), bgHex: NAVY };
  }

  return null;
}
