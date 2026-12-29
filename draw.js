// Görsel işleri: sayfayı küçültme, orijinal yazıyı silip Türkçesini yazma.

const FONT = '"Comic Relief", "Comic Sans MS", sans-serif';
const MAX_WIDTH = 1600;

export function fontReady() {
  return document.fonts.load(`700 20px ${FONT}`, "Ağış").catch(() => {});
}

export function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  return canvas;
}

// iPad'de canvas belleği hemen geri verilsin.
export function freeCanvas(canvas) {
  canvas.width = canvas.height = 0;
}

export function toJpeg(canvas, quality = 0.9) {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob.arrayBuffer()) : reject(new Error("Sayfa görsele çevrilemedi.")),
    "image/jpeg", quality));
}

export const toBitmap = buffer => createImageBitmap(new Blob([buffer]));

export async function resizeToJpeg(source, { maxWidth = MAX_WIDTH, maxSide = Infinity, quality = 0.9 } = {}) {
  const bitmap = await toBitmap(source);
  const scale = Math.min(1, maxWidth / bitmap.width, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = makeCanvas(bitmap.width * scale, bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const jpeg = await toJpeg(canvas, quality);
  freeCanvas(canvas);
  return jpeg;
}

const median = values => values.sort((a, b) => a - b)[values.length >> 1];

/** Kutunun kenarlarındaki renge bakıp baloncuğun zemin rengini bulur. */
function backgroundColor(ctx, x1, y1, x2, y2) {
  const { width, height } = ctx.canvas;
  x1 = Math.max(0, x1); y1 = Math.max(0, y1);
  x2 = Math.min(width - 1, x2); y2 = Math.min(height - 1, y2);
  const w = x2 - x1 + 1, h = y2 - y1 + 1;
  if (w < 1 || h < 1) return [255, 255, 255];

  const { data } = ctx.getImageData(x1, y1, w, h);
  const r = [], g = [], b = [];
  const take = (x, y) => {
    const i = (y * w + x) * 4;
    r.push(data[i]); g.push(data[i + 1]); b.push(data[i + 2]);
  };
  for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 20))) { take(x, 0); take(x, h - 1); }
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 20))) { take(0, y); take(w - 1, y); }
  return [median(r), median(g), median(b)];
}

function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (!line || ctx.measureText(next).width <= maxWidth) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

/** Metnin kutuya sığdığı en büyük punto. */
function fitText(ctx, text, width, height) {
  const largest = Math.min(48, Math.max(12, Math.floor(height / 2)));
  for (let size = largest; ; size--) {
    ctx.font = `700 ${size}px ${FONT}`;
    const lines = wrap(ctx, text, width);
    const lineHeight = size * 1.22;
    const fits = lines.length * lineHeight <= height && lines.every(l => ctx.measureText(l).width <= width);
    if (fits || size <= 9) return { lines, lineHeight };
  }
}

export function bubbleRect(box, width, height) {
  const [ymin, xmin, ymax, xmax] = box;
  return {
    x: Math.round(xmin / 1000 * width),
    y: Math.round(ymin / 1000 * height),
    w: Math.max(10, Math.round((xmax - xmin) / 1000 * width)),
    h: Math.max(10, Math.round((ymax - ymin) / 1000 * height)),
  };
}

function drawBubble(ctx, bubble) {
  const { x, y, w, h } = bubbleRect(bubble.box, ctx.canvas.width, ctx.canvas.height);
  const [r, g, b] = backgroundColor(ctx, x, y, x + w, y + h);

  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x - 3, y - 3, w + 6, h + 6, 8);
  else ctx.rect(x - 3, y - 3, w + 6, h + 6);
  ctx.fill();

  const text = bubble.tr.trim();
  if (!text) return;
  ctx.fillStyle = 0.299 * r + 0.587 * g + 0.114 * b > 128 ? "#0f0f0f" : "#f5f5f5";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const { lines, lineHeight } = fitText(ctx, text, w, h);
  const top = y + (h - lines.length * lineHeight) / 2;
  lines.forEach((line, i) => ctx.fillText(line, x + w / 2, top + (i + 0.5) * lineHeight));
}

/** Sayfayı canvas'a çizer. bubbles verilirse Türkçe metinleri yerleştirir. */
export async function drawPage(canvas, image, bubbles) {
  const [bitmap] = await Promise.all([toBitmap(image), bubbles ? fontReady() : null]);
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  bubbles?.forEach(b => drawBubble(ctx, b));
}
