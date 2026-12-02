// Janela "Organizar páginas": selecionar, arrastar, girar, excluir, inserir e extrair.
import { rasterizeText } from './lib.js';
import { deletePages, extractToFile, insertBlankPage, insertFiles, reorderPages, rotatePages } from './pageops.js';
import { paintThumb } from './panels.js';
import { store } from './store.js';
import { el, icon, toast } from './ui.js';

export function createOrganizer({ viewer, whenReloaded }) {
  const grid = el('div', { class: 'organizer' });
  const info = el('span', { style: 'margin-right:auto;align-self:center' });
  const selected = new Set();
  let anchor = 0;
  let busy = false;

  const chosen = () => [...selected].sort((a, b) => a - b);
  const afterSelection = () => (selected.size ? Math.max(...selected) + 1 : viewer.count);

  async function run(operation) {
    if (busy) return;
    busy = true;
    try {
      const version = store.version;
      await operation();
      if (store.version !== version) await whenReloaded();
      refresh();
    } catch (error) {
      console.error(error);
      toast(`Não foi possível concluir: ${error.message}`, { error: true });
    } finally {
      busy = false;
    }
  }

  const needSelection = (operation) => () => {
    if (!selected.size) return toast('Selecione uma ou mais páginas primeiro.');
    run(operation);
  };

  const action = (name, label, onclick) => el('button', { type: 'button', class: 'flat', onclick }, icon(name), label);

  const box = el(
    'dialog',
    { id: 'organizer' },
    el(
      'form',
      { method: 'dialog' },
      el('h2', {}, 'Organizar páginas'),
      el(
        'div',
        { class: 'row', style: 'padding:8px 14px' },
        action('rotateL', 'Girar à esquerda', needSelection(() => rotatePages(chosen(), -90))),
        action('rotateR', 'Girar à direita', needSelection(() => rotatePages(chosen(), 90))),
        action('trash', 'Excluir', needSelection(async () => {
          if (await deletePages(chosen(), viewer.count)) selected.clear();
        })),
        action('blank', 'Página em branco', () =>
          run(async () => {
            const at = afterSelection();
            const view = viewer.pages[Math.min(at, viewer.count - 1)].proxy.getViewport({ scale: 1 });
            await insertBlankPage(at, [view.width, view.height]);
            selected.clear();
          }),
        ),
        action('insert', 'Inserir PDF', () => run(async () => {
          await insertFiles(afterSelection());
          selected.clear();
        })),
        action('extract', 'Extrair', needSelection(() => extractToFile(chosen(), rasterizeText))),
        action('undo', 'Desfazer', () => run(async () => {
          store.undo();
          selected.clear();
        })),
      ),
      el('div', { class: 'content' }, grid),
      el('footer', {}, info, el('button', { class: 'primary' }, 'Concluir')),
    ),
  );
  document.body.append(box);

  function updateSelection() {
    for (const card of grid.children) card.classList.toggle('selected', selected.has(Number(card.dataset.index)));
    info.textContent = selected.size ? `${selected.size} selecionada(s)` : 'Clique para selecionar; arraste para mudar a ordem.';
  }

  function click(index, event) {
    if (event.shiftKey) {
      for (let i = Math.min(anchor, index); i <= Math.max(anchor, index); i += 1) selected.add(i);
    } else {
      if (selected.has(index)) selected.delete(index);
      else selected.add(index);
      anchor = index;
    }
    updateSelection();
  }

  function drop(target) {
    const moving = chosen();
    if (!moving.length || moving.includes(target)) return;
    const rest = Array.from({ length: viewer.count }, (_, i) => i).filter((i) => !selected.has(i));
    const at = target >= viewer.count ? rest.length : rest.indexOf(target);
    rest.splice(at, 0, ...moving);
    run(async () => {
      await reorderPages(rest);
      selected.clear();
    });
  }

  function refresh() {
    const pdf = viewer.pdf;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          paintThumb(pdf, Number(entry.target.dataset.index), entry.target.querySelector('canvas'), 126);
        }
      },
      { rootMargin: '200px' },
    );
    const cards = Array.from({ length: viewer.count }, (_, index) => {
      const card = el(
        'div',
        {
          class: 'card-page',
          draggable: true,
          tabIndex: 0,
          role: 'button',
          dataset: { index },
          onclick: (event) => click(index, event),
          onkeydown: (event) => (event.key === ' ' || event.key === 'Enter') && (event.preventDefault(), click(index, event)),
          ondragstart: (event) => {
            if (!selected.has(index)) {
              selected.clear();
              selected.add(index);
              updateSelection();
            }
            event.dataTransfer.setData('text/x-grifo-page', String(index));
          },
          ondragover: (event) => {
            event.preventDefault();
            card.classList.add('drop');
          },
          ondragleave: () => card.classList.remove('drop'),
          ondrop: (event) => {
            event.preventDefault();
            event.stopPropagation();
            card.classList.remove('drop');
            drop(index);
          },
        },
        el('canvas', { width: 126, height: 170 }),
        el('span', {}, String(index + 1)),
      );
      return card;
    });
    grid.replaceChildren(...cards);
    for (const card of cards) observer.observe(card);
    for (const i of selected) if (i >= viewer.count) selected.delete(i);
    updateSelection();
  }

  grid.addEventListener('dragover', (event) => event.preventDefault());
  grid.addEventListener('drop', (event) => {
    event.preventDefault();
    drop(viewer.count);
  });

  return {
    open() {
      selected.clear();
      box.showModal();
      refresh();
    },
  };
}
