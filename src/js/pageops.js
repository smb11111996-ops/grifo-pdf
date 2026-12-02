// Operações de página sobre o documento aberto (todas podem ser desfeitas).
import { io } from './lib.js';
import { platform } from './platform.js';
import { store } from './store.js';
import { toast } from './ui.js';

const withoutExtension = (name) => name.replace(/\.pdf$/i, '');

function remap(state, newIndexOf) {
  const move = (list) =>
    list
      .map((item) => ({ ...item, page: newIndexOf(item.page) }))
      .filter((item) => item.page !== undefined && item.page !== null);
  state.annots = move(state.annots);
  state.bookmarks = move(state.bookmarks);
}

export async function rotatePages(indices, delta) {
  const base = await io.rotatePages(store.state.base, indices, delta);
  store.apply((s) => {
    s.base = base;
  });
}

/** `order`: índices antigos na nova ordem; ausentes são excluídos. */
export async function reorderPages(order) {
  const base = await io.reorderPages(store.state.base, order);
  const map = new Map(order.map((old, now) => [old, now]));
  store.apply((s) => {
    s.base = base;
    remap(s, (page) => map.get(page));
  });
}

export async function deletePages(indices, count) {
  const gone = new Set(indices);
  const order = Array.from({ length: count }, (_, i) => i).filter((i) => !gone.has(i));
  if (!order.length) {
    toast('O documento precisa ter ao menos uma página.', { error: true });
    return false;
  }
  await reorderPages(order);
  return true;
}

export async function insertBlankPage(at, size) {
  const base = await io.insertBlank(store.state.base, at, size);
  store.apply((s) => {
    s.base = base;
    remap(s, (page) => (page >= at ? page + 1 : page));
  });
}

export async function insertFiles(at) {
  const files = await platform.openDialog({ multi: true });
  let position = at;
  for (const file of files) {
    const result = await io.insertFrom(store.state.base, position, file.data);
    const start = position;
    store.apply((s) => {
      s.base = result.bytes;
      remap(s, (page) => (page >= start ? page + result.count : page));
      s.annots.push(...result.annots);
      s.lifted = [...s.lifted, ...result.lifted];
    });
    position += result.count;
  }
  if (files.length) toast(`${position - at} página(s) inserida(s)`);
}

/** Bytes do documento como seria salvo agora. */
export async function currentBytes(rasterizeText) {
  return io.exportBytes(store.state.base, store.state, { rasterizeText });
}

export async function extractToFile(indices, rasterizeText) {
  const path = await platform.saveDialog({
    defaultPath: `${withoutExtension(store.doc.name)} - páginas.pdf`,
    name: 'PDF',
    extensions: ['pdf'],
  });
  if (!path) return;
  const bytes = await io.extractPages(await currentBytes(rasterizeText), indices);
  await platform.writeFile(path, bytes);
  toast(`${indices.length} página(s) extraída(s)`);
}

export async function splitEvery(size, pageCount, rasterizeText) {
  const folder = await platform.folderDialog();
  if (!folder) return;
  const bytes = await currentBytes(rasterizeText);
  let part = 0;
  for (let start = 0; start < pageCount; start += size) {
    part += 1;
    const indices = Array.from({ length: Math.min(size, pageCount - start) }, (_, i) => start + i);
    const out = await io.extractPages(bytes, indices);
    await platform.writeInFolder(folder, `${withoutExtension(store.doc.name)} - parte ${part}.pdf`, out);
  }
  toast(`${part} arquivo(s) criado(s)`);
}
