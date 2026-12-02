// OCR (reconhecimento de texto) em português e inglês, executado neste computador.
import { io } from './lib.js';
import { store } from './store.js';
import { dialog, el, progressDialog, toast } from './ui.js';

const root = new URL('../../', import.meta.url).href;

async function createWorker(onProgress) {
  const { default: Tesseract } = await import('../../node_modules/tesseract.js/dist/tesseract.esm.min.js');
  return Tesseract.createWorker(['por', 'eng'], 1, {
    workerPath: `${root}node_modules/tesseract.js/dist/worker.min.js`,
    corePath: `${root}node_modules/tesseract.js-core`,
    langPath: `${root}tessdata`,
    workerBlobURL: false,
    cacheMethod: 'none',
    logger: (message) => message.status === 'recognizing text' && onProgress(message.progress),
  });
}

async function hasText(page) {
  const content = await page.getTextContent();
  return content.items.reduce((n, item) => n + (item.str?.trim().length ?? 0), 0) > 20;
}

function wordsOf(data, viewport) {
  const words = [];
  const toPdf = (x, y) => viewport.convertToPdfPoint(x, y);
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const { x0, y0, x1, y1 } = line.baseline;
        const baseAt = (x) => (x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0));
        const height = (line.rowAttributes?.rowHeight || line.bbox.y1 - line.bbox.y0) / viewport.scale;
        for (const word of line.words) {
          if (!word.text.trim() || word.confidence < 30) continue;
          words.push({
            text: word.text,
            start: toPdf(word.bbox.x0, baseAt(word.bbox.x0)),
            end: toPdf(word.bbox.x1, baseAt(word.bbox.x1)),
            height: height * 0.9,
          });
        }
      }
    }
  }
  return words;
}

export async function runOcr(viewer) {
  const total = viewer.count;
  const current = viewer.currentIndex();
  const scope = el(
    'select',
    {},
    el('option', { value: 'missing' }, `Todas as páginas sem texto (documento com ${total})`),
    el('option', { value: 'current' }, `Somente a página atual (${current + 1})`),
  );
  const ok = await dialog({
    title: 'Reconhecer texto (OCR)',
    content: [
      'Torna pesquisável e grifável o texto de páginas digitalizadas. Funciona sem internet, em português e inglês. A aparência das páginas não muda.',
      el('label', { class: 'field' }, 'Páginas', scope),
    ],
  });
  if (!ok) return;

  const progress = progressDialog('Reconhecendo texto');
  let worker;
  try {
    const candidates = scope.value === 'current' ? [current] : Array.from({ length: total }, (_, i) => i);
    const pdf = viewer.pdf;
    const targets = [];
    for (const index of candidates) {
      if (!(await hasText(await pdf.getPage(index + 1)))) targets.push(index);
    }
    if (!targets.length) {
      progress.close();
      toast('Essas páginas já têm texto selecionável.');
      return;
    }

    let done = 0;
    worker = await createWorker((fraction) =>
      progress.update((done + fraction) / targets.length, `Página ${targets[done] + 1} (${done + 1} de ${targets.length})`),
    );
    const results = [];
    for (const index of targets) {
      if (progress.cancelled) return;
      progress.update(done / targets.length, `Página ${index + 1} (${done + 1} de ${targets.length})`);
      const page = await pdf.getPage(index + 1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, 3200 / Math.max(base.width, base.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      results.push({ index, words: wordsOf(data, viewport) });
      done += 1;
    }
    if (progress.cancelled) return;

    const count = results.reduce((n, r) => n + r.words.length, 0);
    if (count) {
      const bytes = await io.addTextLayer(store.state.base, results);
      store.apply((s) => {
        s.base = bytes;
      });
    }
    progress.close();
    toast(count ? `${count} palavras reconhecidas. Salve para manter.` : 'Nenhum texto reconhecido.');
  } catch (error) {
    console.error(error);
    progress.close();
    toast(`O OCR falhou: ${error?.message ?? error}`, { error: true });
  } finally {
    await worker?.terminate();
  }
}
