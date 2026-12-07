// Resumo de estudo, exportação em imagem/texto e impressão.
import { TEXT_MARKUPS, annotBounds, wrapText } from './geometry.js';
import { PDFLib, canvasToPng, openPdf, rasterizeText } from './lib.js';
import { currentBytes } from './pageops.js';
import { platform } from './platform.js';
import { TYPE_NAMES, prefs } from './prefs.js';
import { textUnder } from './search.js';
import { store } from './store.js';
import { dialog, el, progressDialog, toast } from './ui.js';

const stem = () => store.doc.name.replace(/\.pdf$/i, '');
const IN_SUMMARY = ['highlight', 'underline', 'strikeout', 'squiggly', 'note', 'text'];

/** Itens do resumo, na ordem de leitura. */
async function summaryItems(viewer) {
  const items = [];
  const annots = store.state.annots
    .filter((a) => IN_SUMMARY.includes(a.type) || a.text || a.replies?.length)
    .sort((a, b) => a.page - b.page || annotBounds(b)[3] - annotBounds(a)[3] || annotBounds(a)[0] - annotBounds(b)[0]);
  for (const a of annots) {
    let quoted = a.quoted;
    if (!quoted && a.quads) quoted = await textUnder(viewer.pdf, a.page + 1, a.quads);
    items.push({
      page: a.page,
      kind: (TEXT_MARKUPS.includes(a.type) && prefs.labelFor(a.color)) || TYPE_NAMES[a.type] || a.type,
      quoted: quoted || '',
      comment: a.text || '',
      replies: (a.replies ?? []).map((r) => `${r.author}: ${r.text}`),
    });
  }
  return items;
}

