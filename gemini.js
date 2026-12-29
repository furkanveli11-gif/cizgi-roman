// Gemini bağlantısı: istek gönderir, yanıtı ayrıştırır, hataları anlaşılır yapar.

const BASE = "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";

const SYSTEM_PROMPT = `Sen profesyonel bir çizgi roman çevirmenisin. Görevin verilen çizgi roman sayfasındaki konuşma baloncuklarını ve anlatıcı kutularını tespit edip hikâyeye uygun, doğal ve akıcı Türkçeye çevirmektir.

Çeviri kuralları:
1. Önce sayfayı bütün olarak oku: sahnede ne oluyor, kim konuşuyor, kime ve hangi duyguyla konuşuyor? Yüz ifadelerinden, beden dilinden ve baloncuk kuyruklarından yararlan. Sonra çevir.
2. Birebir kelime çevirisi yapma. Deyimleri, argoyu, esprileri ve ünlemleri, o durumda gerçek bir insanın Türkçede söyleyeceği karşılıklarla ver.
3. Her karakterin sesini koru. Hikâye kartındaki konuşma tarzına uy; kaba bir karakter kibarlaşmasın, resmi bir karakter laubali konuşmasın.
4. Hikâye kartındaki sen/siz ilişkilerine uy. Kartta yoksa ilişkiye ve sahneye bakarak karar ver, önceki sayfalarla tutarlı ol.
5. Hikâye kartındaki terim karşılıklarını aynen kullan. Kişi adlarını çevirme; yerleşik bir Türkçe karşılığı yoksa özel adları olduğu gibi bırak.
6. Önceki sayfalardaki konuşmalar yalnızca bağlam içindir, onları yeniden çevirme. Orada başlayan bir konuşma, gönderme ya da espri bu sayfada sürüyorsa devamını ona göre çevir.
7. Bir cümle birden fazla baloncuğa bölünmüşse önce bütün cümleyi kur, sonra Türkçe söz dizimine göre baloncuklara dağıt.
8. Olay örgüsünü değiştirme, bilgi ekleme veya çıkarma. Hikâye kartındaki ama bu sayfada henüz ortaya çıkmamış bir bilgiyi (gizli kimlik, ihanet, ölüm gibi) çeviride belli etme.
9. Çeviriler baloncuğa sığacak kadar öz ve vurucu olsun; mümkünse orijinalinden uzun olmasın.
10. Temiz ve doğru Türkçe karakterlerle (ç, ğ, ı, İ, ö, ş, ü) yaz.

Tespit kuralları:
11. Sadece okunabilir konuşma baloncuklarını, düşünce baloncuklarını ve anlatıcı kutularını al. Arka plandaki büyük çizimsel ses efektlerini (BOOM, CRASH gibi) atla.
12. Baloncukları okuma sırasına göre ({reading_order}) 1'den başlayarak numaralandır.
13. box_2d değerini [ymin, xmin, ymax, xmax] formatında (0 ile 1000 arası tam sayı), yalnızca metnin kapladığı alanı tam saracak ama baloncuk çizgisinin dışına taşmayacak şekilde ver.

Diğer alanlar:
- speaker: konuşan karakterin adı. Anlatıcı kutusuysa "Anlatıcı", anlaşılmıyorsa "Bilinmiyor".
- en: baloncuktaki orijinal metin.
- page_summary: bu sayfada olanların en fazla iki cümlelik Türkçe özeti.
- new_characters, new_address_rules, new_terms: yalnızca hikâye kartında olmayan ve ilerideki sayfalarda da gerekecek bilgiler. Yoksa boş liste ver.
`;

const STORY_PROMPT = `Sen bir çizgi roman çeviri editörüsün. Sana bir çizgi romanın sayfaları sırayla veriliyor. Baloncukları çevirecek çevirmenin tutarlı kalması için bir hikâye kartı hazırla. Şimdi çeviri yapma.

Kitabın dosya adı: {title}
Bu seriyi tanıyorsan bilgini kullanabilirsin, ama sayfalarda gördüğünle çelişen ya da emin olmadığın hiçbir şeyi yazma.

Alanlar (hepsi Türkçe):
- style: tür, dönem, genel ton ve çevirinin nasıl bir dille yazılması gerektiği (2-3 cümle).
- summary: hikâyenin özeti (en fazla 8 cümle).
- characters: konuşan karakterler. name karakterin sayfalarda geçen adı; voice onu tanıtan birkaç kelime ve konuşma tarzı (örneğin "alaycı dedektif, kısa ve argolu konuşur").
- address_rules: sık konuşan karakterler birbirine "sen" mi "siz" mi demeli? Yaş, rütbe, yakınlık ve düşmanlığa bakarak Türkçede doğal olanı seç. form yalnızca "sen" ya da "siz" olsun. Hitap iki yönde farklıysa iki ayrı satır yaz.
- terms: tekrar eden yer, örgüt, güç, lakap, eşya adları ve tekrar eden kalıp sözler ile önerdiğin Türkçe karşılıkları. Türkçede olduğu gibi kalması gerekenleri aynen yaz.
- right_to_left: sayfa düzeni sağdan sola okunuyorsa (manga) true, değilse false.
`;

// --- Yanıt şemaları ---

const str = { type: "STRING" };
const int = { type: "INTEGER" };
const list = items => ({ type: "ARRAY", items });
const obj = properties => {
  const names = Object.keys(properties);
  return { type: "OBJECT", properties, required: names, propertyOrdering: names };
};

