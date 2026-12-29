// Okuma rehberi: serileri ana sayfaya yazar, okunanları yalnızca bu tarayıcıda hatırlar.
// Liste değişirse numaralar kaymasın diye yeni seriyi sona ekle.

const ERAS = [
  { name: "Eski Düzenin Çöküşü ve Kırılma", years: "2004–2007", color: "red", series: [
    "Avengers Disassembled",
    "Astonishing X-Men (Joss Whedon) & New Avengers (Bendis) – Başlangıç",
    "House of M",
    "Captain America: Winter Soldier (Ed Brubaker)",
    "Annihilation & Annihilation: Conquest",
    "Planet Hulk",
    "Civil War",
  ] },
  { name: "İntikam, İhanet ve Karanlık Dönem", years: "2007–2011", color: "night", series: [
    "Captain America: The Death of Captain America (Brubaker)",
    "World War Hulk",
    "X-Men: Messiah Complex",
    "Thor (J. Michael Straczynski)",
    "Secret Invasion",
    "Dark Reign & Invincible Iron Man (Matt Fraction)",
    "Siege",
  ] },
  { name: "Kozmik Yükseliş ve Çoklu Evrenin Sonu", years: "2009–2015", color: "cosmic", series: [
    "Fantastic Four & FF (Jonathan Hickman)",
    "Uncanny X-Force (Rick Remender)",
    "Avengers vs. X-Men",
    "Avengers & New Avengers (Jonathan Hickman) + Infinity",
    "Secret Wars (2015)",
  ] },
  { name: "Modern Zirveler ve Yeni Çağ", years: "2018–Günümüz", color: "green", series: [
    "Immortal Hulk (Al Ewing)",
    "Venom (Donny Cates) & King in Black",
    "House of X / Powers of X & Krakoa Çağı",
    "Daredevil (Chip Zdarsky) & Devil's Reign",
    "A.X.E.: Judgment Day",
  ] },
];

const KEY = "rehber-okunan";
const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

/** Yazar adı ve yıl gibi parantez içlerini daha sönük yazar. */
const styled = title => title.split(/(\([^)]*\))/).filter(Boolean)
  .map(part => part.startsWith("(") ? make("span", { className: "by" }, part) : part);

const items = []; // {n, title, era, box, row}
const read = new Set(JSON.parse(localStorage.getItem(KEY) || "[]"));

$("eras").append(...ERAS.map((era, i) => {
  const first = items.length + 1;
  const rows = era.series.map(title => {
    const n = items.length + 1;
    const box = make("input", { type: "checkbox", value: String(n), checked: read.has(String(n)), onchange: save });
    const row = make("li", {}, make("label", {},
      make("span", { className: "no" }, String(n)),
      make("span", { className: "series" }, ...styled(title)),
      box));
    items.push({ n, title, era, box, row });
    return row;
  });
  return make("section", { className: `era ${era.color}` },
    make("header", {}, make("p", {}, `${i + 1}. Bölüm, ${era.years}`), make("h3", {}, era.name)),
    make("ol", { start: first }, ...rows));
}));

const pips = items.map(({ era }) => make("i", { className: era.color }));
$("next-pips").append(...pips);

function save() {
  localStorage.setItem(KEY, JSON.stringify(items.filter(i => i.box.checked).map(i => i.box.value)));
  show();
}

function show() {
  const done = items.filter(i => i.box.checked).length;
  const next = items.find(i => !i.box.checked);
  items.forEach((item, i) => {
    item.row.classList.toggle("next", item === next);
    pips[i].classList.toggle("on", item.box.checked);
  });
  $("up-next").className = `panel ${next?.era.color ?? "green"}`;
  $("next-note").textContent = next ? "Rehberde sırada" : "Okuma rehberi";
  $("next-count").textContent = `${done} / ${items.length} okundu`;
  $("next-title").replaceChildren(...(next ? styled(next.title) : ["Rehberin tamamını okudun"]));
  $("next-done").hidden = !next;
}

$("next-done").onclick = () => {
  const next = items.find(i => !i.box.checked);
  next.box.checked = true;
  save();
};
show();
