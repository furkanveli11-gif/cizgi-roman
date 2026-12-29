// Okuma rehberi: okunan seriler yalnızca bu tarayıcıda hatırlanır.

const KEY = "rehber-okunan";
const boxes = [...document.querySelectorAll("#guide input")];
const read = new Set(JSON.parse(localStorage.getItem(KEY) || "[]"));

function showStatus() {
  const next = boxes.find(b => !b.checked);
  const done = boxes.filter(b => b.checked).length;
  const name = next?.closest("label").querySelector(".series").textContent;
  document.getElementById("guide-status").textContent =
    !done ? "Okuduğun seriyi işaretle."
    : next ? `${done} / ${boxes.length} okundu. Sırada: ${name}`
    : "Rehberin tamamını okudun.";
}

for (const box of boxes) {
  box.checked = read.has(box.value);
  box.onchange = () => {
    localStorage.setItem(KEY, JSON.stringify(boxes.filter(b => b.checked).map(b => b.value)));
    showStatus();
  };
}
showStatus();
