// Hikâye kartı ve sayfalar arası bağlam. Kart alanları düz metindir, elle düzeltilebilir.

export const STORY_FIELDS = ["notes", "style", "characters", "address", "terms", "summary"];

const PREVIOUS_DIALOGUE_PAGES = 2;  // konuşmaları aynen hatırlanan önceki sayfa sayısı
const PREVIOUS_SUMMARY_PAGES = 8;   // özeti hatırlanan önceki sayfa sayısı

const characterLine = c => `${c.name.trim()}: ${c.voice.trim()}`;
const addressLine = a => `${a.speaker.trim()} → ${a.listener.trim()}: ${a.form.trim()}`;
const termLine = t => `${t.original.trim()} = ${t.turkish.trim()}`;

export function storyFromAnalysis(a, scannedPages, notes = "") {
  return {
    notes,
    style: (a.style || "").trim(),
    summary: (a.summary || "").trim(),
    characters: (a.characters || []).map(characterLine).join("\n"),
    address: (a.address_rules || []).map(addressLine).join("\n"),
    terms: (a.terms || []).map(termLine).join("\n"),
    rtl: !!a.right_to_left,
    scannedPages,
  };
}

/** Anahtarı (ayraçtan önceki kısım) kartta olmayan satırları sona ekler. */
function appendNew(text, lines, separator) {
  const key = line => line.split(separator)[0].trim().toLowerCase();
  const known = new Set(text.split("\n").filter(l => l.trim()).map(key));
  const result = text.trim() ? [text.trimEnd()] : [];
  for (const line of lines) {
    if (key(line) && !known.has(key(line))) {
      known.add(key(line));
      result.push(line);
    }
  }
  return result.join("\n");
}

/** Uzun kitaplarda, baştan okunmamış sayfalarda çıkan yeni bilgileri karta ekler. */
export function mergeFindings(story, n, page) {
  if (!story || n <= story.scannedPages) return false;
  const before = JSON.stringify(story);
  story.characters = appendNew(story.characters, (page.new_characters || []).map(characterLine), ":");
  story.address = appendNew(story.address, (page.new_address_rules || []).map(addressLine), ":");
  story.terms = appendNew(story.terms, (page.new_terms || []).map(termLine), "=");
  return JSON.stringify(story) !== before;
}

/** Çevrilecek sayfayla birlikte Gemini'ye gidecek bağlam. getPage(n) sayfa kaydını döndürür. */
export async function buildContext(story, n, getPage) {
  const parts = [];

  if (story) {
    const titles = {
      style: "Tür ve ton",
      summary: "Hikâyenin özeti",
      characters: "Karakterler ve konuşma tarzları",
      address: "Kim kime nasıl hitap eder",
      terms: "Terimler (orijinal = Türkçe)",
      notes: "Okurun özel istekleri (öncelikli)",
    };
    const sections = Object.keys(titles).filter(k => story[k]?.trim()).map(k => `${titles[k]}:\n${story[k]}`);
    if (sections.length) parts.push("HİKÂYE KARTI\n\n" + sections.join("\n\n"));
  }

  const summaries = [], dialogue = [];
  for (let p = Math.max(1, n - PREVIOUS_SUMMARY_PAGES); p < n; p++) {
    const page = await getPage(p);
    if (!page) continue;
    if (page.summary) summaries.push(`Sayfa ${p}: ${page.summary}`);
    if (p >= n - PREVIOUS_DIALOGUE_PAGES && page.bubbles.length) {
      dialogue.push(`Sayfa ${p}:`, ...page.bubbles.map(b => `- ${b.speaker || "Bilinmiyor"}: ${b.en} → ${b.tr}`));
    }
  }
  if (summaries.length) parts.push("ÖNCEKİ SAYFALARDA OLANLAR\n" + summaries.join("\n"));
  if (dialogue.length) parts.push("ÖNCEKİ KONUŞMALAR VE ÇEVİRİLERİ\n" + dialogue.join("\n"));
  return parts.join("\n\n");
}
