/**
 * Client-side greeting card renderer and pure helpers.
 * Everything here runs locally on a canvas; nothing is uploaded or logged.
 */

export type CardLanguage = "ar" | "en";
export type CardTemplateId = "night" | "royal" | "evergreen";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

export interface CardFontOption {
  id: string;
  family: string;
  weight: number;
  languages: CardLanguage[];
}

export const CARD_FONTS: CardFontOption[] = [
  { id: "aref", family: "Aref Ruqaa", weight: 700, languages: ["ar"] },
  { id: "lateef", family: "Lateef", weight: 700, languages: ["ar"] },
  { id: "katibeh", family: "Katibeh", weight: 400, languages: ["ar"] },
  { id: "lalezar", family: "Lalezar", weight: 400, languages: ["ar"] },
  { id: "cairo", family: "Cairo", weight: 700, languages: ["ar", "en"] },
  { id: "greatvibes", family: "Great Vibes", weight: 400, languages: ["en"] },
  { id: "dancingscript", family: "Dancing Script", weight: 700, languages: ["en"] },
  { id: "caveat", family: "Caveat", weight: 600, languages: ["en"] },
];

export interface CardTextColor {
  id: string;
  hex: string;
}

export const CARD_TEXT_COLORS: CardTextColor[] = [
  { id: "gold", hex: "#ffd23f" },
  { id: "cream", hex: "#fff4d6" },
  { id: "white", hex: "#ffffff" },
  { id: "blush", hex: "#ffb3c0" },
  { id: "mint", hex: "#b8f5d1" },
];

export interface CardTemplateMeta {
  id: CardTemplateId;
  colors: [string, string, string];
  accent: string;
}

export const CARD_TEMPLATES: CardTemplateMeta[] = [
  { id: "night", colors: ["#081226", "#1b2a5e", "#33225e"], accent: "#ffd23f" },
  { id: "royal", colors: ["#3a0a18", "#7a1b2e", "#9b2f2a"], accent: "#ffd23f" },
  { id: "evergreen", colors: ["#062b1d", "#0d4a32", "#146344"], accent: "#ffd23f" },
];

export const MESSAGE_SIZE_MIN = 0.8;
export const MESSAGE_SIZE_MAX = 1.35;
export const MESSAGE_SIZE_DEFAULT = 1;

export function defaultCardMessage(language: CardLanguage): string {
  return language === "ar"
    ? "ميلاد مجيد وسنة جديدة مفرحة! كل عام وأنتم بخير."
    : "Merry Christmas and a blessed New Year!";
}

export function defaultCardFontId(language: CardLanguage): string {
  return language === "ar" ? "aref" : "greatvibes";
}

export function fontsForLanguage(language: CardLanguage): CardFontOption[] {
  return CARD_FONTS.filter((font) => font.languages.includes(language));
}

export function resolveCardFont(fontId: string, language: CardLanguage): CardFontOption {
  const allowed = fontsForLanguage(language);
  return allowed.find((font) => font.id === fontId) ?? allowed[0] ?? CARD_FONTS[0];
}

export function resolveTemplate(template: string | null | undefined): CardTemplateMeta {
  return CARD_TEMPLATES.find((item) => item.id === template) ?? CARD_TEMPLATES[0];
}

export function clampMessageSize(value: number): number {
  if (!Number.isFinite(value)) return MESSAGE_SIZE_DEFAULT;
  return Math.min(MESSAGE_SIZE_MAX, Math.max(MESSAGE_SIZE_MIN, Math.round(value * 100) / 100));
}

export function buildCardShareText(input: {
  language: CardLanguage;
  to: string;
  message: string;
  from: string;
}): string {
  const message = input.message.trim() || defaultCardMessage(input.language);
  const lines: string[] = [];
  const to = input.to.trim();
  if (to) lines.push(input.language === "ar" ? `إلى ${to}` : `To ${to}`);
  lines.push(message);
  const from = input.from.trim();
  if (from) lines.push(input.language === "ar" ? `— ${from}` : `— ${from}`);
  return lines.join("\n");
}

export interface GreetingCardRenderOptions {
  template: CardTemplateId;
  language: CardLanguage;
  fontId: string;
  textColor: string;
  messageSize: number;
  to: string;
  message: string;
  from: string;
  /** 0..1 progressive reveal of the greeting message. */
  reveal: number;
}

export function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  const paragraphs = text.replace(/\r/g, "").split("\n");
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (paragraphs.length > 1) lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
        continue;
      }
      // Break an exceptionally long word by character.
      let chunk = "";
      for (const char of word) {
        const next = chunk + char;
        if (chunk && ctx.measureText(next).width > maxWidth) {
          lines.push(chunk);
          chunk = char;
        } else {
          chunk = next;
        }
      }
      current = chunk;
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [""];
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  points: number,
  rotation = -Math.PI / 2,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = rotation + (i * Math.PI) / points;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawBackground(ctx: CanvasRenderingContext2D, template: CardTemplateMeta): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, CARD_HEIGHT);
  gradient.addColorStop(0, template.colors[0]);
  gradient.addColorStop(0.55, template.colors[1]);
  gradient.addColorStop(1, template.colors[2]);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  const glow = ctx.createRadialGradient(
    CARD_WIDTH / 2,
    CARD_HEIGHT * 0.18,
    40,
    CARD_WIDTH / 2,
    CARD_HEIGHT * 0.18,
    CARD_WIDTH * 0.7,
  );
  glow.addColorStop(0, "rgba(255, 220, 130, 0.22)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
}

