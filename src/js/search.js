// Busca no texto do documento, ignorando maiúsculas e acentos.

const measureCtx = document.createElement('canvas').getContext('2d');
measureCtx.font = '20px Helvetica, Arial, sans-serif';

const fold = (ch) => (/\s/.test(ch) ? ' ' : ch.normalize('NFD').charAt(0).toLowerCase().charAt(0));
export const foldText = (text) => Array.from(text, fold).join('');

const cache = new WeakMap(); // documento PDF.js -> páginas indexadas

async function indexPage(pdf, number) {
  let pages = cache.get(pdf);
  if (!pages) cache.set(pdf, (pages = new Map()));
  if (pages.has(number)) return pages.get(number);

  const page = await pdf.getPage(number);
  const content = await page.getTextContent();
  let text = '';
  let raw = '';
  const map = []; // posição no texto -> [item, posição dentro do item]
  const push = (ch, item, offset) => {
    const folded = fold(ch);
    if (folded === ' ' && text.endsWith(' ')) return;
    text += folded;
    raw += folded === ' ' ? ' ' : ch;
    map.push(item ? [item, offset] : null);
  };
  for (const item of content.items) {
    if (item.str === undefined) continue;
    for (let i = 0; i < item.str.length; i += 1) push(item.str[i], item, i);
    if (item.hasEOL) push(' ', null, 0);
  }
  const entry = { text, raw, map };
  pages.set(number, entry);
  return entry;
}

/** Retângulo (quad) do trecho [from, to) de um item de texto. */
function itemQuad(item, from, to) {
  const [a, b, c, d, e, f] = item.transform;
  const along = Math.hypot(a, b) || 1;
  const up = Math.hypot(c, d) || 1;
  const dir = [a / along, b / along];
  const nor = [c / up, d / up];
  const total = measureCtx.measureText(item.str).width || 1;
  const start = (measureCtx.measureText(item.str.slice(0, from)).width / total) * item.width;
  const end = (measureCtx.measureText(item.str.slice(0, to)).width / total) * item.width;
  const size = item.height || up;
  const at = (t, h) => [e + dir[0] * t + nor[0] * h, f + dir[1] * t + nor[1] * h];
  return [...at(start, size * 0.88), ...at(end, size * 0.88), ...at(start, -size * 0.22), ...at(end, -size * 0.22)];
}

function quadsFor(map, from, to) {
  const runs = [];
  for (let i = from; i < to; i += 1) {
    if (!map[i]) continue;
    const [item, offset] = map[i];
    const last = runs[runs.length - 1];
    if (last?.item === item) last.to = offset + 1;
    else runs.push({ item, from: offset, to: offset + 1 });
  }
  return runs.map((r) => itemQuad(r.item, r.from, r.to));
}

/** Procura em todas as páginas. Devolve [{ page, quads, before, match, after }]. */
export async function searchDocument(pdf, query, { signal, limit = 2000 } = {}) {
  const needle = foldText(query.trim()).replace(/ +/g, ' ');
  const results = [];
  if (!needle) return results;
  for (let n = 1; n <= pdf.numPages && results.length < limit; n += 1) {
    if (signal?.aborted) break;
    const { text, raw, map } = await indexPage(pdf, n);
    for (let at = text.indexOf(needle); at !== -1 && results.length < limit; at = text.indexOf(needle, at + needle.length)) {
      const end = at + needle.length;
      results.push({
        page: n - 1,
        quads: quadsFor(map, at, end),
        before: raw.slice(Math.max(0, at - 32), at),
        match: raw.slice(at, end),
        after: raw.slice(end, end + 40),
      });
    }
  }
  return results;
}

/** Texto que está debaixo dos quads (para grifos feitos em outros programas). */
export async function textUnder(pdf, pageNumber, quads) {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const boxes = quads.map((q) => {
    const xs = [q[0], q[2], q[4], q[6]];
    const ys = [q[1], q[3], q[5], q[7]];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });
  const parts = [];
  for (const item of content.items) {
    if (!item.str?.trim()) continue;
    const [, , , , x, y] = item.transform;
    const middle = y + (item.height || 8) * 0.35;
    for (const [x1, y1, x2, y2] of boxes) {
      if (middle < y1 || middle > y2 || x + item.width < x1 || x > x2) continue;
      const total = measureCtx.measureText(item.str).width || 1;
      const position = (i) => x + (measureCtx.measureText(item.str.slice(0, i)).width / total) * item.width;
      let piece = '';
      for (let i = 0; i < item.str.length; i += 1) {
        const center = (position(i) + position(i + 1)) / 2;
        if (center >= x1 && center <= x2) piece += item.str[i];
      }
      if (piece.trim()) parts.push(piece.trim());
      break;
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ');
}
