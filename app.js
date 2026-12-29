// Ekranlar: kitaplık, okuyucu ve pencereler.

import { settings, checkKey, DEFAULT_MODEL } from "./gemini.js";
import * as books from "./books.js";
import { drawPage } from "./draw.js";
import { STORY_FIELDS } from "./story.js";

const $ = id => document.getElementById(id);
const PREFETCH = 2;
const QUOTA_WAIT = 35_000;
const QUOTA_RETRIES = 2;

let book = null;          // açık kitap
let current = 1;          // açık sayfa
let page = null;          // açık sayfanın çevirisi
let turkish = true;
let editing = false;
let fitWidth = false;
let zoom = 1;
let job = null;           // {id, title, stop} tüm kitabı çevirme işi

// --- Küçük yardımcılar ---

function ask(title, text, okLabel) {
  $("ask-title").textContent = title;
  $("ask-text").textContent = text;
  $("ask-cancel").hidden = !okLabel;
  $("ask-ok").textContent = okLabel || "Tamam";
  const dialog = $("ask-dialog");
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });
  });
}

const tell = (title, text) => ask(title, text, "");
const describe = err => err?.message || "Beklenmeyen bir hata oldu.";

function busy(text) {
  $("busy").hidden = !text;
  $("busy-text").textContent = text || "";
}

async function withBusy(text, work) {
  busy(text);
  try {
    return await work(busy);
  } finally {
    busy("");
  }
}

let statusTimer;
function status(text, { action, onAction, seconds } = {}) {
  clearTimeout(statusTimer);
  $("status").hidden = !text;
  $("status-text").textContent = text || "";
  $("status-action").hidden = !action;
  $("status-action").textContent = action || "";
  $("status-action").onclick = onAction || null;
  if (seconds) statusTimer = setTimeout(() => status(""), seconds * 1000);
}

// --- Kitaplık ---

let coverUrls = [];

async function showLibrary() {
  book = null;
  $("reader").hidden = true;
  $("library").hidden = false;
  $("key-notice").hidden = !!settings.key;

  const list = await books.listBooks();
  coverUrls.forEach(URL.revokeObjectURL);
  coverUrls = [];

  const items = list.map(b => {
    const url = URL.createObjectURL(new Blob([b.cover], { type: "image/jpeg" }));
    coverUrls.push(url);
    const cover = Object.assign(document.createElement("img"), { className: "cover", src: url, alt: "" });
    const meter = span("meter", "");
    meter.style.setProperty("--done", b.done / b.total);
    const progress = b.done === b.total ? `${b.total} sayfa, tamamı çevrildi`
      : b.done ? `${b.done} / ${b.total} sayfa çevrildi` : `${b.total} sayfa`;
    return shelfItem([cover, meter, span("name", b.title), span("progress", progress)], () => openBook(b.id));
  });

  const add = document.createElement("span");
  add.className = "cover add";
  add.append(Object.assign(document.createElement("strong"), { textContent: "Kitap ekle" }), span("", "PDF, CBZ ya da CBR"));
  items.unshift(shelfItem([add], () => $("file-input").click()));
  $("shelf").replaceChildren(...items);
  await showResume(list);
}

/** Büyük karede en son okunan kitabın kaldığın sayfasını gösterir. */
async function showResume(list) {
  const last = list.reduce((a, b) => (b.opened ?? b.added) > (a?.opened ?? a?.added ?? 0) ? b : a, null);
  $("resume").classList.toggle("empty", !last);
  $("resume-note").textContent = last ? `Kaldığın yer, ${last.lastPage}. sayfa` : "Kitaplığın boş";
  $("resume-title").textContent = last ? last.title : "Bir çizgi roman ekle, Türkçe oku";
  $("resume-go").textContent = last ? "Okumaya devam et" : "Kitap ekle";
  $("resume-go").onclick = () => last ? openBook(last.id) : $("file-input").click();

  const canvas = $("resume-page");
  canvas.hidden = true;
  if (!last) return;
  try {
    const saved = await books.getPage(last.id, last.lastPage);
    await drawPage(canvas, await books.pageImage(last.id, last.lastPage), saved?.bubbles);
    canvas.hidden = false;
  } catch (err) {
    console.error(err); // görsel çizilemezse kare desenli zeminle kalır
  }
}

