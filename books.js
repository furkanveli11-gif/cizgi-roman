// Kitap işleri: ekleme, sayfa görseli, hikâye kartı, çeviri, PDF ve taşıma dosyası.

import * as db from "./db.js";
import * as gemini from "./gemini.js";
import { resizeToJpeg, drawPage, makeCanvas, freeCanvas, toJpeg } from "./draw.js";
import { storyFromAnalysis, mergeFindings, buildContext } from "./story.js";

const STORY_MAX_PAGES = 40;
const STORY_MAX_BYTES = 12 * 1024 * 1024;
const STORY_RETRY_MS = 60_000;
const PDF_DPI = 150;
const IMAGE = /\.(jpe?g|png|webp|gif|avif)$/i;

const lib = name => new URL(`./${name}`, import.meta.url).href;

// --- Aynı iş iki kez başlamasın ---

const running = new Map();
function once(key, work) {
  if (!running.has(key)) running.set(key, work().finally(() => running.delete(key)));
  return running.get(key);
}

// --- PDF okuma ---

let pdfjs;
let openPdf = { id: null, doc: null };

// PDF işleri sıraya girer: biri belgeyi kullanırken öteki kapatmasın.
let pdfQueue = Promise.resolve();
function withPdf(work) {
  const next = pdfQueue.then(work);
  pdfQueue = next.catch(() => {});
  return next;
}

async function loadPdf(id, data) {
  if (openPdf.id === id) return openPdf.doc;
  if (!pdfjs) {
    pdfjs = await import("./pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = lib("pdf.worker.min.mjs");
  }
  const bytes = data ?? await db.get("files", id);
  if (!bytes) throw new Error("Kitabın dosyası bulunamadı. Kitabı silip yeniden ekle.");
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes.slice(0)), // pdf.js veriyi devralır, bizdeki kopya kalsın
    isEvalSupported: false,
    standardFontDataUrl: lib(""),
  }).promise;
  openPdf.doc?.destroy();
  openPdf = { id, doc };
  return doc;
}

async function pdfPageToJpeg(doc, n) {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(PDF_DPI / 72, 1600 / base.width);
  const viewport = page.getViewport({ scale });
  const canvas = makeCanvas(viewport.width, viewport.height);
  await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  page.cleanup();
  const jpeg = await toJpeg(canvas);
  freeCanvas(canvas);
  return jpeg;
}

// --- Kitap ekleme ---

async function hashId(buffer) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return [...digest.slice(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
}

const naturalOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" }).compare;
const isPageImage = name => IMAGE.test(name) && !/(^|\/)(\.|__MACOSX)/.test(name);
const startsWith = (bytes, text) => [...text].every((c, i) => bytes[i] === c.charCodeAt(0));

function readRar(buffer) {
  const worker = new Worker(new URL("./rar-worker.js", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.error) return reject(new Error(data.error));
      resolve(data.entries
        .filter(f => isPageImage(f.name))
        .map(f => ({ name: f.name, read: async () => f.bytes })));
    };
    worker.onerror = () => reject(new Error("CBR dosyası açılamadı."));
    worker.postMessage(buffer);
  }).finally(() => worker.terminate());
}

/** Dosyayı uzantısına değil içeriğine bakarak açar. report(metin) ilerlemeyi bildirir. */
export async function addBook(file, report) {
  report("Dosya okunuyor");
  const buffer = await file.arrayBuffer();
  const head = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
  const id = await hashId(buffer);
  const title = file.name.replace(/\.(pdf|cbz|cbr|zip|rar)$/i, "");

  if (startsWith(head, "PK")) {
    const { default: JSZip } = await import("./jszip.mjs");
    const zip = await JSZip.loadAsync(buffer);
    if (zip.file("kitap.json")) return importPackage(zip, report);
    const entries = Object.values(zip.files)
      .filter(f => !f.dir && isPageImage(f.name))
      .map(f => ({ name: f.name, read: () => f.async("arraybuffer") }));
    return addImages(id, title, entries, report);
  }
  if (startsWith(head, "Rar!")) {
    return addImages(id, title, await readRar(buffer), report);
  }
  if (startsWith(head, "%PDF") || /\.pdf$/i.test(file.name)) {
    const old = await db.get("books", id);
    if (old) return old;
    const { total, first } = await withPdf(async () => {
      const doc = await loadPdf(id, buffer);
      return { total: doc.numPages, first: await pdfPageToJpeg(doc, 1) };
    });
    await db.put("files", buffer, id);
    await db.put("images", first, db.pageKey(id, 1));
    return saveNewBook(id, title, total, first);
  }
  throw new Error("Bu dosya açılamadı. PDF, CBZ ya da CBR seç.");
}

