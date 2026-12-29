// Okuma rehberleri: serileri ana sayfaya yazar, okunanları yalnızca bu tarayıcıda hatırlar.
// İşaretler sıra numarasıyla saklanır. Araya seri eklersen eski işaretler kayar, sona ekle.

const GUIDES = {
  marvel: { name: "Marvel", key: "rehber-okunan", eras: [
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
  ] },
  dc: { name: "DC", key: "rehber-okunan-dc", eras: [
    { name: "Krizler Çağı", years: "2004–2011", color: "cosmic", series: [
      "Identity Crisis (Brad Meltzer)",
      "Green Lantern: Rebirth (Geoff Johns)",
      "Countdown to Infinite Crisis & The OMAC Project (Greg Rucka)",
      "Infinite Crisis (Geoff Johns)",
      "52",
      "Green Lantern: Sinestro Corps War (Geoff Johns)",
      "Final Crisis (Grant Morrison)",
      "Blackest Night (Geoff Johns)",
      "Flashpoint (Geoff Johns)",
    ] },
    { name: "New 52: Yeniden Başlangıç", years: "2011–2016", color: "red", series: [
      "Justice League: Origin (Geoff Johns)",
      "Justice League: Trinity War",
      "Forever Evil (Geoff Johns)",
      "Justice League: Darkseid War (Geoff Johns)",
    ] },
    { name: "Rebirth ve Karanlık Çoklu Evren", years: "2016–2021", color: "night", series: [
      "DC Universe: Rebirth (Geoff Johns)",
      "Dark Nights: Metal (Scott Snyder)",
      "Justice League: No Justice & Justice League (Scott Snyder)",
      "Doomsday Clock (Geoff Johns)",
      "Dark Nights: Death Metal (Scott Snyder)",
    ] },
    { name: "Infinite Frontier'dan All In'e", years: "2021–Günümüz", color: "green", series: [
      "Infinite Frontier & Justice League Incarnate (Joshua Williamson)",
      "Dark Crisis on Infinite Earths (Joshua Williamson)",
      "Absolute Power (Mark Waid)",
      "DC All In Special (Snyder & Williamson) & Justice League Unlimited (Mark Waid)",
      "DC K.O. (Scott Snyder)",
      "DC All In Saga: Darkseid vs. The World (Snyder & Williamson)",
    ] },
  ] },
};

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

/** Yazar adı ve yıl gibi parantez içlerini daha sönük yazar. */
const styled = title => title.split(/(\([^)]*\))/).filter(Boolean)
  .map(part => part.startsWith("(") ? make("span", { className: "by" }, part) : part);

let guide;      // açık rehber
let items = []; // açık rehberin satırları: {title, era, box, row, pip}

function openGuide(id) {
  guide = GUIDES[id] ?? GUIDES.marvel;
  localStorage.setItem("rehber-acik", id);
  document.querySelectorAll("#guide-tabs button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.guide === id)));

  const read = new Set(JSON.parse(localStorage.getItem(guide.key) || "[]"));
  items = [];
  $("eras").replaceChildren(...guide.eras.map((era, i) => {
    const start = items.length + 1;
    const rows = era.series.map(title => {
      const n = String(items.length + 1);
      const box = make("input", { type: "checkbox", value: n, checked: read.has(n), onchange: save });
      const row = make("li", {}, make("label", {},
        make("span", { className: "no" }, n),
        make("span", { className: "series" }, ...styled(title)),
        box));
      items.push({ title, era, box, row, pip: make("i") });
      return row;
    });
    return make("section", { className: `era ${era.color}` },
      make("header", {}, make("p", {}, `${i + 1}. Bölüm, ${era.years}`), make("h3", {}, era.name)),
      make("ol", { start }, ...rows));
  }));
  $("next-pips").replaceChildren(...items.map(i => i.pip));
  show();
}

function save() {
  localStorage.setItem(guide.key, JSON.stringify(items.filter(i => i.box.checked).map(i => i.box.value)));
  show();
}

function show() {
  const done = items.filter(i => i.box.checked).length;
  const next = items.find(i => !i.box.checked);
  for (const item of items) {
    item.row.classList.toggle("next", item === next);
    item.pip.classList.toggle("on", item.box.checked);
  }
  $("up-next").className = `panel ${next?.era.color ?? "green"}`;
  $("next-note").textContent = next ? `${guide.name} rehberinde sırada` : `${guide.name} rehberi`;
  $("next-count").textContent = `${done} / ${items.length} okundu`;
  $("next-title").replaceChildren(...(next ? styled(next.title) : ["Rehberin tamamını okudun"]));
  $("next-done").hidden = !next;
}

$("next-done").onclick = () => {
  items.find(i => !i.box.checked).box.checked = true;
  save();
};
document.querySelectorAll("#guide-tabs button").forEach(b => { b.onclick = () => openGuide(b.dataset.guide); });
openGuide(localStorage.getItem("rehber-acik") || "marvel");
