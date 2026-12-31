// Draws the pledge card on its canvas. pledge-card.tsx loads this on demand:
// the card is far down the page, and /awareness sits at the initial JS budget
// (SPEC §13.2).

import { CARD, LOGO_TOP, cardLayout } from "./pledge-text";

const { width: W, height: H, size: SIZE } = CARD;
const PAPER = "#FEFAF2";
const INK = "#25221E";
const MUTED = "#5C564D";
const BLUE = "#2B41F0";
const TEAL = "#006C75";
const TEAL_TINT = "#DDF3F5";
const TILES = ["#C92827", "#07AC06", "#2B41F0"];
const TEXT_WIDTH = CARD.textWidth;

function fontVar(name: string): string {
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return v || "sans-serif";
}

let logoPromise: Promise<HTMLImageElement> | null = null;
function loadLogo(): Promise<HTMLImageElement> {
  logoPromise ??= (async () => {
    const img = new Image();
    img.src = "/brand/foa-logo.svg";
    await img.decode();
    return img;
  })();
  return logoPromise;
}

export type CardText = {
  title: string;
  lead: string;
  promise: string;
  neighbour: string;
  quote: string;
  source: string;
};

export async function drawCard(
  c: HTMLCanvasElement,
  text: CardText,
  isCurrent: () => boolean
): Promise<boolean> {
  const display = fontVar("--font-baloo");
  const body = fontVar("--font-inter");
  // A face that fails to load must not stop the card: canvas falls back.
  await Promise.allSettled([
    document.fonts.load(`800 ${SIZE.promise}px ${display}`, text.promise),
    document.fonts.load(`500 ${SIZE.quote}px ${body}`, text.quote),
  ]);
  const logo = await loadLogo().catch(() => null);
  // The visitor may have edited the card while the fonts or logo loaded.
  // An earlier draw must never paint over the current preview.
  if (!isCurrent()) return false;
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  if (!ctx) return false;

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#E7DECF";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(48, 48, W - 96, H - 96, 64);
  ctx.fill();
  ctx.stroke();

  TILES.forEach((colour, i) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.roundRect(110 + i * 58, 120, 44, 44, 10);
    ctx.fill();
  });

  const { x } = CARD;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = TEAL;
  ctx.font = `700 60px ${display}`;
  ctx.fillText(text.title, x, 260);

  const leadFont = `700 ${SIZE.lead}px ${display}`;
  const promiseFont = `800 ${SIZE.promise}px ${display}`;
  const measureIn = (font: string) => (s: string) => {
    ctx.font = font;
    return ctx.measureText(s).width;
  };
  const layout = cardLayout(text, {
    lead: measureIn(leadFont),
    promise: measureIn(promiseFont),
  });

  ctx.fillStyle = INK;
  ctx.font = leadFont;
  for (const line of layout.lead) ctx.fillText(line.text, x, line.y);

  ctx.fillStyle = BLUE;
  ctx.font = promiseFont;
  for (const line of layout.promise) ctx.fillText(line.text, x, line.y);

  const pillH = CARD.pillHeight;
  ctx.font = `600 ${SIZE.pill}px ${body}`;
  const pillW = Math.min(
    TEXT_WIDTH,
    ctx.measureText(text.neighbour).width + 64
  );
  ctx.fillStyle = TEAL_TINT;
  ctx.beginPath();
  ctx.roundRect(x, layout.pillY, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.fillStyle = TEAL;
  ctx.fillText(text.neighbour, x + 32, layout.pillY + 51, TEXT_WIDTH - 64);

  ctx.fillStyle = INK;
  ctx.font = `italic 500 ${SIZE.quote}px ${body}`;
  ctx.fillText(text.quote, x, layout.quoteY, TEXT_WIDTH);
  ctx.fillStyle = MUTED;
  ctx.font = `500 ${SIZE.source}px ${body}`;
  ctx.fillText(text.source, x, layout.sourceY, TEXT_WIDTH);

  if (logo) {
    const { width, height, right } = CARD.logo;
    ctx.drawImage(logo, W - right - width, LOGO_TOP, width, height);
  }
  return true;
}