async function addImages(id, title, entries, report) {
  const old = await db.get("books", id);
  if (old) return old;
  if (!entries.length) throw new Error("Dosyanın içinde sayfa görseli bulunamadı.");
  entries.sort((a, b) => naturalOrder(a.name, b.name));
  let first;
  for (let i = 0; i < entries.length; i++) {
    report(`Sayfalar ekleniyor ${i + 1}/${entries.length}`);
    const jpeg = await resizeToJpeg(await entries[i].read());
    first ??= jpeg;
    await db.put("images", jpeg, db.pageKey(id, i + 1));
  }
  return saveNewBook(id, title, entries.length, first);
}

async function saveNewBook(id, title, total, firstPage) {
  const cover = await resizeToJpeg(firstPage, { maxWidth: 480, quality: 0.8 });
  const book = { id, title, total, cover, added: Date.now(), lastPage: 1, story: null };
  await db.put("books", book);
  navigator.storage?.persist?.().catch(() => {});
  return book;
}

// --- Kitap ve sayfa kayıtları ---

export const getBook = id => db.get("books", id);
export const getPage = (id, n) => db.get("pages", db.pageKey(id, n));
export const savePage = (id, n, page) => db.put("pages", page, db.pageKey(id, n));
export const translatedCount = async id => (await db.translatedKeys(id)).length;

/** Kitap kaydını okuyup değiştirir, böylece aynı anda yapılan başka değişiklikler ezilmez. */
let bookQueue = Promise.resolve();
export function updateBook(id, change) {
  const next = bookQueue.then(async () => {
    const book = await db.get("books", id);
    if (!book) return null;
    change(book);
    await db.put("books", book);
    return book;
  });
  bookQueue = next.catch(() => {});
  return next;
}

export async function listBooks() {
  const books = await db.allBooks();
  books.sort((a, b) => b.added - a.added);
  return Promise.all(books.map(async b => ({ ...b, done: await translatedCount(b.id) })));
}

export async function removeBook(id) {
  await withPdf(() => {
    if (openPdf.id !== id) return;
    openPdf.doc.destroy();
    openPdf = { id: null, doc: null };
  });
  await db.deleteBook(id);
}

export function pageImage(id, n) {
  return once(`image:${id}/${n}`, async () => {
    const key = db.pageKey(id, n);
    const saved = await db.get("images", key);
    if (saved) return saved;
    const jpeg = await withPdf(async () => pdfPageToJpeg(await loadPdf(id), n));
    await db.put("images", jpeg, key);
    return jpeg;
  });
}

// --- Hikâye kartı ---

const storyFailedAt = new Map();

export function buildStory(id) {
  return once(`story:${id}`, async () => {
    const book = await getBook(id);
    const pages = [];
    let size = 0;
    for (let n = 1; n <= Math.min(book.total, STORY_MAX_PAGES); n++) {
      const jpeg = await resizeToJpeg(await pageImage(id, n), { maxSide: 1300, quality: 0.75 });
      if (pages.length && size + jpeg.byteLength > STORY_MAX_BYTES) break;
      pages.push({ n, jpeg });
      size += jpeg.byteLength;
    }
    const analysis = await gemini.analyzeStory(book.title, pages);
    const saved = await updateBook(id, b => {
      b.story = storyFromAnalysis(analysis, pages.length, b.story?.notes);
    });
    return saved?.story ?? null;
  });
}

