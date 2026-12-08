// Desenho das anotações por cima da página (SVG, em pixels de tela).
import { BOX_TYPES, TEXT_MARKUPS, annotBounds, inkOutline, quadPoints, wrapText } from './geometry.js';

const NS = 'http://www.w3.org/2000/svg';

export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== undefined && value !== null) node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

const measureCtx = document.createElement('canvas').getContext('2d');

export const toScreen = (viewport, point) => viewport.convertToViewportPoint(point[0], point[1]);
export const unit = (viewport) => {
  const a = toScreen(viewport, [0, 0]);
  const b = toScreen(viewport, [1, 0]);
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
};

/** Retângulo de tela (alinhado aos eixos) de um retângulo PDF. */
export function screenRect(viewport, [x1, y1, x2, y2]) {
  const a = toScreen(viewport, [x1, y1]);
  const b = toScreen(viewport, [x2, y2]);
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    w: Math.abs(a[0] - b[0]),
    h: Math.abs(a[1] - b[1]),
  };
}

const pointsAttr = (viewport, points) => points.map((p) => toScreen(viewport, p).join(',')).join(' ');

/** Grupo girado para que texto e imagem fiquem em pé como foram colocados. */
function uprightGroup(viewport, a) {
  const r = screenRect(viewport, a.rect);
  const turn = (((viewport.rotation - (a.rot || 0)) % 360) + 360) % 360;
  const w = turn % 180 ? r.h : r.w;
  const h = turn % 180 ? r.w : r.h;
  const group = svg('g', {
    transform: `translate(${r.x + r.w / 2} ${r.y + r.h / 2}) rotate(${turn}) translate(${-w / 2} ${-h / 2})`,
  });
  return { group, w, h };
}

function markup(viewport, a) {
  const g = svg('g', { opacity: a.opacity });
  for (const quad of a.quads) {
    const [ul, ur, ll, lr] = quadPoints(quad).map((p) => toScreen(viewport, p));
    if (a.type === 'highlight') {
      g.append(svg('polygon', { points: [ul, ur, lr, ll].join(' '), fill: a.color }));
      continue;
    }
    const height = Math.hypot(ul[0] - ll[0], ul[1] - ll[1]) || 10;
    const width = Math.max(1, height * 0.075);
    const at = (t, up) => {
      const bottom = [ll[0] + (lr[0] - ll[0]) * t, ll[1] + (lr[1] - ll[1]) * t];
      const top = [ul[0] + (ur[0] - ul[0]) * t, ul[1] + (ur[1] - ul[1]) * t];
      return [bottom[0] + (top[0] - bottom[0]) * up, bottom[1] + (top[1] - bottom[1]) * up];
    };
    let points;
    if (a.type === 'squiggly') {
      const length = Math.hypot(lr[0] - ll[0], lr[1] - ll[1]);
      const amp = Math.max(1.5, height * 0.1);
      const steps = Math.max(2, Math.round(length / (amp * 1.6)));
      points = Array.from({ length: steps + 1 }, (_, i) => at(i / steps, (i % 2 ? amp * 1.6 : amp * 0.3) / height));
    } else {
      const up = a.type === 'underline' ? 0.08 : 0.5;
      points = [at(0, up), at(1, up)];
    }
    g.append(svg('polyline', { points: points.join(' '), fill: 'none', stroke: a.color, 'stroke-width': width }));
  }
  return g;
}

function textBox(viewport, a, s) {
  const { group, w, h } = uprightGroup(viewport, a);
  group.setAttribute('opacity', a.opacity);
  if (a.fill) group.append(svg('rect', { width: w, height: h, fill: a.fill }));
  const size = (a.fontSize || 12) * s;
  measureCtx.font = `${a.fontSize || 12}px Helvetica, Arial, sans-serif`;
  wrapText(a.text, w / s - 6, (t) => measureCtx.measureText(t).width).forEach((line, i) => {
    group.append(
      svg('text', {
        x: 3 * s,
        y: 3 * s + size * (0.85 + i * 1.2),
        fill: a.color,
        'font-size': size,
        'font-family': 'Helvetica, Arial, sans-serif',
        'xml:space': 'preserve',
      }, line),
    );
  });
  return group;
}

function stamp(viewport, a, s) {
  const { group, w, h } = uprightGroup(viewport, a);
  group.setAttribute('opacity', a.opacity);
  measureCtx.font = 'bold 100px Helvetica, Arial, sans-serif';
  const label = a.label || 'OK';
  const size = Math.min(h * 0.5, ((w - 14 * s) / measureCtx.measureText(label).width) * 100);
  group.append(
    svg('rect', { x: 1.5 * s, y: 1.5 * s, width: w - 3 * s, height: h - 3 * s, fill: '#fff', stroke: a.color, 'stroke-width': 2 * s }),
    svg('text', {
      x: w / 2,
      y: h / 2 + size * 0.36,
      fill: a.color,
      'font-size': size,
      'font-weight': 'bold',
      'font-family': 'Helvetica, Arial, sans-serif',
      'text-anchor': 'middle',
    }, label),
  );
  return group;
}

/**
 * Traço à mão livre. Com espessura por ponto (caneta com pressão) é um contorno preenchido;
 * sem ela, uma linha. O marcador usa multiplicação, como o grifo, para o texto continuar legível.
 */
