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

/**
 * Paleta de cores de grifo, com um significado de estudo (os nomes podem ser trocados).
 * `opacity` é a intensidade da cor: 1 = forte, 0.2 = bem clara.
 */
export const DEFAULT_LABELS = [
  { color: '#ffe14d', name: 'Importante', opacity: 1 },
  { color: '#8ce99a', name: 'Conceito', opacity: 1 },
  { color: '#8fd3ff', name: 'Exemplo', opacity: 1 },
  { color: '#ffa8d5', name: 'Dúvida', opacity: 1 },
  { color: '#ffc078', name: 'Revisar', opacity: 1 },
  { color: '#b197fc', name: 'Definição', opacity: 1 },
  { color: '#ff8787', name: 'Atenção', opacity: 1 },
  { color: '#e5484d', name: 'Vermelho', opacity: 1 },
  { color: '#12855a', name: 'Verde escuro', opacity: 1 },
  { color: '#1d4ed8', name: 'Azul forte', opacity: 1 },
];

/** Versão da paleta guardada: quem já usava o app ganha as cores novas sem perder as suas. */
const LABELS_VERSION = 2;
const MIN_OPACITY = 0.2;

function loadLabels() {
  const saved = read('rotulos', null);
  if (!Array.isArray(saved) || !saved.length) return DEFAULT_LABELS.map((l) => ({ ...l }));
  if (read('rotulosVersao', 1) >= LABELS_VERSION) return saved.map((l) => ({ opacity: 1, ...l }));
  const extra = DEFAULT_LABELS.filter((d) => !saved.some((s) => s.color.toLowerCase() === d.color));
  const merged = [...saved.map((l) => ({ opacity: 1, ...l })), ...extra.map((l) => ({ ...l }))];
  write('rotulos', merged);
  write('rotulosVersao', LABELS_VERSION);
  return merged;
}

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
  marker: { color: '#ffe14d', opacity: 0.5, width: 12 },
  rect: { color: '#e5484d', opacity: 1, width: 2, fill: null },
  ellipse: { color: '#e5484d', opacity: 1, width: 2, fill: null },
  line: { color: '#e5484d', opacity: 1, width: 2 },
  arrow: { color: '#e5484d', opacity: 1, width: 2 },
  cover: { color: '#475467', opacity: 1 },
};

export const prefs = {
  labels: loadLabels(),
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
  labelOf(color) {
    const wanted = String(color ?? '').toLowerCase();
    return this.labels.find((l) => l.color.toLowerCase() === wanted) ?? null;
  },
  labelFor(color) {
    return this.labelOf(color)?.name ?? '';
  },
  /** Intensidade (0,2 a 1) da cor. Cores que não estão na paleta ficam fortes. */
  intensityFor(color) {
    const label = this.labelOf(color);
    return label ? Math.min(1, Math.max(MIN_OPACITY, label.opacity ?? 1)) : 1;
  },
  setLabels(list) {
    this.labels = list;
    this.save('labels');
    write('rotulosVersao', LABELS_VERSION);
  },
  setLabelOpacity(color, value) {
    const label = this.labelOf(color);
    if (!label) return;
    label.opacity = Math.min(1, Math.max(MIN_OPACITY, value));
    this.save('labels');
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
