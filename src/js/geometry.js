// Funções puras de geometria. Todas as coordenadas das anotações são em pontos PDF
// (origem no canto inferior esquerdo da página, sem rotação).

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const TEXT_MARKUPS = ['highlight', 'underline', 'strikeout', 'squiggly'];
export const BOX_TYPES = ['rect', 'ellipse', 'cover', 'text', 'stamp', 'image'];

export const round = (n) => Math.round(n * 100) / 100;

export function hexToRgb(hex) {
  const v = /^#?([0-9a-f]{6})$/i.exec(hex || '')?.[1] ?? '000000';
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
}

export function rgbToHex(rgb) {
  return '#' + rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('');
}

export function normRect([x1, y1, x2, y2]) {
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}

export function pointsBounds(points) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const [x, y] of points) {
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, x);
    y2 = Math.max(y2, y);
  }
  return [x1, y1, x2, y2];
}

export function quadPoints(quad) {
  return [
    [quad[0], quad[1]],
    [quad[2], quad[3]],
    [quad[4], quad[5]],
    [quad[6], quad[7]],
  ];
}

export function grow([x1, y1, x2, y2], d) {
  return [x1 - d, y1 - d, x2 + d, y2 + d];
}

/** Retângulo (/Rect) que envolve a anotação. */
export function annotBounds(a) {
  if (TEXT_MARKUPS.includes(a.type)) return grow(pointsBounds(a.quads.flatMap(quadPoints)), 1.5);
  if (a.type === 'ink') return grow(pointsBounds(a.strokes.flat()), inkMaxWidth(a) / 2 + 1);
  if (a.type === 'line') return grow(pointsBounds([a.from, a.to]), (a.width || 2) * (a.arrow ? 5 : 1) + 1);
  return normRect(a.rect);
}

/** Maior espessura do traço (pontos PDF). Traços sem espessura por ponto usam `width`. */
export function inkMaxWidth(a) {
  let max = a.width || 2;
  for (const ws of a.widths ?? []) for (const w of ws) if (w > max) max = w;
  return max;
}

/** Contorno de um trecho com espessura por ponto: lado esquerdo e, de volta, o direito. */
export function inkOutline(points, widths) {
  const n = points.length;
  if (n === 1) {
    const r = (widths[0] || 1) / 2;
    return [Array.from({ length: 16 }, (_, k) => {
      const t = (k / 16) * Math.PI * 2;
      return [points[0][0] + r * Math.cos(t), points[0][1] + r * Math.sin(t)];
    })];
  }
  const left = [];
  const right = [];
  for (let i = 0; i < n; i += 1) {
    const p = points[i];
    const before = points[Math.max(0, i - 1)];
    const after = points[Math.min(n - 1, i + 1)];
    const dx = after[0] - before[0];
    const dy = after[1] - before[1];
    const len = Math.hypot(dx, dy) || 1;
    const h = (widths[i] || 1) / 2;
    const nx = (-dy / len) * h;
    const ny = (dx / len) * h;
    left.push([p[0] + nx, p[1] + ny]);
    right.push([p[0] - nx, p[1] - ny]);
  }
  return [[...left, ...right.reverse()]];
}

export function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

export function inRect([x, y], [x1, y1, x2, y2]) {
  return x >= x1 && x <= x2 && y >= y1 && y <= y2;
}