export function inkNode(viewport, a) {
  const s = unit(viewport);
  const common = { opacity: a.opacity ?? 1 };
  if (a.marker) common.style = 'mix-blend-mode: multiply';
  if (a.widths) {
    const d = a.strokes
      .map((points, i) =>
        inkOutline(points, a.widths[i] ?? []).map((ring) => `M ${ring.map((p) => toScreen(viewport, p).join(' ')).join(' L ')} Z`).join(' '),
      )
      .join(' ');
    return svg('path', { fill: a.color, stroke: 'none', d, ...common });
  }
  const d = a.strokes
    .map((points) => {
      const screen = points.map((p) => toScreen(viewport, p));
      if (screen.length === 1) screen.push(screen[0]);
      return `M ${screen.join(' L ')}`;
    })
    .join(' ');
  return svg('path', { stroke: a.color, 'stroke-width': (a.width || 2) * s, fill: 'none', d, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...common });
}

function draw(viewport, a, { revealed }) {
  const s = unit(viewport);
  if (TEXT_MARKUPS.includes(a.type)) return markup(viewport, a);
  const stroke = { stroke: a.color, 'stroke-width': (a.width || 2) * s, fill: 'none', opacity: a.opacity };

  if (a.type === 'ink') return inkNode(viewport, a);
  if (a.type === 'line') {
    const from = toScreen(viewport, a.from);
    const to = toScreen(viewport, a.to);
    let d = `M ${from} L ${to}`;
    if (a.arrow) {
      const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
      const size = ((a.width || 2) * 4 + 3) * s;
      const head = (t) => [to[0] - size * Math.cos(angle + t), to[1] - size * Math.sin(angle + t)];
      d += ` M ${head(0.45)} L ${to} L ${head(-0.45)}`;
    }
    return svg('path', { ...stroke, d, 'stroke-linecap': 'round' });
  }
  if (a.type === 'text') return textBox(viewport, a, s);
  if (a.type === 'stamp') return stamp(viewport, a, s);
  if (a.type === 'image') {
    const { group, w, h } = uprightGroup(viewport, a);
    group.append(svg('image', { href: a.image, width: w, height: h, preserveAspectRatio: 'none', opacity: a.opacity }));
    return group;
  }

  const r = screenRect(viewport, a.rect);
  if (a.type === 'cover') {
    return svg('rect', {
      x: r.x,
      y: r.y,
      width: r.w,
      height: r.h,
      fill: a.color,
      'fill-opacity': revealed ? 0.08 : 1,
      stroke: revealed ? a.color : 'none',
      'stroke-dasharray': '5 4',
    });
  }
  if (a.type === 'note') {
    const g = svg('g', { opacity: a.opacity });
    g.append(svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 2, fill: a.color, stroke: '#444', 'stroke-width': 0.8 * s }));
    for (const t of [0.3, 0.5, 0.7]) {
      g.append(svg('line', { x1: r.x + r.w * 0.2, x2: r.x + r.w * 0.8, y1: r.y + r.h * t, y2: r.y + r.h * t, stroke: '#444', 'stroke-width': 0.8 * s }));
    }
    return g;
  }
  const w = (a.width || 2) * s;
  const shape = { ...stroke, fill: a.fill || 'none' };
  return a.type === 'ellipse'
    ? svg('ellipse', { ...shape, cx: r.x + r.w / 2, cy: r.y + r.h / 2, rx: Math.max(0, (r.w - w) / 2), ry: Math.max(0, (r.h - w) / 2) })
    : svg('rect', { ...shape, x: r.x + w / 2, y: r.y + w / 2, width: Math.max(0, r.w - w), height: Math.max(0, r.h - w) });
}

/** Pontos de arraste (em tela) da anotação selecionada. */
export function handles(viewport, a) {
  if (a.type === 'line') {
    return [
      { name: 'from', at: toScreen(viewport, a.from) },
      { name: 'to', at: toScreen(viewport, a.to) },
    ];
  }
  const resizable = (BOX_TYPES.includes(a.type) && a.type !== 'note') || a.area;
  if (!resizable) return [];
  const r = screenRect(viewport, annotBounds(a));
  return [{ name: 'corner', at: [r.x + r.w, r.y + r.h], origin: [r.x, r.y] }];
}

/**
 * Redesenha as camadas de uma página.
 * `annots`: anotações desta página, já na ordem de empilhamento.
 */
export function drawPage(page, annots, { selected, revealed }) {
  const { viewport, markupLayer, overLayer } = page;
  markupLayer.replaceChildren();
  overLayer.replaceChildren();
  for (const a of annots) {
    const isMarkup = TEXT_MARKUPS.includes(a.type);
    const node = draw(viewport, a, { revealed: revealed.has(a.id) });
    (isMarkup || a.marker ? markupLayer : overLayer).append(node);

    if (a.type !== 'note' && a.type !== 'text' && (a.text || a.replies?.length)) {
      const r = screenRect(viewport, annotBounds(a));
      const x = isMarkup ? toScreen(viewport, quadPoints(a.quads[a.quads.length - 1])[1])[0] : r.x + r.w;
      const y = isMarkup ? toScreen(viewport, quadPoints(a.quads[a.quads.length - 1])[1])[1] : r.y;
      overLayer.append(svg('path', { d: `M ${x - 2} ${y - 8} h 11 v 8 h -6 l -3 3 v -3 h -2 z`, fill: '#ffd43b', stroke: '#555', 'stroke-width': 0.8 }));
    }
    if (a.id !== selected) continue;
    const r = screenRect(viewport, annotBounds(a));
    overLayer.append(svg('rect', { x: r.x - 3, y: r.y - 3, width: r.w + 6, height: r.h + 6, fill: 'none', stroke: '#2563eb', 'stroke-width': 1.2, 'stroke-dasharray': '5 3' }));
    for (const handle of handles(viewport, a)) {
      overLayer.append(svg('circle', { cx: handle.at[0], cy: handle.at[1], r: 6, fill: '#fff', stroke: '#2563eb', 'stroke-width': 2 }));
    }
  }
}
