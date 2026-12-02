// Bibliotecas de terceiros (arquivos locais, sem internet).
import * as pdfjs from '../../node_modules/pdfjs-dist/build/pdf.mjs';
import * as PDFLib from '../../node_modules/pdf-lib/dist/pdf-lib.esm.min.js';
import { createPdfIO } from './pdfio.js';
import { wrapText } from './geometry.js';

const dist = new URL('../../node_modules/pdfjs-dist/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = `${dist}build/pdf.worker.mjs`;

export { pdfjs, PDFLib };
export const io = createPdfIO(PDFLib);

/** Abre bytes no PDF.js. `onPassword(errado)` devolve a senha ou null. */
export async function openPdf(bytes, onPassword) {
  const task = pdfjs.getDocument({
    data: bytes.slice(), // o PDF.js toma posse do buffer
    cMapUrl: `${dist}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${dist}standard_fonts/`,
    wasmUrl: `${dist}wasm/`,
    iccUrl: `${dist}iccs/`,
  });
  if (onPassword) {
    task.onPassword = async (update, reason) => {
      const password = await onPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
      if (password === null) task.destroy();
      else update(password);
    };
  }
  return task.promise;
}

const canvasToPng = (canvas) =>
  new Promise((resolve, reject) =>
    canvas.toBlob(async (blob) => (blob ? resolve(new Uint8Array(await blob.arrayBuffer())) : reject(new Error('Falha ao gerar imagem.'))), 'image/png'),
  );

export { canvasToPng };

/** Desenha texto com qualquer alfabeto numa imagem (usado quando a fonte do PDF não tem a letra). */
export async function rasterizeText({ text, size, color, width, height }) {
  const k = 3;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * k));
  canvas.height = Math.max(1, Math.round(height * k));
  const ctx = canvas.getContext('2d');
  ctx.scale(k, k);
  ctx.font = `${size}px Helvetica, Arial, sans-serif`;
  ctx.fillStyle = color;
  wrapText(text, width - 6, (s) => ctx.measureText(s).width).forEach((line, i) => {
    ctx.fillText(line, 3, 3 + size * (0.85 + i * 1.2));
  });
  return canvasToPng(canvas);
}