function span(className, text) {
  return Object.assign(document.createElement("span"), { className, textContent: text });
}

function shelfItem(children, onClick) {
  const button = document.createElement("button");
  button.append(...children);
  button.onclick = onClick;
  const li = document.createElement("li");
  li.append(button);
  return li;
}

async function addFile(file) {
  if (!file) return;
  try {
    const added = await withBusy("Dosya okunuyor", report => books.addBook(file, report));
    await openBook(added.id);
  } catch (err) {
    console.error(err);
    await showLibrary();
    tell("Kitap eklenemedi", describe(err));
  }
}

$("file-input").onchange = async e => {
  const file = e.target.files[0];
  await addFile(file);
  e.target.value = "";
};

addEventListener("dragover", e => {
  e.preventDefault();
  if (!book) document.body.classList.add("dropping");
});
addEventListener("dragleave", e => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
addEventListener("drop", e => {
  e.preventDefault();
  document.body.classList.remove("dropping");
  if (!book && $("busy").hidden) addFile(e.dataTransfer.files[0]);
});

// --- Okuyucu ---

async function openBook(id) {
  book = await books.getBook(id);
  if (!book) return showLibrary();
  $("library").hidden = true;
  $("reader").hidden = false;
  $("reader").classList.remove("clean");
  $("book-title").textContent = book.title;
  $("slider").max = book.total;
  setEditing(false);
  zoom = 1;
  await openPage(book.lastPage || 1);
}

async function openPage(n, { force = false } = {}) {
  const id = book.id;
  const here = () => book?.id === id && current === n;
  current = Math.min(book.total, Math.max(1, n));
  n = current;
  page = null;
  $("slider").value = n;
  $("counter").textContent = `${n} / ${book.total}`;
  updateButtons();
  status("");

  try {
    const image = await books.pageImage(id, n);
    if (!here()) return;
    const saved = force ? null : await books.getPage(id, n);
    if (!here()) return;
    page = saved || null;
    await paint(image);
    $("stage").scrollTo(0, 0);
    books.updateBook(id, b => { b.lastPage = n; b.opened = Date.now(); });

    if (!saved) {
      if (!settings.key) {
        status("Bu sayfa henüz çevrilmedi.", { action: "Gemini anahtarını gir", onAction: openSettings });
        return;
      }
      status(book.story ? "Sayfa çevriliyor" : "Önce hikâye okunuyor, bu ilk sayfada biraz sürebilir");
      page = await books.translate(id, n, { force });
      if (!here()) return;
      book = await books.getBook(id);
      await paint(image);
      status(page.withStory ? "" : "Hikâye kartı hazırlanamadı, bu sayfa kartsız çevrildi.", { seconds: 6 });
    }
    prefetch(id, n);
  } catch (err) {
    console.error(err);
    if (!here()) return;
    page = await books.getPage(id, n) || null;
    if (page && here()) await paint(await books.pageImage(id, n));
    if (err.kind === "key" || err.kind === "model") status(describe(err), { action: "Ayarları aç", onAction: openSettings });
    else status(describe(err), { action: "Tekrar dene", onAction: () => openPage(n, { force }) });
  }
}

/** Okurken sonraki sayfaları hazırlar. Hata olursa sayfa açılınca yeniden denenir. */
async function prefetch(id, n) {
  if (!settings.key || !navigator.onLine) return;
  for (let p = n + 1; p <= n + PREFETCH; p++) {
    if (book?.id !== id || current !== n || p > book.total) return;
    try {
      await books.translate(id, p);
    } catch {
      return;
    }
  }
}

let painting = 0;
async function paint(image) {
  const turn = ++painting;
  const canvas = document.createElement("canvas");
  await drawPage(canvas, image, turkish ? page?.bubbles : null);
  if (turn !== painting) return;
  canvas.id = "canvas";
  $("canvas").replaceWith(canvas);
  layout();
  showBoxes();
}

const repaint = async () => { if (book) await paint(await books.pageImage(book.id, current)); };

function layout() {
  const canvas = $("canvas"), stage = $("stage");
  if (!book || !canvas.width) return;
  const byWidth = stage.clientWidth / canvas.width;
  const byHeight = stage.clientHeight / canvas.height;
  const base = fitWidth ? Math.min(byWidth, 1100 / canvas.width) : Math.min(byWidth, byHeight);
  $("page").style.width = `${canvas.width * base * zoom}px`;
  $("page").style.height = `${canvas.height * base * zoom}px`;
}
new ResizeObserver(layout).observe($("stage"));

function setZoom(value) {
  zoom = Math.min(4, Math.max(1, value));
  layout();
  updateButtons();
}

function updateButtons() {
  if (!book) return;
  $("prev").disabled = current <= 1;
  $("next").disabled = current >= book.total;
  $("zoom-out").disabled = zoom <= 1;
  $("toggle").setAttribute("aria-pressed", String(turkish));
  $("edit").setAttribute("aria-pressed", String(editing));
  $("fit").textContent = fitWidth ? "Sayfayı sığdır" : "Genişliğe sığdır";
  const mine = job?.id === book.id;
  document.querySelector('[data-do="all"]').textContent = mine ? "Çeviriyi durdur" : "Tüm kitabı çevir";
}

const turn = step => {
  const next = current + step;
  if (next >= 1 && next <= book.total) openPage(next);
};
const isRtl = () => !!book?.story?.rtl;

$("prev").onclick = () => turn(-1);
$("next").onclick = () => turn(1);
$("slider").oninput = e => { $("counter").textContent = `${e.target.value} / ${book.total}`; };
$("slider").onchange = e => openPage(Number(e.target.value));
$("zoom-in").onclick = () => setZoom(zoom + 0.25);
$("zoom-out").onclick = () => setZoom(zoom - 0.25);
$("fit").onclick = () => { fitWidth = !fitWidth; zoom = 1; layout(); updateButtons(); $("stage").scrollTo(0, 0); };
$("back").onclick = showLibrary;

// Sayfa sayacına dokununca numara yazarak gidilir.
$("counter").onclick = askPage;

async function askPage() {
  const input = Object.assign(document.createElement("input"), { inputMode: "numeric", autocomplete: "off", value: "" });
  input.setAttribute("aria-label", "Sayfa numarası");
  input.onkeydown = e => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    $("ask-ok").click();
  };
  const answer = ask("Sayfaya git", `1 ile ${book.total} arasında bir numara yaz.`, "Git");
  $("ask-text").after(input);
  input.focus();
  const ok = await answer;
  input.remove();
  const n = parseInt(input.value, 10);
  if (ok && n) openPage(n); // sınır dışındaki numara en yakın sayfaya gider
}
$("toggle").onclick = toggleLanguage;
$("edit").onclick = () => setEditing(!editing);