/** Kart yoksa hazırlar. Hazırlanamazsa çeviri kartsız sürer, bir dakika sonra yeniden denenir. */
async function ensureStory(id) {
  const book = await getBook(id);
  if (book?.story) return book.story;
  if (Date.now() - (storyFailedAt.get(id) ?? 0) < STORY_RETRY_MS) return null;
  try {
    return await buildStory(id);
  } catch (err) {
    if (["key", "network", "model", "quota"].includes(err.kind)) throw err; // sayfa çevirisi de aynı nedenle başarısız olur
    storyFailedAt.set(id, Date.now());
    return null;
  }
}

// --- Çeviri ---

export function translate(id, n, { force = false } = {}) {
  return once(`translate:${id}/${n}`, async () => {
    if (!force) {
      const saved = await getPage(id, n);
      if (saved) return saved;
    }
    const story = await ensureStory(id);
    const context = await buildContext(story, n, p => getPage(id, p));
    const result = await gemini.translatePage(await pageImage(id, n), context, !!story?.rtl);

    if (!await getBook(id)) throw new Error("Kitap silinmiş."); // çeviri sürerken silindiyse geri yazma
    const page = { bubbles: result.bubbles, summary: result.page_summary || "", withStory: !!story };
    await savePage(id, n, page);
    if (story) await updateBook(id, b => { mergeFindings(b.story, n, result); });
    return page;
  });
}

export const forgetTranslations = id => db.clearPages(id);

// --- PDF ---

export async function makePdf(id, report) {
  const { PDFDocument } = await import("./pdf-lib.mjs");
  const book = await getBook(id);
  const pdf = await PDFDocument.create();
  pdf.setTitle(book.title);
  const canvas = makeCanvas(1, 1);
  for (let n = 1; n <= book.total; n++) {
    report(`PDF hazırlanıyor ${n}/${book.total}`);
    const page = await getPage(id, n);
    await drawPage(canvas, await pageImage(id, n), page?.bubbles);
    const image = await pdf.embedJpg(await toJpeg(canvas, 0.88));
    const width = image.width * 72 / PDF_DPI, height = image.height * 72 / PDF_DPI;
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  freeCanvas(canvas);
  return new File([await pdf.save()], `${book.title} (TR).pdf`, { type: "application/pdf" });
}

// --- Başka cihaza taşıma ---

export async function makePackage(id, report) {
  const { default: JSZip } = await import("./jszip.mjs");
  const book = await getBook(id);
  const zip = new JSZip();
  const pages = {};
  for (let n = 1; n <= book.total; n++) {
    report(`Taşıma dosyası hazırlanıyor ${n}/${book.total}`);
    zip.file(`sayfalar/${String(n).padStart(4, "0")}.jpg`, await pageImage(id, n));
    const page = await getPage(id, n);
    if (page) pages[n] = page;
  }
  const { title, total, lastPage, story } = book;
  zip.file("kitap.json", JSON.stringify({ surum: 1, id, title, total, lastPage, story, pages }));
  const blob = await zip.generateAsync({ type: "blob" });
  return new File([blob], `${title} (tasima).zip`, { type: "application/zip" });
}

async function importPackage(zip, report) {
  const data = JSON.parse(await zip.file("kitap.json").async("string"));
  const old = await getBook(data.id);
  let first;
  for (let n = 1; n <= data.total; n++) {
    report(`Kitap aktarılıyor ${n}/${data.total}`);
    const jpeg = await zip.file(`sayfalar/${String(n).padStart(4, "0")}.jpg`).async("arraybuffer");
    first ??= jpeg;
    await db.put("images", jpeg, db.pageKey(data.id, n));
    if (data.pages[n]) await savePage(data.id, n, data.pages[n]);
  }
  if (!old) await saveNewBook(data.id, data.title, data.total, first);
  return updateBook(data.id, b => {
    b.story = data.story ?? b.story;
    b.lastPage = data.lastPage || 1;
  });
}