function groups(items, byCategory) {
  const map = new Map();
  for (const item of items) {
    const key = byCategory ? item.kind : `Página ${item.page + 1}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return [...map];
}

function summaryLines(items, byCategory) {
  const lines = [{ text: `Resumo de estudo: ${stem()}`, level: 1 }];
  for (const [title, list] of groups(items, byCategory)) {
    lines.push({ text: title, level: 2 });
    for (const item of list) {
      const where = byCategory ? `p. ${item.page + 1}` : item.kind;
      lines.push({ text: item.quoted ? `[${where}] “${item.quoted}”` : `[${where}]`, level: 3 });
      if (item.comment) lines.push({ text: item.comment, level: 4 });
      for (const reply of item.replies) lines.push({ text: reply, level: 4 });
    }
  }
  return lines;
}

function asMarkdown(lines) {
  return `${lines
    .map(({ text, level }) => {
      const flat = text.replace(/\r?\n/g, ' ');
      if (level === 1) return `# ${flat}\n`;
      if (level === 2) return `\n## ${flat}\n`;
      if (level === 3) return `- ${flat}`;
      return `  - ${flat}`;
    })
    .join('\n')}\n`;
}

async function asPdf(lines) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const clean = (font, text) =>
    Array.from(text.replace(/[“”]/g, '"'), (ch) => {
      try {
        font.encodeText(ch);
        return ch;
      } catch {
        return /\s/.test(ch) ? ' ' : '?';
      }
    }).join('');
  const looks = {
    1: { size: 18, font: bold, indent: 0, gap: 8, color: rgb(0.06, 0.46, 0.43) },
    2: { size: 13, font: bold, indent: 0, gap: 10, color: rgb(0.1, 0.1, 0.15) },
    3: { size: 11, font: regular, indent: 10, gap: 5, color: rgb(0.1, 0.1, 0.15) },
    4: { size: 10, font: regular, indent: 28, gap: 2, color: rgb(0.35, 0.38, 0.45) },
  };
  let page = doc.addPage([595, 842]);
  let y = 800;
  for (const line of lines) {
    const { size, font, indent, gap, color } = looks[line.level];
    y -= gap;
    const text = clean(font, line.text);
    for (const part of wrapText(text, 515 - indent, (s) => font.widthOfTextAtSize(s, size))) {
      if (y < 50) {
        page = doc.addPage([595, 842]);
        y = 800;
      }
      page.drawText(part, { x: 40 + indent, y: y - size, size, font, color });
      y -= size * 1.35;
    }
  }
  return doc.save();
}

export async function exportSummary(viewer) {
  const items = await summaryItems(viewer);
  if (!items.length) return toast('Ainda não há grifos nem comentários para resumir.');
  const format = el('select', {}, el('option', { value: 'pdf' }, 'PDF'), el('option', { value: 'md' }, 'Texto Markdown (.md)'));
  const order = el('select', {}, el('option', { value: 'page' }, 'Por página'), el('option', { value: 'category' }, 'Por categoria (Importante, Conceito…)'));
  const ok = await dialog({
    title: 'Exportar resumo de estudo',
    content: [
      `${items.length} grifo(s) e comentário(s) serão reunidos num arquivo.`,
      el('label', { class: 'field' }, 'Formato', format),
      el('label', { class: 'field' }, 'Organizar', order),
    ],
  });
  if (!ok) return;
  const path = await platform.saveDialog({
    defaultPath: `${stem()} - resumo.${format.value}`,
    name: format.value === 'pdf' ? 'PDF' : 'Markdown',
    extensions: [format.value],
  });
  if (!path) return;
  const lines = summaryLines(items, order.value === 'category');
  const data = format.value === 'pdf' ? await asPdf(lines) : new TextEncoder().encode(asMarkdown(lines));
  await platform.writeFile(path, data);
  toast('Resumo salvo');
}

export async function exportText(viewer) {
  const parts = [];
  for (let n = 1; n <= viewer.count; n += 1) {
    const page = await viewer.pdf.getPage(n);
    const content = await page.getTextContent();
    const text = content.items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('');
    parts.push(`--- Página ${n} ---\n${text.trim()}`);
  }
  const path = await platform.saveDialog({ defaultPath: `${stem()}.txt`, name: 'Texto', extensions: ['txt'] });
  if (!path) return;
  await platform.writeFile(path, new TextEncoder().encode(`${parts.join('\n\n')}\n`));
  toast('Texto exportado');
}

/** Desenha cada página (já com anotações) e entrega o canvas. */
async function renderPages(indices, scale, progress, use) {
  const pdf = await openPdf(await currentBytes(rasterizeText));
  try {
    let done = 0;
    for (const index of indices) {
      if (progress.cancelled) return false;
      progress.update(done / indices.length, `Página ${index + 1}`);
      const page = await pdf.getPage(index + 1);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport, intent: 'print' }).promise;
      await use(canvas, index);
      done += 1;
    }
    return true;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

export async function exportImages(viewer) {
  const current = viewer.currentIndex();
  const scope = el(
    'select',
    {},
    el('option', { value: 'current' }, `Página atual (${current + 1})`),
    el('option', { value: 'all' }, `Todas as ${viewer.count} páginas`),
  );
  const ok = await dialog({ title: 'Exportar como imagem PNG', content: el('label', { class: 'field' }, 'Páginas', scope) });
  if (!ok) return;

  let indices = [current];
  let single = null;
  let folder = null;
  if (scope.value === 'all') {
    indices = Array.from({ length: viewer.count }, (_, i) => i);
    folder = await platform.folderDialog();
    if (!folder) return;
  } else {
    single = await platform.saveDialog({ defaultPath: `${stem()} - p${current + 1}.png`, name: 'Imagem', extensions: ['png'] });
    if (!single) return;
  }
  const progress = progressDialog('Exportando imagens');
  try {
    const finished = await renderPages(indices, 2, progress, async (canvas, index) => {
      const png = await canvasToPng(canvas);
      if (single) await platform.writeFile(single, png);
      else await platform.writeInFolder(folder, `${stem()} - p${index + 1}.png`, png);
    });
    progress.close();
    if (finished) toast('Imagens exportadas');
  } catch (error) {
    progress.close();
    throw error;
  }
}

export async function printDocument(viewer) {
  const area = document.getElementById('print-area');
  const progress = progressDialog('Preparando impressão');
  const urls = [];
  try {
    area.replaceChildren();
    const finished = await renderPages(
      Array.from({ length: viewer.count }, (_, i) => i),
      150 / 72,
      progress,
      async (canvas) => {
        const url = URL.createObjectURL(new Blob([await canvasToPng(canvas)], { type: 'image/png' }));
        urls.push(url);
        const image = el('img', { src: url, alt: '' });
        area.append(image);
        await image.decode();
      },
    );
    progress.close();
    if (finished) await platform.print();
  } finally {
    progress.close();
    area.replaceChildren();
    urls.forEach((url) => URL.revokeObjectURL(url));
  }
}