async function toggleLanguage() {
  turkish = !turkish;
  if (!turkish) setEditing(false);
  updateButtons();
  await repaint();
}

// Kenara dokununca sayfa çevrilir, ortaya dokununca çubuklar gizlenir ya da açılır.
$("stage").onclick = e => {
  if (editing || swiped || e.target.closest("button")) return;
  const x = (e.clientX - $("stage").getBoundingClientRect().left) / $("stage").clientWidth;
  if (x < 0.25) turn(isRtl() ? 1 : -1);
  else if (x > 0.75) turn(isRtl() ? -1 : 1);
  else $("reader").classList.toggle("clean");
};

let touch = null, swiped = false;
$("stage").addEventListener("touchstart", e => {
  swiped = false;
  const zoomed = zoom > 1 || (window.visualViewport?.scale ?? 1) > 1.05;
  touch = e.touches.length === 1 && !zoomed ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
$("stage").addEventListener("touchend", e => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
  touch = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
  swiped = true;
  setTimeout(() => { swiped = false; }, 400);
  turn((dx < 0) !== isRtl() ? 1 : -1);
}, { passive: true });

addEventListener("keydown", e => {
  if (!book || document.querySelector("dialog[open]") || !$("busy").hidden) return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.target === $("slider")) return;
  const forward = isRtl() ? "ArrowLeft" : "ArrowRight", back = isRtl() ? "ArrowRight" : "ArrowLeft";
  if (e.key === forward || e.key === "PageDown") turn(1);
  else if (e.key === back || e.key === "PageUp") turn(-1);
  else if (e.key.toLowerCase() === "o") toggleLanguage();
  else if (e.key.toLowerCase() === "g") askPage();
  else if (e.key.toLowerCase() === "f") $("reader").classList.toggle("clean");
  else if (e.key === "+") setZoom(zoom + 0.25);
  else if (e.key === "-") setZoom(zoom - 0.25);
  else if (e.key === "Escape") $("reader").classList.remove("clean");
  else return;
  e.preventDefault();
});