const character = obj({ name: str, voice: str });
const addressRule = obj({ speaker: str, listener: str, form: str });
const term = obj({ original: str, turkish: str });

const PAGE_SCHEMA = obj({
  page_summary: str,
  bubbles: list(obj({ id: int, speaker: str, en: str, tr: str, box_2d: list(int) })),
  new_characters: list(character),
  new_address_rules: list(addressRule),
  new_terms: list(term),
});

const STORY_SCHEMA = obj({
  style: str,
  summary: str,
  characters: list(character),
  address_rules: list(addressRule),
  terms: list(term),
  right_to_left: { type: "BOOLEAN" },
});

// --- Ayarlar (yalnızca bu tarayıcıda durur) ---

export const settings = {
  get key() { return localStorage.getItem("gemini-key") || ""; },
  set key(v) { v ? localStorage.setItem("gemini-key", v) : localStorage.removeItem("gemini-key"); },
  get model() { return localStorage.getItem("gemini-model") || DEFAULT_MODEL; },
  set model(v) { localStorage.setItem("gemini-model", v || DEFAULT_MODEL); },
};

export class GeminiError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // key | quota | busy | network | model | blocked | other
  }
}

function errorFrom(status, body) {
  const detail = body?.error?.message || "";
  const code = body?.error?.status || "";
  if (/api key/i.test(detail) || status === 401 || status === 403) {
    return new GeminiError("key", "Gemini anahtarı kabul edilmedi. Ayarlar'dan anahtarını kontrol et.");
  }
  if (status === 429 || code === "RESOURCE_EXHAUSTED") {
    return new GeminiError("quota", "Gemini kullanım sınırına ulaşıldı. Biraz bekleyip tekrar dene. Günlük sınır dolduysa ertesi gün açılır.");
  }
  if (status === 503 || status === 500 || code === "UNAVAILABLE") {
    return new GeminiError("busy", "Gemini şu an çok yoğun. Birkaç dakika sonra tekrar dene.");
  }
  if (status === 404) {
    return new GeminiError("model", `"${settings.model}" adlı model bulunamadı. Ayarlar'dan modeli değiştir.`);
  }
  return new GeminiError("other", `Gemini hatası (${status}): ${detail.slice(0, 200) || "ayrıntı yok"}`);
}

async function request(path, options = {}, seconds = 180) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), seconds * 1000);
  try {
    const res = await fetch(BASE + path, {
      ...options,
      signal: abort.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": settings.key },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw errorFrom(res.status, body);
    return body;
  } catch (err) {
    if (err instanceof GeminiError) throw err;
    throw new GeminiError("network", abort.signal.aborted
      ? "Gemini zamanında yanıt vermedi. Tekrar dene."
      : "Gemini'ye ulaşılamadı. İnternet bağlantını kontrol et.");
  } finally {
    clearTimeout(timer);
  }
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function generate(system, parts, schema, thinking) {
  const model = settings.model;
  const generationConfig = { responseMimeType: "application/json", responseSchema: schema };
  if (thinking && model.startsWith("gemini-3")) {
    generationConfig.thinkingConfig = { thinkingLevel: thinking };
  }
  const payload = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts }],
    generationConfig,
  });

  for (let attempt = 1; ; attempt++) {
    try {
      const body = await request(`/models/${encodeURIComponent(model)}:generateContent`, { method: "POST", body: payload });
      return parse(body);
    } catch (err) {
      if (err.kind !== "busy" || attempt === 3) throw err;
      await wait(2000 * attempt);
    }
  }
}

function parse(body) {
  const candidate = body?.candidates?.[0];
  const text = (candidate?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
  if (!text) {
    const reason = body?.promptFeedback?.blockReason || candidate?.finishReason || "";
    throw new GeminiError("blocked", `Gemini bu sayfa için yanıt vermedi${reason ? ` (${reason})` : ""}. Yeniden dene.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new GeminiError("other", "Gemini'den eksik ya da bozuk yanıt geldi. Yeniden dene.");
  }
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(out);
}

const imagePart = buffer => ({ inlineData: { mimeType: "image/jpeg", data: toBase64(buffer) } });

/** Anahtarın çalıştığını, istek hakkı harcamadan dener. */
export function checkKey() {
  return request(`/models/${encodeURIComponent(settings.model)}`, {}, 20);
}

/** pages: [{n, jpeg}] */
export function analyzeStory(title, pages) {
  const parts = pages.flatMap(p => [{ text: `Sayfa ${p.n}:` }, imagePart(p.jpeg)]);
  parts.push({ text: "Yukarıdaki sayfalar için hikâye kartını hazırla." });
  return generate(STORY_PROMPT.replace("{title}", () => title), parts, STORY_SCHEMA, "medium");
}

export async function translatePage(jpeg, context, rightToLeft) {
  const order = rightToLeft ? "yukarıdan aşağıya, sağdan sola" : "yukarıdan aşağıya, soldan sağa";
  const parts = context ? [{ text: context }] : [];
  parts.push({ text: "ÇEVRİLECEK SAYFA:" }, imagePart(jpeg));
  const page = await generate(SYSTEM_PROMPT.replace("{reading_order}", order), parts, PAGE_SCHEMA);

  // Konumu bozuk baloncukları ele, numaraları benzersiz yap.
  page.bubbles = (page.bubbles || [])
    .filter(b => Array.isArray(b.box_2d) && b.box_2d.length === 4 && typeof b.tr === "string")
    .map((b, i) => ({ id: i + 1, speaker: b.speaker || "", en: b.en || "", tr: b.tr, box: b.box_2d }));
  return page;
}
