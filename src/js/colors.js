// Cores de grifo: a faixa de cores da ferramenta de marcação, a intensidade e o editor de cores.
import { TEXT_MARKUPS } from './geometry.js';
import { INK_COLORS, prefs } from './prefs.js';
import { store } from './store.js';
import { dialog, el, icon, toast } from './ui.js';

const pct = (value) => `${Math.round(value * 100)}%`;
const sameColor = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * Cores para a marcação escolhida (grifar, sublinhar, tachar, ondulado ou área).
 * Tocar numa cor pinta com ela essa marcação; a intensidade e o editor ficam ao lado.
 */
export function colorControls({ tool, setTool, rerender }) {
  const current = prefs.style(tool).color;
  return [
    el(
      'div',
      { class: 'swatches palette', role: 'group', 'aria-label': 'Cores' },
      prefs.labels.map((label) =>
        el('button', {
          type: 'button',
          class: 'swatch',
          title: `${label.name} (${pct(label.opacity ?? 1)})`,
          'aria-label': label.name,
          style: `background:${label.color}`,
          'aria-pressed': String(sameColor(label.color, current)),
          onclick: () => {
            prefs.setStyle(tool, { color: label.color });
            setTool(tool);
            rerender();
          },
        }),
      ),
    ),
    el(
      'button',
      {
        type: 'button',
        class: 'tool',
        title: 'Editar cores: nome, cor, intensidade, adicionar ou remover',
        onclick: () => openColorEditor(rerender),
      },
      icon('palette'),
      'Editar cores',
    ),
    intensityControl(current, rerender),
  ];
}

/** Controle de intensidade da cor atual. Ao soltar o controle, as marcações desta cor já feitas acompanham. */
export function intensityControl(color, rerender) {
  const label = prefs.labelOf(color);
  const value = label?.opacity ?? 1;
  const out = el('output', { class: 'pct' }, pct(value));
  const slider = el('input', {
    type: 'range',
    min: 20,
    max: 100,
    step: 5,
    value: Math.round(value * 100),
    disabled: !label,
    'aria-label': 'Intensidade da cor',
    title: 'Intensidade: mais alta = cor mais forte',
    oninput: () => {
      out.textContent = `${slider.value}%`;
    },
    onchange: () => {
      const next = Number(slider.value) / 100;
      prefs.setLabelOpacity(color, next);
      if (store.state) {
        store.apply((s) => {
          for (const a of s.annots) if (TEXT_MARKUPS.includes(a.type) && sameColor(a.color, color)) a.opacity = next;
        });
      }
      rerender();
    },
  });
  return el('label', { class: 'intensity', title: 'Intensidade da cor atual' }, 'Intensidade', slider, out);
}

/** Cores e espessura do desenho à mão livre (caneta e marcador). */
export function freehandControls({ tool, setTool, rerender }) {
  const style = prefs.style(tool);
  const palette = tool === 'marker' ? prefs.labels.map((l) => l.color) : INK_COLORS;
  const out = el('output', { class: 'pct' }, `${style.width} pt`);
  const width = el('input', {
    type: 'range',
    min: 0.5,
    max: 14,
    step: 0.5,
    value: style.width || 2,
    'aria-label': 'Espessura do traço',
    title: 'Espessura do traço',
    oninput: () => {
      out.textContent = `${width.value} pt`;
    },
    onchange: () => prefs.setStyle(tool, { width: Number(width.value) }),
  });
  return [
    el(
      'div',
      { class: 'swatches palette', role: 'group', 'aria-label': 'Cores do desenho' },
      palette.map((color) =>
        el('button', {
          type: 'button',
          class: 'swatch',
          title: color,
          'aria-label': `Cor ${color}`,
          style: `background:${color}`,
          'aria-pressed': String(sameColor(color, style.color)),
          onclick: () => {
            prefs.setStyle(tool, { color });
            setTool(tool);
            rerender();
          },
        }),
      ),
    ),
    el('input', {
      type: 'color',
      value: style.color,
      title: 'Outra cor',
      'aria-label': 'Outra cor',
      onchange: (e) => {
        prefs.setStyle(tool, { color: e.target.value });
        setTool(tool);
        rerender();
      },
    }),
    el('label', { class: 'intensity', title: 'Espessura do traço' }, 'Espessura', width, out),
  ];
}

/** Editor da paleta: nome, cor e intensidade de cada cor; adicionar e remover. */
export function openColorEditor(onDone) {
  const list = el('div', { class: 'color-list' });
  const entries = [];

  const addRow = (label) => {
    const color = el('input', { type: 'color', value: label.color, title: 'Cor', 'aria-label': 'Cor' });
    const name = el('input', { type: 'text', value: label.name, maxlength: 24, required: true, 'aria-label': 'Nome da cor' });
    const amount = el('input', {
      type: 'range',
      min: 20,
      max: 100,
      step: 5,
      value: Math.round((label.opacity ?? 1) * 100),
      'aria-label': 'Intensidade',
    });
    const out = el('output', { class: 'pct' }, pct((label.opacity ?? 1)));
    amount.addEventListener('input', () => {
      out.textContent = `${amount.value}%`;
    });
    const entry = { color, name, amount, row: null };
    const remove = el(
      'button',
      {
        type: 'button',
        class: 'flat danger',
        title: 'Remover esta cor',
        'aria-label': 'Remover esta cor',
        onclick: () => entry.row.remove(),
      },
      icon('close'),
    );
    entry.row = el('div', { class: 'color-row' }, color, name, el('label', { class: 'intensity' }, amount, out), remove);
    entries.push(entry);
    list.append(entry.row);
  };

  for (const label of prefs.labels) addRow(label);

  dialog({
    title: 'Cores de grifo',
    content: [
      el('p', {}, 'Escolha o nome, a cor e a intensidade de cada cor. Ao salvar, a intensidade também vale para as marcações que já têm essa cor.'),
      list,
      el(
        'button',
        { type: 'button', class: 'flat', onclick: () => addRow({ color: '#94a3b8', name: 'Nova cor', opacity: 1 }) },
        icon('plus'),
        'Adicionar cor',
      ),
    ],
    buttons: [
      { label: 'Cancelar', value: null },
      { label: 'Salvar', value: true, class: 'primary' },
    ],
    validate: () => {
      const next = entries
        .filter((e) => e.row.isConnected)
        .map((e) => ({ color: e.color.value, name: e.name.value.trim() || 'Cor', opacity: Number(e.amount.value) / 100 }));
      if (!next.length) {
        toast('Mantenha pelo menos uma cor.', { error: true });
        return false;
      }
      const changed = next.filter((n) => (prefs.labelOf(n.color)?.opacity ?? 1) !== n.opacity);
      prefs.setLabels(next);
      if (changed.length && store.state) {
        store.apply((s) => {
          for (const a of s.annots) {
            if (!TEXT_MARKUPS.includes(a.type)) continue;
            const hit = changed.find((c) => sameColor(c.color, a.color));
            if (hit) a.opacity = hit.opacity;
          }
        });
      }
      return true;
    },
  }).then((saved) => {
    if (saved) onDone?.();
  });
}