// --- Baloncuk düzeltme ---

function setEditing(on) {
  editing = on;
  if (on && !turkish) toggleLanguage();
  if (on) status("Düzeltmek istediğin baloncuğa dokun.", { seconds: 4 });
  updateButtons();
  showBoxes();
}

function showBoxes() {
  const bubbles = editing && turkish && page ? page.bubbles : [];
  $("boxes").replaceChildren(...bubbles.map(b => {
    const [ymin, xmin, ymax, xmax] = b.box;
    const button = document.createElement("button");
    button.ariaLabel = `Düzelt: ${b.tr}`;
    Object.assign(button.style, {
      top: `${ymin / 10}%`, left: `${xmin / 10}%`,
      width: `${(xmax - xmin) / 10}%`, height: `${(ymax - ymin) / 10}%`,
    });
    button.onclick = () => openBubble(b);
    return button;
  }));
}

let openedBubble = null;
function openBubble(bubble) {
  openedBubble = { id: book.id, n: current, bubble: bubble.id };
  $("bubble-original").textContent = bubble.speaker ? `${bubble.speaker}: ${bubble.en}` : bubble.en;
  $("bubble-text").value = bubble.tr;
  $("bubble-dialog").showModal();
}

$("save-bubble").onclick = async () => {
  const { id, n, bubble } = openedBubble;
  const saved = await books.getPage(id, n);
  const target = saved?.bubbles.find(b => b.id === bubble);
  if (target) {
    target.tr = $("bubble-text").value.trim();
    await books.savePage(id, n, saved);
    page = saved;
  }
  $("bubble-dialog").close();
  await repaint();
};

// --- Hikâye kartı ---

function fillStory(story) {
  STORY_FIELDS.forEach(f => { $(`story-${f}`).value = story?.[f] || ""; });
  $("story-rtl").value = String(!!story?.rtl);
}

$("open-story").onclick = async () => {
  if (!settings.key && !book.story) return openSettings();
  try {
    book = await books.getBook(book.id);
    if (!book.story) {
      await withBusy("Hikâye okunuyor, bir dakika kadar sürebilir", () => books.buildStory(book.id));
      book = await books.getBook(book.id);
    }
    fillStory(book.story);
    $("story-dialog").querySelector("details").open = false;
    $("story-dialog").showModal();
    $("story-dialog").scrollTop = 0;
  } catch (err) {
    tell("Hikâye kartı hazırlanamadı", describe(err));
  }
};

$("save-story").onclick = async () => {
  book = await books.updateBook(book.id, b => {
    b.story ??= { scannedPages: 0 };
    STORY_FIELDS.forEach(f => { b.story[f] = $(`story-${f}`).value; });
    b.story.rtl = $("story-rtl").value === "true";
  });
  $("story-dialog").close();
  status("Kart kaydedildi. Bundan sonra çevrilen sayfalarda kullanılacak.", { seconds: 5 });
};

