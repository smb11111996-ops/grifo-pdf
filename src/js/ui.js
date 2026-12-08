// Ícones, elementos, avisos e diálogos.

const PATHS = {
  open: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1M3 7v11a1 1 0 0 0 1 1h14l3-9H7l-4 9',
  save: 'M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7',
  saveAs: 'M5 3h11l3 3v6M5 3v18h7M8 3v5h7V3M16 19l5-5M16 19v2h2l3-3',
  print: 'M7 8V3h10v5M7 17H4v-7h16v7h-3M7 14h10v7H7z',
  undo: 'M8 5L3 10l5 5M3 10h11a6 6 0 0 1 0 12h-3',
  redo: 'M16 5l5 5-5 5M21 10H10a6 6 0 0 0 0 12h3',
  select: 'M6 3l13 9-6 1.5-3 6z',
  hand: 'M8 12V5a1.5 1.5 0 0 1 3 0v6V4a1.5 1.5 0 0 1 3 0v7V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-12 5l-3-5a1.6 1.6 0 0 1 2.6-1.8L8 14',
  highlight: 'M9 15l-3-3 9-9 3 3zM9 15l-4 1 1-4M4 21h16',
  underline: 'M7 3v8a5 5 0 0 0 10 0V3M5 21h14',
  strikeout: 'M4 12h16M16 6c-1-2-3-3-5-3-3 0-5 2-4 5M8 17c1 3 3 4 5 4 3 0 5-2 4-5',
  squiggly: 'M8 3v7a4 4 0 0 0 8 0V3M3 20l3-2 3 2 3-2 3 2 3-2 3 2',
  area: 'M4 4h4M11 4h4M18 4h2v3M20 10v4M20 17v3h-3M14 20h-4M7 20H4v-3M4 14v-4M4 7V4M8 9h8v6H8z',
  note: 'M4 4h16v11l-5 5H4zM15 20v-5h5M8 9h8M8 12h5',
  text: 'M4 4h16v16H4zM8 9V8h8v1M12 8v8M10 16h4',
  pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  eraser: 'M7 20h13M4 15l9-10 7 6-8 9H8zM9 10l7 6',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 5c5 0 9 3 9 7s-4 7-9 7-9-3-9-7 4-7 9-7z',
  line: 'M5 19L19 5',
  arrow: 'M5 19L19 5M10 5h9v9',
  stamp: 'M9 13c1-3-1-4-1-6a4 4 0 0 1 8 0c0 2-2 3-1 6M5 13h14v4H5zM4 21h16',
  image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15 9h.01',
  signature: 'M3 17c4-2 6-11 8-10s-3 10-1 10 3-5 5-4 0 4 2 4 2-2 4-3M3 21h18',
  cover: 'M3 3l18 18M10 5c6-1 10 5 11 7-1 1-2 3-4 4M6 7c-2 2-3 4-3 5 2 4 6 8 11 7M10 10a3 3 0 0 0 4 4',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  rotateL: 'M4 4v6h6M4.5 10a8 8 0 1 1-.2 4',
  rotateR: 'M20 4v6h-6M19.5 10a8 8 0 1 0 .2 4',
  trash: 'M4 7h16M10 3h4M6 7l1 14h10l1-14M10 11v6M14 11v6',
  blank: 'M6 3h9l4 4v14H6zM12 11v6M9 14h6',
  insert: 'M6 3h9l4 4v14H6zM9 14h7M13 11l3 3-3 3',
  extract: 'M6 3h9l4 4v5M6 3v18h6M14 18h7M18 15l3 3-3 3',
  split: 'M8 4H4v16h4M16 4h4v16h-4M12 3v3M12 10v4M12 18v3',
  merge: 'M4 4h7v7H4zM13 13h7v7h-7zM15 5h4v4M9 19H5v-4',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  ocr: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9h8M12 9v7',
  summary: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3',
  txt: 'M6 3h9l4 4v14H6zM9 11h7M9 14h7M9 17h4',
  png: 'M6 3h9l4 4v14H6zM8 18l3-4 2 2 2-3 3 5',
  bookmark: 'M6 3h12v18l-6-5-6 5z',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21',
  thumbs: 'M5 3h6v8H5zM13 3h6v8h-6zM5 13h6v8H5zM13 13h6v8h-6z',
  outline: 'M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11',
  comments: 'M4 5h16v11H11l-5 4v-4H4zM8 9h8M8 12h5',
  zoomIn: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21M8 10.5h5M10.5 8v5',
  zoomOut: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21M8 10.5h5',
  fitWidth: 'M3 5v14M21 5v14M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3',
  fitPage: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M9 8h6v8H9z',
  moon: 'M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10z',
  twoUp: 'M3 5h8v14H3zM13 5h8v14h-8z',
  fullscreen: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  rotateView: 'M12 4a8 8 0 1 0 8 8M20 4v5h-5M9 9h6v6H9z',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  palette: 'M12 3a9 9 0 1 0 0 18 1.6 1.6 0 0 0 1.2-2.7 1.6 1.6 0 0 1 1.2-2.7H17a4 4 0 0 0 4-4 9 9 0 0 0-9-9.3z',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6zM12 15v2',
  unlock: 'M7 11V8a5 5 0 0 1 9.5-2M6 11h12v9H6zM12 15v2',
};

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PATHS[name] ?? '');
  svg.append(path);
  return svg;
}

