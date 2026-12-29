// CBR dosyalarını arka planda açar. Bu iş sayfadan ayrı yürür ve API anahtarına erişemez.
import { createExtractorFromData } from "./unrar.mjs";

const IMAGE = /\.(jpe?g|png|webp|gif|avif)$/i;

self.onmessage = async ({ data }) => {
  try {
    const wasmBinary = await fetch(new URL("./unrar.wasm", import.meta.url)).then(r => r.arrayBuffer());
    const extractor = await createExtractorFromData({ data, wasmBinary });
    const { files } = extractor.extract({ files: h => !h.flags.directory && IMAGE.test(h.name) });
    const entries = [...files].map(f => ({ name: f.fileHeader.name.replaceAll("\\", "/"), bytes: f.extraction }));
    self.postMessage({ entries });
  } catch {
    self.postMessage({ error: "CBR dosyası açılamadı. Dosya bozuk ya da şifreli olabilir." });
  }
};