$("rebuild-story").onclick = async () => {
  if (!await ask("Kart baştan hazırlansın mı?", "Özel isteklerin kalır, karttaki diğer düzeltmelerin silinir.", "Baştan hazırla")) return;
  const notes = $("story-notes").value;
  try {
    await withBusyDialog("rebuild-story", "Hazırlanıyor", () => books.buildStory(book.id));
    book = await books.getBook(book.id);
    fillStory(book.story);
    $("story-notes").value = notes;
  } catch (err) {
    tell("Kart hazırlanamadı", describe(err));
  }
};

/** Açık pencerenin içindeki düğmede bekleme gösterir. */
async function withBusyDialog(buttonId, text, work) {
  const button = $(buttonId), label = button.textContent;
  button.disabled = true;
  button.textContent = text;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

// --- Kitap menüsü ---

function setMenu(open) {
  $("menu").hidden = !open;
  $("menu-button").setAttribute("aria-expanded", String(open));
}
$("menu-button").onclick = () => { updateButtons(); setMenu($("menu").hidden); };
addEventListener("pointerdown", e => { if (!e.target.closest(".menu")) setMenu(false); });
$("menu").onclick = e => {
  const name = e.target.closest("[data-do]")?.dataset.do;
  setMenu(false);
  if (name) menuActions[name]();
};

const menuActions = {
  async all() {
    if (job?.id === book.id) {
      job.stop = true;
      job.wake?.();
      status("Durduruluyor");
      return;
    }
    if (job) return tell("Başka bir kitap çevriliyor", `Önce "${job.title}" bitsin ya da onu durdur.`);
    if (!settings.key) return openSettings();
    const left = book.total - await books.translatedCount(book.id);
    if (!left) return tell("Kitabın tamamı çevrilmiş", "Menüden PDF olarak kaydedebilirsin.");
    if (!await ask("Tüm kitap çevrilsin mi?",
      `${left} sayfa çevrilecek ve yaklaşık ${left + (book.story ? 0 : 1)} Gemini isteği harcanacak.\nBitene kadar bu sayfayı açık tut.`, "Çevir")) return;
    translateBook(book);
  },

  async page() {
    if (!settings.key) return openSettings();
    if (!page || await ask("Bu sayfa yeniden çevrilsin mi?", "Sayfada elle yaptığın düzeltmelerin yerini yeni çeviri alır.", "Yeniden çevir")) {
      openPage(current, { force: true });
    }
  },

  async redo() {
    if (job?.id === book.id) return tell("Kitap şu an çevriliyor", "Önce çeviriyi durdur.");
    if (!settings.key) return openSettings();
    if (!await ask("Tüm kitap yeniden çevrilsin mi?",
      "Bütün çeviriler ve elle yaptığın baloncuk düzeltmeleri silinir. Sayfalar açtıkça güncel hikâye kartıyla yeniden çevrilir.", "Yeniden çevir")) return;
    await books.forgetTranslations(book.id);
    openPage(current);
  },

  async pdf() {
    const left = book.total - await books.translatedCount(book.id);
    if (left && !await ask("Çevrilmemiş sayfalar var", `${left} sayfa PDF'e orijinal haliyle girecek.`, "Yine de kaydet")) return;
    await makeFile("PDF hazırlanamadı", books.makePdf);
  },

  async package() {
    if (!await ask("Başka cihaza taşı",
      "Kitap, çevirileri ve hikâye kartıyla birlikte tek dosya olur. Öteki cihazda bu siteyi açıp dosyayı Kitap ekle ile seç.", "Dosyayı hazırla")) return;
    await makeFile("Dosya hazırlanamadı", books.makePackage);
  },

  async delete() {
    const { id, title } = book;
    if (!await ask("Kitap silinsin mi?", `"${title}" ve çevirileri bu cihazdan kalıcı olarak silinir.`, "Sil")) return;
    if (job?.id === id) { job.stop = true; job.wake?.(); }
    await books.removeBook(id);
    showLibrary();
  },
};

async function makeFile(errorTitle, make) {
  try {
    const file = await withBusy("Hazırlanıyor", report => make(book.id, report));
    const share = matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] });
    if (!await ask("Dosya hazır", `${file.name}\n${(file.size / 1048576).toFixed(1)} MB`, share ? "Kaydet ya da paylaş" : "İndir")) return;
    if (share) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (err) {
        if (err.name === "AbortError") return;
      }
    }
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    console.error(err);
    tell(errorTitle, describe(err));
  }
}