function drawBorder(ctx: CanvasRenderingContext2D, accent: string): void {
  ctx.save();
  roundedRectPath(ctx, 30, 30, CARD_WIDTH - 60, CARD_HEIGHT - 60, 32);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.stroke();

  roundedRectPath(ctx, 48, 48, CARD_WIDTH - 96, CARD_HEIGHT - 96, 22);
  ctx.strokeStyle = "rgba(255, 244, 214, 0.5)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function drawBethlehemStar(ctx: CanvasRenderingContext2D, accent: string): void {
  const cx = CARD_WIDTH / 2;
  const cy = 205;
  ctx.save();
  const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, 150);
  halo.addColorStop(0, "rgba(255, 226, 120, 0.65)");
  halo.addColorStop(0.5, "rgba(255, 210, 63, 0.2)");
  halo.addColorStop(1, "rgba(255, 210, 63, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, 150, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = accent;
  drawStar(ctx, cx, cy, 62, 24, 4, -Math.PI / 2);
  ctx.fill();
  drawStar(ctx, cx, cy, 38, 15, 4, -Math.PI / 4);
  ctx.fillStyle = "rgba(255, 250, 230, 0.85)";
  ctx.fill();
  ctx.restore();
}

function drawNightDecor(ctx: CanvasRenderingContext2D): void {
  const random = seededRandom(20261225);
  ctx.save();
  for (let i = 0; i < 90; i += 1) {
    const x = 70 + random() * (CARD_WIDTH - 140);
    const y = 70 + random() * (CARD_HEIGHT - 140);
    const radius = 1.2 + random() * 2.8;
    const alpha = 0.25 + random() * 0.6;
    ctx.fillStyle = `rgba(255, 248, 220, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  // Snowy hills along the bottom edge.
  ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
  ctx.beginPath();
  ctx.moveTo(0, CARD_HEIGHT);
  ctx.lineTo(0, CARD_HEIGHT - 130);
  ctx.quadraticCurveTo(CARD_WIDTH * 0.28, CARD_HEIGHT - 210, CARD_WIDTH * 0.55, CARD_HEIGHT - 120);
  ctx.quadraticCurveTo(CARD_WIDTH * 0.8, CARD_HEIGHT - 50, CARD_WIDTH, CARD_HEIGHT - 150);
  ctx.lineTo(CARD_WIDTH, CARD_HEIGHT);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRoyalDecor(ctx: CanvasRenderingContext2D, accent: string): void {
  ctx.save();
  const corners: Array<[number, number, number, number]> = [
    [92, 92, 1, 1],
    [CARD_WIDTH - 92, 92, -1, 1],
    [92, CARD_HEIGHT - 92, 1, -1],
    [CARD_WIDTH - 92, CARD_HEIGHT - 92, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx, sy);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, 74);
    ctx.lineTo(0, 26);
    ctx.quadraticCurveTo(0, 0, 26, 0);
    ctx.lineTo(74, 0);
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 210, 63, 0.85)";
    drawStar(ctx, 32, 32, 16, 6, 4, 0);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = "rgba(255, 210, 63, 0.35)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(120, 132);
  ctx.lineTo(CARD_WIDTH - 120, 132);
  ctx.moveTo(120, CARD_HEIGHT - 132);
  ctx.lineTo(CARD_WIDTH - 120, CARD_HEIGHT - 132);
  ctx.stroke();
  ctx.restore();
}

function drawEvergreenDecor(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  const branches: Array<[number, number, number, number]> = [
    [-20, 40, 190, 190],
    [CARD_WIDTH + 20, 40, CARD_WIDTH - 190, 190],
    [-20, CARD_HEIGHT - 40, 190, CARD_HEIGHT - 190],
    [CARD_WIDTH + 20, CARD_HEIGHT - 40, CARD_WIDTH - 190, CARD_HEIGHT - 190],
  ];
  for (const [x1, y1, x2, y2] of branches) {
    ctx.strokeStyle = "rgba(120, 220, 160, 0.75)";
    ctx.lineWidth = 10;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    for (let i = 1; i <= 6; i += 1) {
      const t = i / 7;
      const bx = x1 + (x2 - x1) * t;
      const by = y1 + (y2 - y1) * t;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      ctx.lineWidth = 5;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + nx * 34 * side + (dx / len) * 22, by + ny * 34 * side + (dy / len) * 22);
        ctx.stroke();
      }
    }
  }
  const baubles: Array<[number, number, string]> = [
    [120, 120, "#ff5a6e"],
    [CARD_WIDTH - 130, 140, "#ffd23f"],
    [130, CARD_HEIGHT - 130, "#ffd23f"],
    [CARD_WIDTH - 120, CARD_HEIGHT - 120, "#ff5a6e"],
  ];
  for (const [x, y, color] of baubles) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
    ctx.beginPath();
    ctx.arc(x - 5, y - 5, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  const random = seededRandom(1225);
  for (let i = 0; i < 40; i += 1) {
    const x = 80 + random() * (CARD_WIDTH - 160);
    const y = 80 + random() * (CARD_HEIGHT - 160);
    ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
    ctx.beginPath();
    ctx.arc(x, y, 1.5 + random() * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function cardFontString(font: CardFontOption, size: number, language: CardLanguage): string {
  const fallback = language === "ar" ? "Cairo" : "Caveat";
  return `${font.weight} ${Math.round(size)}px "${font.family}", "${fallback}", sans-serif`;
}

function resetTextEffects(ctx: CanvasRenderingContext2D, color: string, blur = 14): void {
  ctx.fillStyle = color;
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = 4;
}

export function renderGreetingCard(
  ctx: CanvasRenderingContext2D,
  options: GreetingCardRenderOptions,
): void {
  const template = resolveTemplate(options.template);
  const font = resolveCardFont(options.fontId, options.language);
  const color = options.textColor || "#ffd23f";
  const language = options.language;

  ctx.save();
  ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.direction = language === "ar" ? "rtl" : "ltr";

  drawBackground(ctx, template);
  if (template.id === "night") drawNightDecor(ctx);
  else if (template.id === "royal") drawRoyalDecor(ctx, template.accent);
  else drawEvergreenDecor(ctx);
  drawBorder(ctx, template.accent);
  drawBethlehemStar(ctx, template.accent);

  const centerX = CARD_WIDTH / 2;

  // Recipient line.
  const to = options.to.trim();
  if (to) {
    const prefix = language === "ar" ? "إلى " : "To ";
    const recipientSize = language === "ar" ? 60 : 62;
    ctx.save();
    ctx.font = cardFontString(font, recipientSize, language);
    resetTextEffects(ctx, color, 12);
    let recipientText = `${prefix}${to}`;
    while (ctx.measureText(recipientText).width > 820 && recipientText.length > prefix.length + 2) {
      recipientText = `${recipientText.slice(0, -2)}…`;
    }
    ctx.fillText(recipientText, centerX, 398);
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = "rgba(255, 210, 63, 0.75)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(centerX - 150, 456);
    ctx.lineTo(centerX - 22, 456);
    ctx.moveTo(centerX + 22, 456);
    ctx.lineTo(centerX + 150, 456);
    ctx.stroke();
    ctx.fillStyle = template.accent;
    drawStar(ctx, centerX, 456, 12, 5, 4, 0);
    ctx.fill();
    ctx.restore();
  }

  // Message block.
  const rawMessage = options.message.trim() || defaultCardMessage(language);
  const maxWidth = 820;
  const baseSize = language === "ar" ? 72 : 76;
  let fontSize = Math.max(34, baseSize * clampMessageSize(options.messageSize));
  let lines: string[] = [];
  let lineHeight = fontSize * 1.45;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    ctx.font = cardFontString(font, fontSize, language);
    lines = wrapCanvasText(ctx, rawMessage, maxWidth);
    lineHeight = fontSize * 1.45;
    if (lines.length * lineHeight <= 500) break;
    fontSize = Math.max(32, fontSize * 0.9);
  }

  const blockHeight = lines.length * lineHeight;
  const blockAreaTop = 520;
  const blockAreaHeight = 500;
  const startY = blockAreaTop + Math.max(0, (blockAreaHeight - blockHeight) / 2) + lineHeight / 2;

  ctx.save();
  ctx.font = cardFontString(font, fontSize, language);
  const maxLineWidth = Math.max(
    1,
    ...lines.map((line) => ctx.measureText(line).width),
  );
  const blockLeft = centerX - maxLineWidth / 2;
  const blockRight = centerX + maxLineWidth / 2;
  const blockTop = startY - lineHeight / 2;
  const reveal = Math.min(1, Math.max(0, options.reveal));

  if (reveal < 0.999) {
    ctx.beginPath();
    if (language === "ar") {
      const clipX = blockRight - maxLineWidth * reveal;
      ctx.rect(clipX, blockTop - 10, maxLineWidth * reveal + 4, blockHeight + 20);
    } else {
      ctx.rect(blockLeft - 4, blockTop - 10, maxLineWidth * reveal + 4, blockHeight + 20);
    }
    ctx.clip();
  }

  resetTextEffects(ctx, color, 16);
  lines.forEach((line, index) => {
    ctx.fillText(line, centerX, startY + index * lineHeight);
  });
  ctx.restore();

  // Sender signature.
  const from = options.from.trim();
  if (from) {
    const fromSize = language === "ar" ? 54 : 58;
    ctx.save();
    ctx.font = cardFontString(font, fromSize, language);
    resetTextEffects(ctx, template.accent, 10);
    let fromText = `— ${from}`;
    while (ctx.measureText(fromText).width > 780 && fromText.length > 4) {
      fromText = `${fromText.slice(0, -2)}…`;
    }
    ctx.fillText(fromText, centerX, 1150);
    ctx.restore();
  }

  ctx.restore();
}