/** el('button', {class: 'x', onclick}, 'texto', filho) — texto nunca é interpretado como HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'style') node.style.cssText = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

let toastTimer;
export function toast(message, { error = false } = {}) {
  const box = document.getElementById('toast');
  box.textContent = message;
  box.className = `show${error ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.className = ''), error ? 6000 : 3000);
}

export function setStatus(message) {
  document.getElementById('status').textContent = message;
}

/**
 * Abre um diálogo. `buttons`: [{ label, value, class }]. Resolve com o value escolhido
 * (null se cancelado). `content` pode ser nós ou textos.
 */
export function dialog({ title, content = [], buttons, onOpen, validate }) {
  const box = document.getElementById('dialog');
  if (box.open) box.close();
  return new Promise((resolve) => {
    const list = buttons ?? [
      { label: 'Cancelar', value: null },
      { label: 'OK', value: true, class: 'primary' },
    ];
    let result = null;
    // A escolha vale assim que o botão é usado; o evento "close" só cobre o Esc e fechamentos do sistema.
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const finish = (value) => {
      result = value;
      settle(value);
      box.close();
    };
    const form = el(
      'form',
      {
        onsubmit: (event) => {
          event.preventDefault();
          const main = list.find((b) => b.class === 'primary') ?? list.at(-1);
          if (!validate || validate()) finish(main.value);
        },
      },
      el('h2', {}, title),
      el('div', { class: 'content' }, [content].flat().map((c) => (typeof c === 'string' ? el('p', {}, c) : c))),
      el(
        'footer',
        {},
        list.map((b) =>
          el('button', {
            type: b.class === 'primary' ? 'submit' : 'button',
            class: b.class,
            onclick: b.class === 'primary' ? undefined : () => finish(b.value),
          }, b.label),
        ),
      ),
    );
    box.replaceChildren(form);
    box.addEventListener('close', () => settle(result), { once: true });
    box.showModal();
    onOpen?.(form, finish);
  });
}

export const confirmDialog = (title, message, yes = 'Sim', no = 'Cancelar') =>
  dialog({
    title,
    content: message,
    buttons: [
      { label: no, value: false },
      { label: yes, value: true, class: 'primary' },
    ],
  });

export async function promptDialog(title, label, value = '', props = {}) {
  const input = el('input', { type: 'text', value, ...props });
  const ok = await dialog({
    title,
    content: el('label', { class: 'field' }, label, input),
    onOpen: () => {
      input.focus();
      input.select?.();
    },
  });
  return ok ? input.value : null;
}

/** Diálogo de progresso com cancelamento. */
export function progressDialog(title) {
  const bar = el('progress', { class: 'progress', max: 1, value: 0 });
  const text = el('p', {}, 'Preparando…');
  let cancelled = false;
  const closed = dialog({ title, content: [text, bar], buttons: [{ label: 'Cancelar', value: false }] });
  let done = false;
  closed.then(() => {
    if (!done) cancelled = true;
  });
  return {
    update(fraction, message) {
      bar.value = fraction;
      if (message) text.textContent = message;
    },
    get cancelled() {
      return cancelled;
    },
    close() {
      done = true;
      const box = document.getElementById('dialog');
      if (box.contains(bar) && box.open) box.close();
    },
  };
}

/** Painel flutuante ancorado num ponto da tela. */
export function showPopup(x, y, ...content) {
  const popup = document.getElementById('popup');
  popup.replaceChildren(...content.flat().filter(Boolean));
  popup.hidden = false;
  const { width, height } = popup.getBoundingClientRect();
  popup.style.left = `${Math.max(8, Math.min(x - width / 2, innerWidth - width - 8))}px`;
  popup.style.top = `${y + 10 + height > innerHeight ? Math.max(8, y - height - 24) : y + 10}px`;
}

export function hidePopup() {
  const popup = document.getElementById('popup');
  if (popup.hidden) return false;
  popup.dispatchEvent(new CustomEvent('hide'));
  popup.hidden = true;
  popup.replaceChildren();
  return true;
}