// --- Tüm kitabı çevirme ---

async function translateBook({ id, title, total }) {
  const mine = job = { id, title, stop: false };
  const visible = () => book?.id === id;
  let lock = null;
  const keepAwake = async () => {
    if (document.visibilityState === "visible") lock = await navigator.wakeLock?.request("screen").catch(() => null);
  };
  document.addEventListener("visibilitychange", keepAwake);
  await keepAwake();

  let n = 1;
  try {
    for (; n <= total; n++) {
      for (let attempt = 0; ; attempt++) {
        if (mine.stop) return;
        if (visible()) status(`Kitap çevriliyor: ${n} / ${total}`);
        try {
          const fresh = !await books.getPage(id, n);
          const result = await books.translate(id, n);
          if (visible() && current === n && fresh) {
            page = result;
            await repaint();
          }
          break;
        } catch (err) {
          if (err.kind !== "quota" || attempt === QUOTA_RETRIES) throw err;
          if (visible()) status("Gemini'nin dakikalık sınırı doldu, birazdan sürecek.");
          await new Promise(resolve => { mine.wake = resolve; setTimeout(resolve, QUOTA_WAIT); });
        }
      }
    }
    if (visible()) status("Kitabın tamamı çevrildi.", { action: "PDF olarak kaydet", onAction: () => { status(""); menuActions.pdf(); } });
  } catch (err) {
    if (mine.stop) return;
    console.error(err);
    if (visible()) status(`${n}. sayfada durdu. ${describe(err)}`, { action: "Sürdür", onAction: () => { status(""); menuActions.all(); } });
  } finally {
    if (mine.stop && visible()) status("Çeviri durduruldu. Çevrilen sayfalar kayıtlı.", { seconds: 5 });
    job = null;
    document.removeEventListener("visibilitychange", keepAwake);
    lock?.release().catch(() => {});
    updateButtons();
  }
}

// --- Ayarlar ---

function openSettings() {
  $("key-input").value = settings.key;
  $("model-input").value = settings.model;
  $("key-result").textContent = "";
  $("forget-key").hidden = !settings.key;
  $("settings-dialog").showModal();
}
$("open-settings").onclick = openSettings;
$("notice-settings").onclick = openSettings;

$("save-settings").onclick = async () => {
  settings.key = $("key-input").value.trim();
  settings.model = $("model-input").value.trim() || DEFAULT_MODEL;
  if (!settings.key) {
    $("key-result").textContent = "Önce anahtarını yapıştır.";
    return;
  }
  try {
    await withBusyDialog("save-settings", "Deneniyor", checkKey);
    $("settings-dialog").close();
    $("key-notice").hidden = true;
    if (book && !page) openPage(current);
  } catch (err) {
    $("key-result").textContent = describe(err);
  }
};

$("forget-key").onclick = () => {
  settings.key = "";
  $("settings-dialog").close();
  $("key-notice").hidden = false;
};

// Enter'a basınca pencere kaydetmeden kapanmasın.
$("settings-dialog").addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.tagName === "INPUT") {
    e.preventDefault();
    $("save-settings").click();
  }
});

// --- Başlangıç ---

if ("serviceWorker" in navigator) {
  const updating = !!navigator.serviceWorker.controller; // ilk ziyarette yenilemeye gerek yok
  navigator.serviceWorker.register("sw.js").catch(() => {});
  // Site güncellenince, okuma ya da çeviri bölünmeyecekse yeni sürümü hemen göster.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updating && !book && !job && $("busy").hidden && !document.querySelector("dialog[open]")) location.reload();
  });
}
showLibrary().then(() => {
  if (location.hash === "#rehber") $("rehber").scrollIntoView();
}).catch(err => tell("Kitaplık açılamadı", `${describe(err)}\nGizli sekmedeysen normal sekmede aç.`));
