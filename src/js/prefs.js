// Preferências guardadas neste computador.
import { VERSAO_IPAD } from './build-flags.js';

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(`grifo.${key}`)) ?? fallback;
  } catch {
    return fallback;
  }
};

const write = (key, value) => {
  try {
    localStorage.setItem(`grifo.${key}`, JSON.stringify(value));
  } catch {
    /* armazenamento cheio: a preferência só não é lembrada */
  }
};

/** Cores de grifo com um significado de estudo (os nomes podem ser trocados). */
export const DEFAULT_LABELS = [
  { color: '#ffe14d', name: 'Importante' },
  { color: '#8ce99a', name: 'Conceito' },
  { color: '#8fd3ff', name: 'Exemplo' },
  { color: '#ffa8d5', name: 'Dúvida' },
  { color: '#ffc078', name: 'Revisar' },
];

export const INK_COLORS = ['#e5484d', '#1d4ed8', '#12855a', '#7c3aed', '#111827'];

const DEFAULT_STYLE = {
  highlight: { color: '#ffe14d', opacity: 1 },
  area: { color: '#ffe14d', opacity: 1 },
  underline: { color: '#12855a', opacity: 1 },
  strikeout: { color: '#e5484d', opacity: 1 },
  squiggly: { color: '#e5484d', opacity: 1 },
  note: { color: '#ffd43b', opacity: 1 },
  text: { color: '#111827', opacity: 1, fontSize: 12, fill: null },
  pen: { color: '#1d4ed8', opacity: 1, width: 2 },
  rect: { color: '#e5484d', opacity: 1, width: 2, fill: null },
  ellipse: { color: '#e5484d', opacity: 1, width: 2, fill: null },
  line: { color: '#e5484d', opacity: 1, width: 2 },
  arrow: { color: '#e5484d', opacity: 1, width: 2 },
  cover: { color: '#475467', opacity: 1 },
};

export const prefs = {
  labels: read('rotulos', DEFAULT_LABELS),
  styles: { ...DEFAULT_STYLE, ...read('estilos', {}) },
  night: read('noturno', false),
  // No iPad (tela de toque grossa) o dedo só navega; a caneta é que marca.
  penOnly: read('soCaneta', VERSAO_IPAD || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches)),
  twoUp: read('duas', false),
  signature: read('assinatura', null),
  save(key) {
    const map = { labels: 'rotulos', styles: 'estilos', night: 'noturno', twoUp: 'duas', signature: 'assinatura', penOnly: 'soCaneta' };
    write(map[key], this[key]);
  },
  style(tool) {
    return this.styles[tool] ?? this.styles.highlight;
  },
  setStyle(tool, patch) {
    this.styles[tool] = { ...this.style(tool), ...patch };
    this.save('styles');
  },
  labelFor(color) {
    return this.labels.find((l) => l.color.toLowerCase() === String(color).toLowerCase())?.name ?? '';
  },
  position(key) {
    return read('posicoes', {})[key] ?? null;
  },
  setPosition(key, value) {
    const all = read('posicoes', {});
    delete all[key];
    const entries = Object.entries({ ...all, [key]: value }).slice(-200);
    write('posicoes', Object.fromEntries(entries));
  },
};

export const TYPE_NAMES = {
  highlight: 'Grifo',
  underline: 'Sublinhado',
  strikeout: 'Tachado',
  squiggly: 'Linha ondulada',
  note: 'Nota',
  text: 'Caixa de texto',
  ink: 'Desenho',
  rect: 'Retângulo',
  ellipse: 'Elipse',
  line: 'Linha',
  cover: 'Trecho oculto',
  stamp: 'Carimbo',
  image: 'Imagem',
};