/** Verdadeiro se o ponto (PDF) toca a anotação. */
export function hitTest(a, p, tol = 4) {
  if (TEXT_MARKUPS.includes(a.type)) return a.quads.some((q) => inRect(p, grow(pointsBounds(quadPoints(q)), 1)));
  if (a.type === 'ink') {
    const reach = tol + inkMaxWidth(a) / 2;
    return a.strokes.some((s) =>
      s.length === 1
        ? Math.hypot(p[0] - s[0][0], p[1] - s[0][1]) <= reach
        : s.some((pt, i) => i > 0 && distToSegment(p, s[i - 1], pt) <= reach),
    );
  }
  if (a.type === 'line') return distToSegment(p, a.from, a.to) <= tol + (a.width || 2) / 2;
  const r = normRect(a.rect);
  // Formas sem preenchimento só respondem na borda, para não bloquear o texto de dentro.
  if ((a.type === 'rect' || a.type === 'ellipse') && !a.fill) {
    if (!inRect(p, grow(r, tol))) return false;
    if (a.type === 'rect') {
      const inner = grow(r, -(tol + (a.width || 2)));
      return !(inner[2] > inner[0] && inner[3] > inner[1] && inRect(p, inner));
    }
    const rx = (r[2] - r[0]) / 2 || 1;
    const ry = (r[3] - r[1]) / 2 || 1;
    const d = Math.hypot((p[0] - r[0] - rx) / rx, (p[1] - r[1] - ry) / ry);
    return Math.abs(d - 1) * Math.min(rx, ry) <= tol + (a.width || 2);
  }
  return inRect(p, r);
}

/** Cópia da anotação deslocada. */
export function translateAnnot(a, dx, dy) {
  const move = ([x, y]) => [x + dx, y + dy];
  const out = { ...a };
  if (a.quads) out.quads = a.quads.map((q) => q.map((v, i) => v + (i % 2 ? dy : dx)));
  if (a.strokes) out.strokes = a.strokes.map((s) => s.map(move));
  if (a.from) out.from = move(a.from);
  if (a.to) out.to = move(a.to);
  if (a.rect) out.rect = [a.rect[0] + dx, a.rect[1] + dy, a.rect[2] + dx, a.rect[3] + dy];
  return out;
}

/**
 * Referencial "em pé" de uma caixa numa página girada `rot` graus.
 * Devolve a matriz local -> página e o tamanho local.
 */
export function localFrame(rect, rot = 0) {
  const [x1, y1, x2, y2] = normRect(rect);
  const w = x2 - x1;
  const h = y2 - y1;
  switch (((rot % 360) + 360) % 360) {
    case 90:
      return { matrix: [0, 1, -1, 0, x2, y1], w: h, h: w };
    case 180:
      return { matrix: [-1, 0, 0, -1, x2, y2], w, h };
    case 270:
      return { matrix: [0, -1, 1, 0, x1, y2], w: h, h: w };
    default:
      return { matrix: [1, 0, 0, 1, x1, y1], w, h };
  }
}

/** Une os retângulos de uma seleção de texto que estão na mesma linha (coordenadas de tela). */
export function mergeLineRects(rects) {
  const sorted = rects
    .filter((r) => r.right - r.left > 0.5 && r.bottom - r.top > 1)
    .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }))
    .sort((a, b) => a.top - b.top || a.left - b.left);
  const out = [];
  for (const r of sorted) {
    const h = r.bottom - r.top;
    const line = out.find((o) => {
      const overlap = Math.min(o.bottom, r.bottom) - Math.max(o.top, r.top);
      const gap = Math.max(o.left, r.left) - Math.min(o.right, r.right);
      return overlap > 0.5 * Math.min(h, o.bottom - o.top) && gap < h * 1.5;
    });
    if (line) {
      line.left = Math.min(line.left, r.left);
      line.right = Math.max(line.right, r.right);
      line.top = Math.min(line.top, r.top);
      line.bottom = Math.max(line.bottom, r.bottom);
    } else out.push(r);
  }
  return out;
}

/** Quebra um texto em linhas que caibam em `maxWidth`, usando a função de medida dada. */
export function wrapText(text, maxWidth, measure) {
  const lines = [];
  for (const paragraph of String(text).replace(/\r/g, '').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(\s+)/)) {
      if (measure(line + word) <= maxWidth || !line) {
        line += word;
      } else {
        lines.push(line.trimEnd());
        line = word.trimStart();
      }
      while (line.length > 1 && measure(line) > maxWidth) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut)) > maxWidth) cut -= 1;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}
