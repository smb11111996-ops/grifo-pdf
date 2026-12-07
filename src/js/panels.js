// Painéis laterais: miniaturas, sumário/marcadores, comentários e busca.
import { TEXT_MARKUPS, annotBounds } from './geometry.js';
import { TYPE_NAMES, prefs } from './prefs.js';
import { searchDocument } from './search.js';
import { store } from './store.js';
import { el, icon, promptDialog, toast } from './ui.js';

const TITLES = { thumbs: 'Páginas', outline: 'Sumário e marcadores', comments: 'Anotações', search: 'Buscar' };

export function createPanels({ viewer, tools, onExportSummary }) {
  const sidebar = document.getElementById('sidebar');
  const rail = document.getElementById('rail');
  const title = el('span');
  const body = el('div', { class: 'body' });
  sidebar.append(
    el('header', {}, title, el('button', { class: 'flat', title: 'Fechar painel', onclick: () => show(null) }, icon('close'))),
    body,
  );
  const buttons = Object.fromEntries(
    Object.entries(TITLES).map(([name, label]) => [
      name,
      el('button', { class: 'flat', title: label, 'aria-label': label, 'aria-pressed': 'false', onclick: () => show(current === name ? null : name) }, icon(name)),
    ]),
  );
  rail.append(...Object.values(buttons));

  let current = null;
  let thumbObserver = null;
  let filter = 'all';
  const search = { query: '', results: [], index: -1, abort: null };

  function show(name) {
    current = name;
    sidebar.hidden = !name;
    for (const [key, button] of Object.entries(buttons)) button.setAttribute('aria-pressed', String(key === name));
    if (name) title.textContent = TITLES[name];
    render();
  }

  function render() {
    thumbObserver?.disconnect();
    body.replaceChildren();
    if (!current || !viewer.pdf) return;
    ({ thumbs: renderThumbs, outline: renderOutline, comments: renderComments, search: renderSearch })[current]();
  }

  // ---------------------------------------------------------- miniaturas

  function renderThumbs() {
    const pdf = viewer.pdf;
    thumbObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          thumbObserver.unobserve(entry.target);
          paintThumb(pdf, Number(entry.target.dataset.index), entry.target.querySelector('canvas'), 150);
        }
      },
      { root: body, rootMargin: '300px' },
    );
    for (let i = 0; i < pdf.numPages; i += 1) {
      const view = viewer.pages[i]?.proxy.getViewport({ scale: 1 });
      const canvas = el('canvas', { width: 150, height: view ? Math.round((150 * view.height) / view.width) : 212 });
      const node = el('button', { class: 'thumb', dataset: { index: i }, onclick: () => viewer.scrollTo(i) }, canvas, el('span', {}, String(i + 1)));
      body.append(node);
      thumbObserver.observe(node);
    }
    markCurrent(viewer.currentIndex());
  }

  function markCurrent(index) {
    if (current !== 'thumbs') return;
    for (const node of body.querySelectorAll('.thumb')) {
      const active = Number(node.dataset.index) === index;
      node.classList.toggle('current', active);
      if (active) node.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---------------------------------------------------------- sumário

  async function destinationIndex(dest) {
    const explicit = typeof dest === 'string' ? await viewer.pdf.getDestination(dest) : dest;
    if (!explicit) return null;
    const [ref] = explicit;
    return typeof ref === 'number' ? ref : viewer.pdf.getPageIndex(ref);
  }

  async function goToDestination(dest) {
    try {
      const index = await destinationIndex(dest);
      if (index !== null) viewer.scrollTo(index);
    } catch {
      toast('Este item aponta para uma página que não existe mais.', { error: true });
    }
  }

  async function addBookmark() {
    const page = viewer.currentIndex();
    const name = await promptDialog('Novo marcador', `Nome do marcador da página ${page + 1}`, `Página ${page + 1}`);
    if (!name) return;
    store.apply((s) => {
      s.bookmarks = [...s.bookmarks, { page, title: name }].sort((a, b) => a.page - b.page);
    });
    if (current !== 'outline') show('outline');
  }

  async function renderOutline() {
    const mine = el(
      'div',
      {},
      store.state.bookmarks.map((mark, i) =>
        el(
          'div',
          { class: 'bookmark' },
          el('button', { class: 'outline-item', onclick: () => viewer.scrollTo(mark.page) }, `${mark.title} · p. ${mark.page + 1}`),
          el('button', { class: 'flat', title: 'Remover marcador', onclick: () => store.apply((s) => s.bookmarks.splice(i, 1)) }, icon('close')),
        ),
      ),
    );
    const chapters = el('div');
    body.append(
      el('button', { onclick: addBookmark }, 'Marcar página atual'),
      el('div', { class: 'sidebar-title' }, 'Meus marcadores'),
      store.state.bookmarks.length ? mine : el('div', { class: 'empty' }, 'Nenhum marcador ainda.'),
      el('div', { class: 'sidebar-title' }, 'Sumário do documento'),
      chapters,
    );
    const pdf = viewer.pdf;
    const outline = await pdf.getOutline();
    if (pdf !== viewer.pdf) return;
    if (!outline?.length) return chapters.append(el('div', { class: 'empty' }, 'Este PDF não tem sumário.'));
    const build = (items, root) =>
      el(
        'ul',
        { class: `outline-list${root ? ' root' : ''}` },
        items.map((item) =>
          el(
            'li',
            {},
            el('button', { class: 'outline-item', onclick: () => (item.url ? null : goToDestination(item.dest)) }, item.title),
            item.items?.length ? build(item.items, false) : null,
          ),
        ),
      );
    chapters.append(build(outline, true));
  }

  // ---------------------------------------------------------- anotações

  const matches = (a) => {
    if (filter === 'all') return true;
    if (filter === 'commented') return !!a.text || !!a.replies?.length;
    if (filter.startsWith('color:')) return a.type === 'highlight' && a.color === filter.slice(6);
    return a.type === filter;
  };

  function renderComments() {
    const select = el(
      'select',
      {
        'aria-label': 'Filtrar anotações',
        onchange: () => {
          filter = select.value;
          render();
        },
      },
      el('option', { value: 'all' }, 'Todas'),
      el('option', { value: 'commented' }, 'Com comentário'),
      prefs.labels.map((l) => el('option', { value: `color:${l.color}` }, `Grifos: ${l.name}`)),
      [...new Set(store.state.annots.map((a) => a.type))].map((type) => el('option', { value: type }, TYPE_NAMES[type] ?? type)),
    );
    select.value = filter;
    body.append(el('div', { class: 'row', style: 'margin-bottom:10px' }, select, el('button', { onclick: onExportSummary }, 'Exportar resumo')));

    const top = (a) => annotBounds(a)[3];
    const list = store.state.annots.filter(matches).sort((a, b) => a.page - b.page || top(b) - top(a));
    if (!list.length) {
      body.append(el('div', { class: 'empty' }, store.state.annots.length ? 'Nada com esse filtro.' : 'Selecione um texto para grifar ou comentar.'));
      return;
    }
    let page = -1;
    for (const a of list) {
      if (a.page !== page) {
        page = a.page;
        body.append(el('div', { class: 'sidebar-title' }, `Página ${page + 1}`));
      }
      const label = TEXT_MARKUPS.includes(a.type) ? prefs.labelFor(a.color) : '';
      body.append(
        el(
          'div',
          {
            class: `comment${viewer.selected === a.id ? ' selected' : ''}`,
            style: `--mark:${a.color}`,
            tabIndex: 0,
            dataset: { id: a.id },
            onclick: () => open(a),
            onkeydown: (e) => e.key === 'Enter' && open(a),
          },
          el('div', { class: 'meta' }, el('span', {}, [TYPE_NAMES[a.type], label].filter(Boolean).join(' · ')), el('span', {}, a.author)),
          a.quoted ? el('q', {}, a.quoted.length > 220 ? `${a.quoted.slice(0, 220)}…` : a.quoted) : null,
          a.text ? el('p', {}, a.text) : a.label ? el('p', {}, a.label) : null,
          (a.replies ?? []).map((r) => el('div', { class: 'reply' }, `${r.author}: ${r.text}`)),
        ),
      );
    }
  }

  function open(a) {
    const bounds = annotBounds(a);
    viewer.scrollTo(a.page, [bounds[0], bounds[3]]);
    tools.setTool('select');
    const page = viewer.pages[a.page];
    const [x, y] = viewer.toClient(page, [(bounds[0] + bounds[2]) / 2, bounds[1]]);
    tools.openAnnot(a.id, x, y);
  }

  function markSelected() {
    if (current !== 'comments') return;
    for (const node of body.querySelectorAll('.comment')) {
      const active = node.dataset.id === viewer.selected;
      node.classList.toggle('selected', active);
      if (active) node.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---------------------------------------------------------- busca

  function paintMarks() {
    viewer.searchMarks = new Map();
    search.results.forEach((result, i) => {
      const list = viewer.searchMarks.get(result.page) ?? [];
      list.push(...result.quads.map((quad) => ({ quad, current: i === search.index })));
      viewer.searchMarks.set(result.page, list);
    });
    for (const page of viewer.pages) viewer.drawSearch(page.index);
  }

  function goTo(index) {
    if (!search.results.length) return;
    search.index = (index + search.results.length) % search.results.length;
    const result = search.results[search.index];
    paintMarks();
    const quad = result.quads[0];
    viewer.scrollTo(result.page, quad ? [quad[0], quad[1]] : undefined);
    for (const [i, node] of [...body.querySelectorAll('.result')].entries()) {
      node.classList.toggle('current', i === search.index);
      if (i === search.index) node.scrollIntoView({ block: 'nearest' });
    }
  }

  async function run(query) {
    search.abort?.abort();
    const abort = (search.abort = new AbortController());
    search.query = query;
    search.results = [];
    search.index = -1;
    paintMarks();
    if (!query.trim()) return render();
    const results = await searchDocument(viewer.pdf, query, { signal: abort.signal });
    if (abort.signal.aborted) return;
    search.results = results;
    render();
    goTo(0);
  }

  function highlightAll() {
    if (!search.results.length) return;
    const style = prefs.style('highlight');
    store.add(
      ...search.results
        .filter((r) => r.quads.length)
        .map((r) => ({ type: 'highlight', page: r.page, quads: r.quads, quoted: r.match, color: style.color, opacity: prefs.intensityFor(style.color) })),
    );
    toast(`${search.results.length} ocorrência(s) grifada(s)`);
  }

  function renderSearch() {
    const input = el('input', { type: 'search', value: search.query, placeholder: 'Palavra ou frase', 'aria-label': 'Buscar no documento' });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (input.value === search.query && search.results.length) goTo(search.index + (event.shiftKey ? -1 : 1));
      else run(input.value);
    });
    const count = search.results.length;
    body.append(
      el('div', { class: 'row' }, input, el('button', { onclick: () => run(input.value), title: 'Buscar' }, icon('search'))),
      el(
        'div',
        { class: 'row', style: 'margin:8px 0' },
        el('button', { disabled: !count, onclick: () => goTo(search.index - 1) }, 'Anterior'),
        el('button', { disabled: !count, onclick: () => goTo(search.index + 1) }, 'Próxima'),
        el('button', { disabled: !count, onclick: highlightAll }, 'Grifar todas'),
      ),
      el('div', { class: 'sidebar-title' }, search.query ? `${count} resultado(s)` : 'Maiúsculas e acentos são ignorados'),
      ...search.results.slice(0, 300).map((r, i) =>
        el(
          'button',
          { class: `result${i === search.index ? ' current' : ''}`, onclick: () => goTo(i) },
          el('small', {}, `Página ${r.page + 1}`),
          r.before,
          el('mark', {}, r.match),
          r.after,
        ),
      ),
    );
    if (search.query && !count) body.append(el('div', { class: 'empty' }, 'Nada encontrado. Se o PDF for digitalizado, use o OCR na aba Ferramentas.'));
    input.focus();
  }

  function resetSearch() {
    search.abort?.abort();
    Object.assign(search, { query: '', results: [], index: -1 });
    viewer.searchMarks = new Map();
    for (const page of viewer.pages) viewer.drawSearch(page.index);
  }

  return {
    show,
    refresh() {
      if (current && current !== 'thumbs' && current !== 'search') {
        const scroll = body.scrollTop;
        render();
        body.scrollTop = scroll;
      }
    },
    /** Documento recarregado: miniaturas e busca precisam ser refeitas. */
    reset() {
      resetSearch();
      render();
    },
    markCurrent,
    markSelected,
    addBookmark,
    goToDestination,
    get current() {
      return current;
    },
  };
}

export async function paintThumb(pdf, index, canvas, width) {
  try {
    const page = await pdf.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (width * 1.5) / base.width });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
  } catch (error) {
    if (error?.name !== 'RenderingCancelledException') console.warn('Miniatura não desenhada', error?.message);
  }
}
