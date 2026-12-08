// Biblioteca do iPad: os PDFs editados ficam guardados dentro do próprio app (IndexedDB).
// Salvar substitui a versão anterior do mesmo PDF. O Safari não permite gravar de volta
// num arquivo do app Arquivos, então "Enviar cópia" é a forma de mandar uma cópia para lá.

const DB_NAME = 'grifo-pdf';
const META = 'indice';
const FILES = 'arquivos';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(META, { keyPath: 'id' });
      request.result.createObjectStore(FILES, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Roda `work(tx, done)` numa transação e espera ela terminar. `done(valor)` define o resultado. */
async function transact(stores, mode, work) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let value;
      work(tx, (v) => {
        value = v;
      });
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Salvamento cancelado'));
    });
  } finally {
    db.close();
  }
}

/**
 * Identificador do PDF: nome, tamanho e um resumo do começo do arquivo.
 * O mesmo PDF abre sempre com o mesmo identificador, então a versão salva é encontrada de novo.
 */
export function libraryId(name, bytes) {
  let hash = 2166136261;
  const end = Math.min(bytes.length, 262144);
  for (let i = 0; i < end; i += 1) hash = Math.imul(hash ^ bytes[i], 16777619);
  return `${name}|${bytes.length}|${(hash >>> 0).toString(16)}`;
}

/** Guarda (ou substitui) a versão deste PDF. */
export function savePdf(id, name, bytes) {
  const meta = { id, name, updated: Date.now(), size: bytes.byteLength };
  const blob = new Blob([bytes], { type: 'application/pdf' });
  return transact([META, FILES], 'readwrite', (tx) => {
    tx.objectStore(META).put(meta);
    tx.objectStore(FILES).put({ id, blob });
  });
}

/** Lista os PDFs salvos, do mais recente para o mais antigo (só os dados de identificação). */
export function listSaved() {
  return transact([META], 'readonly', (tx, done) => {
    const request = tx.objectStore(META).getAll();
    request.onsuccess = () => done([...request.result].sort((a, b) => b.updated - a.updated));
  });
}

/** Bytes de um PDF salvo. */
export async function loadPdf(id) {
  const record = await transact([FILES], 'readonly', (tx, done) => {
    const request = tx.objectStore(FILES).get(id);
    request.onsuccess = () => done(request.result ?? null);
  });
  if (!record) throw new Error('Este PDF não está mais salvo no app.');
  return new Uint8Array(await record.blob.arrayBuffer());
}

/** Apaga a versão salva. Não mexe no arquivo original do app Arquivos. */
export function removePdf(id) {
  return transact([META, FILES], 'readwrite', (tx) => {
    tx.objectStore(META).delete(id);
    tx.objectStore(FILES).delete(id);
  });
}

/** Pede ao navegador para não apagar os PDFs salvos quando faltar espaço (o iOS pode apagar dados de sites). */
export function keepSaved() {
  navigator.storage?.persist?.().catch(() => {});
}
