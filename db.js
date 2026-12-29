// Kitaplar bu tarayıcının kendi deposunda (IndexedDB) durur, hiçbir sunucuya gitmez.

let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("cizgi-roman", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("books", { keyPath: "id" });
      db.createObjectStore("files");   // kitap id -> PDF
      db.createObjectStore("images");  // "id/0001" -> sayfa JPEG'i
      db.createObjectStore("pages");   // "id/0001" -> çeviri
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = undefined; reject(req.error); };
  });
  return opening;
}

async function run(stores, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const req = work(tx);
    tx.oncomplete = () => resolve(req?.result);
    tx.onabort = tx.onerror = () => {
      const full = tx.error?.name === "QuotaExceededError";
      reject(full ? new Error("Cihazda yer kalmadı. Okuduğun kitapları silip tekrar dene.") : tx.error);
    };
  });
}

export const pageKey = (id, n) => `${id}/${String(n).padStart(4, "0")}`;
const range = id => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);

export const get = (store, key) => run(store, "readonly", tx => tx.objectStore(store).get(key));
export const put = (store, value, key) =>
  run(store, "readwrite", tx => key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key));
export const allBooks = () => run("books", "readonly", tx => tx.objectStore("books").getAll());
export const translatedKeys = id => run("pages", "readonly", tx => tx.objectStore("pages").getAllKeys(range(id)));
export const clearPages = id => run("pages", "readwrite", tx => { tx.objectStore("pages").delete(range(id)); });

export const deleteBook = id => run(["books", "files", "images", "pages"], "readwrite", tx => {
  tx.objectStore("books").delete(id);
  tx.objectStore("files").delete(id);
  tx.objectStore("images").delete(range(id));
  tx.objectStore("pages").delete(range(id));
});
