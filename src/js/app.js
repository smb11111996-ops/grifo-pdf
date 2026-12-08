// Controlador principal: liga documento, visualizador, ferramentas, painéis e barras.
import { io, openPdf, rasterizeText } from './lib.js';
import { VERSAO_IPAD } from './build-flags.js';
import { platform } from './platform.js';
import { createOrganizer } from './organize.js';
import { runOcr } from './ocr.js';
import { exportImages, exportSummary, exportText, printDocument } from './exporting.js';
import { createPanels } from './panels.js';
import { deletePages, extractToFile, insertBlankPage, insertFiles, rotatePages, splitEvery } from './pageops.js';
import { INK_COLORS, prefs } from './prefs.js';
import { colorControls, freehandControls } from './colors.js';
import { keepSaved, libraryId, listSaved, loadPdf, removePdf, savePdf } from './library.js';
import { STAMPS, createTools } from './tools.js';
import { store } from './store.js';
import { Viewer } from './viewer.js';
import { confirmDialog, dialog, el, hidePopup, icon, promptDialog, setStatus, toast } from './ui.js';

// Modo iPad: versão para iPad, tela de toque grossa ou ?ipad=1 para testar no computador.
const IPAD = VERSAO_IPAD || new URLSearchParams(location.search).has('ipad') || (navigator.maxTouchPoints > 1 && matchMedia('(pointer: coarse)').matches);
document.body.classList.toggle('ipad', IPAD);

const $ = (id) => document.getElementById(id);
const basename = (p) => p.split(/[\\/]/).pop();
const stem = () => (store.doc?.name ?? 'documento').replace(/\.pdf$/i, '');
const fail = (error) => {
  console.error(error);
  toast(error?.message || String(error), { error: true });
};
// Chama a ação na hora do toque: o Safari do iPad só abre o seletor de arquivo dentro do gesto do usuário.
const guard = (fn) => (...args) => {
  try {
    Promise.resolve(fn(...args)).catch(fail);
  } catch (error) {
    fail(error);
  }
};
const pageOp = (fn) => async () => {
  if (store.state) await fn();
};

const viewer = new Viewer($('viewer'), $('pages'));
const ribbonButtons = new Map();
const tabButtons = new Map();
const quick = {};
let reloading = null;
let recoveryTimer = null;
let firstLoad = true;
let currentTab = 'Início';

const tools = createTools(viewer, {
  onToolChange: (name) => {
    for (const [t, button] of ribbonButtons) button.setAttribute('aria-pressed', String(t === name));
  },
  onPenOnlyChange: (on) => quick.penOnly?.setAttribute('aria-pressed', String(on)),
});
const setTool = (name) => tools.setTool(name);
const panels = createPanels({ viewer, tools, onExportSummary: guard(() => exportSummary(viewer)) });
const organizer = createOrganizer({ viewer, whenReloaded: () => reloading ?? Promise.resolve() });

const undo = () => store.canUndo && store.undo();
const redo = () => store.canRedo && store.redo();

// ---------------------------------------------------------- documento

async function showDocument() {
  const { base, lifted } = store.state;
  const pdf = await openPdf(await io.displayBytes(base, lifted));
  viewer.annots = store.state.annots;
  // Mostra o visualizador antes de medi-lo, senão o "ajustar à largura" lê largura zero.
  updateChrome();
  await viewer.setDocument(pdf);
  panels.reset();
  $('pages').classList.toggle('two-up', prefs.twoUp);
  $('pages').classList.toggle('night', prefs.night);
  if (firstLoad) {
    firstLoad = false;
    viewer.fit('width', prefs.twoUp);
  }
  updateChrome();
}

/** Recarrega a exibição depois de trocar o arquivo base (páginas). Execuções são sequenciais. */
function queueReload() {
  reloading = (reloading ?? Promise.resolve()).then(showDocument).catch(fail);
}

function updateChrome() {
  const open = !!store.state;
  document.body.classList.toggle('no-doc', !open);
  $('docname').textContent = open ? `${store.doc.name}${store.dirty ? ' • não salvo' : ''}` : '';
  $('page-count').textContent = String(viewer.count);
  quick.undo.disabled = !open || !store.canUndo;
  quick.redo.disabled = !open || !store.canRedo;
  quick.save.disabled = !open;
  document.title = open ? `${store.doc.name} — Grifo PDF` : 'Grifo PDF';
  platform.setDirty(open && store.dirty);
}

function scheduleRecovery() {
  if (!platform.desktop) return;
  clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(async () => {
    if (!store.state || !store.dirty || !store.doc.path) return;
    try {
      const bytes = await io.exportBytes(store.state.base, store.state, { rasterizeText });
      await platform.recoverySave(store.doc.path, bytes);
    } catch (error) {
      console.warn('Cópia de recuperação falhou', error);
    }
  }, 15000);
}

/** Salva no app: substitui a versão anterior deste PDF (no iPad não cria arquivo novo no Arquivos). */
async function saveInLibrary() {
  if (!store.dirty && store.doc.libId) {
    toast('Nada novo para salvar.');
    return true;
  }
  setStatus('Salvando…');
  try {
    const version = store.version;
    const bytes = await io.exportBytes(store.state.base, store.state, { rasterizeText });
    const id = store.doc.libId ?? libraryId(store.doc.name, store.state.base);
    await savePdf(id, store.doc.name, bytes);
    store.doc = { ...store.doc, libId: id };
    store.markSaved(version);
    setStatus(`Salvo no app às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
    toast('Salvo. A versão anterior deste PDF foi substituída.');
    return true;
  } catch (error) {
    setStatus('');
    fail(new Error(`Não foi possível salvar no app: ${error.message}. Use Enviar cópia para guardar no Arquivos.`));
    return false;
  }
}

/** Enviar cópia (iPad): manda uma cópia ao app Arquivos. O PDF salvo no app não muda. */
async function sendCopy() {
  setStatus('Preparando cópia…');
  try {
    const bytes = await io.exportBytes(store.state.base, store.state, { rasterizeText });
    await platform.writeFile(`${stem()}.pdf`, bytes);
    setStatus('Cópia pronta para enviar');
    return true;
  } catch (error) {
    setStatus('');
    fail(new Error(`Não foi possível enviar a cópia: ${error.message}`));
    return false;
  }
}

async function save({ as = false } = {}) {
  if (!store.state) return false;
  if (IPAD) return as ? sendCopy() : saveInLibrary();
  let path = store.doc.path;
  if (as || !path) {
    path = await platform.saveDialog({ defaultPath: path ?? `${stem()}.pdf`, name: 'PDF', extensions: ['pdf'] });
    if (!path) return false;
  } else if (!store.dirty) {
    toast('Nada novo para salvar.');
    return true;
  }
  setStatus('Salvando…');
  try {
    const version = store.version;
    const bytes = await io.exportBytes(store.state.base, store.state, { rasterizeText });
    await platform.writeFile(path, bytes);
    store.doc = { ...store.doc, name: basename(path), path };
    store.markSaved(version);
    await platform.recoveryClear(path);
    setStatus(`Salvo em ${basename(path)}`);
    toast('PDF salvo.');
    return true;
  } catch (error) {
    setStatus('');
    fail(new Error(`Não foi possível salvar: ${error.message}`));
    return false;
  }
}

/** Pergunta antes de trocar de documento. Devolve false se a pessoa cancelar. */
async function canDiscardChanges() {
  if (!store.state || !store.dirty) return true;
  const choice = await dialog({
    title: 'Salvar alterações?',
    content: 'Há alterações neste PDF que ainda não foram salvas.',
    buttons: [
      { label: 'Cancelar', value: 'cancel' },
      { label: 'Não salvar', value: 'discard' },
      { label: 'Salvar', value: 'save', class: 'primary' },
    ],
  });
  if (choice === 'save') return save();
  if (choice === 'discard') {
    if (store.doc.path) await platform.recoveryClear(store.doc.path);
    return true;
  }
  return false;
}

async function loadDocument(file) {
  let bytes = file.data;
  let restored = false;
  if (file.path) {
    const recovered = await platform.recoveryLoad(file.path);
    if (recovered) {
      const yes = await confirmDialog(
        'Recuperar alterações?',
        'Este PDF tem alterações que não foram salvas da última vez (o programa fechou antes). Quer recuperá-las?',
        'Recuperar',
        'Descartar',
      );
      if (yes) {
        bytes = recovered;
        restored = true;
      } else await platform.recoveryClear(file.path);
    }
  }
  let parsed;
  try {
    parsed = await io.open(bytes);
  } catch (error) {
    const encrypted = /encrypt/i.test(`${error?.name} ${error?.message}`);
    throw new Error(
      encrypted
        ? 'Este PDF é protegido por senha ou criptografia e ainda não pode ser aberto para edição.'
        : `Não foi possível abrir o arquivo: ${error?.message ?? error}`,
    );
  }
  store.open(
    { name: file.name, path: file.path ?? null, libId: file.libId ?? null },
    { base: bytes, annots: parsed.annots, lifted: parsed.lifted, bookmarks: parsed.bookmarks },
    { dirty: restored },
  );
  firstLoad = true;
  if (IPAD) setZoomLock(true); // cada PDF abre com o zoom travado
  await showDocument();
  // No iPad o PDF abre em tela cheia; os painéis só abrem quando você pedir.
  if (!panels.current && !IPAD) panels.show('thumbs');
  if (file.path) platform.opened(file.path);
  setStatus(`${parsed.pageCount} página(s)`);
  if (restored) toast('Alterações recuperadas. Salve para mantê-las.');
}

async function openFile() {
  const [file] = await platform.openDialog({});
  if (!file || !(await canDiscardChanges())) return;
  if (IPAD) {
    // Se este PDF já foi salvo no app, oferece a versão salva (com os grifos e comentários).
    file.libId = libraryId(file.name, file.data);
    const saved = (await listSaved()).find((item) => item.id === file.libId);
    if (saved) {
      const choice = await dialog({
        title: 'Este PDF já foi salvo no app',
        content:
          'Há uma versão salva deste PDF, com os grifos e comentários. Se abrir o arquivo original, o próximo Salvar substitui a versão salva.',
        buttons: [
          { label: 'Cancelar', value: 'cancel' },
          { label: 'Abrir o arquivo', value: 'file' },
          { label: 'Abrir a salva', value: 'saved', class: 'primary' },
        ],
      });
      if (choice === 'cancel') return;
      if (choice === 'saved') {
        const bytes = await loadPdf(saved.id);
        await loadDocument({ name: file.name, path: null, data: bytes, libId: saved.id });
        return;
      }
    }
  }
  await loadDocument(file);
}

/** Abre um PDF salvo no app (iPad). */
async function openSaved(item) {
  if (!(await canDiscardChanges())) return;
  const bytes = await loadPdf(item.id);
  await loadDocument({ name: item.name, path: null, data: bytes, libId: item.id });
}

async function removeSaved(item, after) {
  const yes = await confirmDialog(
    'Apagar este PDF salvo?',
    `"${item.name}" será apagado do app. O arquivo original no app Arquivos não é afetado. Não dá para desfazer.`,
    'Apagar',
    'Cancelar',
  );
  if (!yes) return;
  await removePdf(item.id);
  toast('PDF salvo apagado.');
  await after?.();
}

/** Uma linha da lista de PDFs salvos: abre a versão salva ou apaga. */
function savedRow(item, after) {
  const when = new Date(item.updated).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  return el(
    'div',
    { class: 'saved-row' },
    el(
      'button',
      {
        class: 'saved-open',
        title: 'Abrir esta versão salva',
        onclick: guard(() => {
          document.getElementById('dialog')?.close();
          return openSaved(item);
        }),
      },
      item.name,
      el('small', {}, ` · ${when}`),
    ),
    el(
      'button',
      {
        class: 'flat danger',
        title: 'Apagar este PDF salvo',
        'aria-label': 'Apagar este PDF salvo',
        onclick: guard(() => {
          document.getElementById('dialog')?.close();
          return removeSaved(item, after);
        }),
      },
      icon('trash'),
    ),
  );
}

/** Lista dos PDFs salvos no iPad, na tela inicial. */
async function renderSavedList(container) {
  const saved = await listSaved();
  container.replaceChildren(
    ...(saved.length
      ? [el('small', {}, 'Salvos neste iPad'), ...saved.slice(0, 10).map((item) => savedRow(item, () => renderSavedList(container)))]
      : []),
  );
}

/** Janela com os PDFs salvos no iPad (botão PDFs salvos). */
async function openLibrary() {
  const saved = await listSaved();
  if (!saved.length) {
    toast('Nenhum PDF salvo neste iPad ainda. Use Salvar para guardar o PDF editado.');
    return;
  }
  await dialog({
    title: 'PDFs salvos neste iPad',
    content: [
      el('p', {}, 'Salvar substitui a versão anterior do mesmo PDF. Os arquivos originais do app Arquivos não mudam.'),
      el('div', { class: 'color-list' }, saved.map((item) => savedRow(item, openLibrary))),
    ],
    buttons: [{ label: 'Fechar', value: null, class: 'primary' }],
  });
}

async function openRecent(path) {
  if (!(await canDiscardChanges())) return;
  const file = await platform.openPath(path);
  if (file) await loadDocument(file);
}

async function openDropped(file) {
  if (!(await canDiscardChanges())) return;
  const path = platform.pathForFile?.(file) || null;
  if (path) await platform.authorizePath(path);
  await loadDocument({ name: file.name, path, data: new Uint8Array(await file.arrayBuffer()) });
}

/** Novo arquivo a partir de vários: é salvo logo, e depois aberto. */
async function saveAndOpen(bytes, defaultName) {
  const target = await platform.saveDialog({ defaultPath: defaultName, name: 'PDF', extensions: ['pdf'] });
  if (!target) return;
  await platform.writeFile(target, bytes);
  if (await canDiscardChanges()) await loadDocument({ name: basename(target), path: target, data: bytes });
  else toast(`Arquivo salvo em ${basename(target)}.`);
}

async function combineDocuments() {
  const files = await platform.openDialog({ multi: true });
  if (files.length < 2) return toast('Escolha pelo menos dois PDFs.');
  await saveAndOpen(await io.mergeDocs(files.map((f) => f.data)), 'Combinado.pdf');
}

async function imagesDocument() {
  const files = await platform.openDialog({ images: true, multi: true });
  if (!files.length) return;
  const images = files.map((f) => ({ bytes: f.data, type: /\.jpe?g$/i.test(f.name) ? 'image/jpeg' : 'image/png' }));
  await saveAndOpen(await io.imagesToPdf(images), 'Imagens.pdf');
}

async function splitDocument() {
  const answer = await promptDialog('Dividir PDF', 'Quantas páginas em cada arquivo?', '1', { type: 'number', min: 1 });
  const size = Math.floor(Number(answer));
  if (!size || size < 1) return;
  if (size >= viewer.count) return toast('O PDF já tem menos páginas que isso.');
  await splitEvery(size, viewer.count, rasterizeText);
}

// ---------------------------------------------------------- imagens e assinatura

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const imageSize = (url) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('Imagem inválida ou não suportada.'));
    img.src = url;
  });

async function insertImage() {
  const [file] = await platform.openDialog({ images: true });
  if (!file) return;
  const url = await blobToDataUrl(new Blob([file.data], { type: /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : 'image/png' }));
  tools.setImage({ data: url, ...(await imageSize(url)) });
  setTool('image');
  toast('Clique na página para colocar a imagem.');
}

async function createSignature() {
  const W = 420;
  const H = 150;
  const canvas = el('canvas', { class: 'signature-pad', width: W, height: H });
  const ctx = canvas.getContext('2d');
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#111';
  let last = null;
  let box = null;
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height];
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    last = at(e);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!last) return;
    const p = at(e);
    ctx.beginPath();
    ctx.moveTo(...last);
    ctx.lineTo(...p);
    ctx.stroke();
    last = p;
    box = box
      ? [Math.min(box[0], p[0]), Math.min(box[1], p[1]), Math.max(box[2], p[0]), Math.max(box[3], p[1])]
      : [p[0], p[1], p[0], p[1]];
  });
  const end = () => {
    last = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  const clear = el(
    'button',
    {
      type: 'button',
      onclick: () => {
        ctx.clearRect(0, 0, W, H);
        box = null;
      },
    },
    'Limpar',
  );
  const ok = await dialog({
    title: 'Criar assinatura',
    content: [el('p', {}, 'Desenhe sua assinatura com o mouse ou a caneta.'), canvas, clear],
    buttons: [
      { label: 'Cancelar', value: false },
      { label: 'Usar assinatura', value: true, class: 'primary' },
    ],
    validate: () => {
      if (box) return true;
      toast('Desenhe a assinatura primeiro.', { error: true });
      return false;
    },
  });
  if (!ok) return;
  // Recorta em volta do traço para a assinatura não vir com margem enorme.
  const pad = 6;
  const sx = Math.max(0, Math.floor(box[0] - pad));
  const sy = Math.max(0, Math.floor(box[1] - pad));
  const sw = Math.min(W - sx, Math.ceil(box[2] + pad) - sx);
  const sh = Math.min(H - sy, Math.ceil(box[3] + pad) - sy);
  const crop = document.createElement('canvas');
  crop.width = Math.max(1, sw);
  crop.height = Math.max(1, sh);
  crop.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  prefs.signature = crop.toDataURL('image/png');
  prefs.save('signature');
}

async function armSignature() {
  if (!prefs.signature) await createSignature();
  if (!prefs.signature) return;
  tools.setImage({ data: prefs.signature, ...(await imageSize(prefs.signature)) });
  setTool('signature');
}

// ---------------------------------------------------------- faixa de ferramentas

const toolButton = (name, label, iconName, hint) => {
  const button = el(
    'button',
    { class: 'tool', title: hint ? `${label} (${hint})` : label, onclick: () => setTool(name) },
    icon(iconName),
    label,
  );
  ribbonButtons.set(name, button);
  return button;
};

const action = (label, iconName, onclick, hint) =>
  el('button', { class: 'tool', title: hint ? `${label} (${hint})` : label, onclick: guard(onclick) }, icon(iconName), label);

const sep = () => el('div', { class: 'sep' });

const iconButton = (key, iconName, title, onclick) => {
  quick[key] = el('button', { class: 'flat', title, 'aria-label': title, onclick: guard(onclick) }, icon(iconName));
  return quick[key];
};

// A última marcação escolhida: cores e intensidade da faixa Grifar valem para ela.
let markupTool = 'highlight';
const MARKUP_BUTTONS = {
  highlight: ['Grifar', 'highlight', 'G'],
  underline: ['Sublinhar', 'underline'],
  strikeout: ['Tachar', 'strikeout'],
  squiggly: ['Ondulado', 'squiggly'],
  area: ['Área', 'area'],
};
const markupButton = (name) => {
  const [label, iconName, hint] = MARKUP_BUTTONS[name];
  const button = el(
    'button',
    {
      class: 'tool',
      title: hint ? `${label} (${hint})` : label,
      onclick: guard(() => {
        markupTool = name;
        setTool(name);
        showTab('Grifar');
      }),
    },
    icon(iconName),
    label,
  );
  ribbonButtons.set(name, button);
  return button;
};

// Rabiscar: a última caneta escolhida; cores e espessura valem para ela.
let rabiscoTool = 'pen';
const RABISCO_BUTTONS = { pen: ['Caneta', 'pen', 'P'], marker: ['Marcador', 'highlight'] };
const rabiscoButton = (name) => {
  const [label, iconName, hint] = RABISCO_BUTTONS[name];
  const button = el(
    'button',
    {
      class: 'tool',
      title: hint ? `${label} (${hint})` : label,
      onclick: guard(() => {
        rabiscoTool = name;
        setTool(name);
        showTab('Rabiscar');
      }),
    },
    icon(iconName),
    label,
  );
  ribbonButtons.set(name, button);
  return button;
};

const TABS = {
  Início: () => [
    action('Abrir', 'open', openFile, 'Ctrl+O'),
    action('Salvar', 'save', () => save(), 'Ctrl+S'),
    action(IPAD ? 'Enviar cópia' : 'Salvar como', 'saveAs', () => save({ as: true }), 'Ctrl+Shift+S'),
    ...(IPAD ? [action('PDFs salvos', 'bookmark', () => openLibrary())] : []),
    action('Imprimir', 'print', () => printDocument(viewer), 'Ctrl+P'),
    sep(),
    action('Desfazer', 'undo', undo, 'Ctrl+Z'),
    action('Refazer', 'redo', redo, 'Ctrl+Y'),
    sep(),
    action('Localizar', 'search', () => panels.show('search'), 'Ctrl+F'),
    // No iPad não há barra lateral à esquerda: os painéis ficam nesta faixa.
    ...(IPAD
      ? [
          action('Miniaturas', 'thumbs', () => panels.show('thumbs')),
          action('Sumário', 'outline', () => panels.show('outline')),
          action('Anotações', 'comments', () => panels.show('comments')),
        ]
      : []),
    action('Nova janela', 'plus', () => platform.newWindow()),
    action('Tela cheia', 'fullscreen', () => platform.fullscreen()),
  ],
  Grifar: () => [
    toolButton('select', 'Selecionar', 'select', 'V'),
    toolButton('hand', 'Mão', 'hand', 'H'),
    sep(),
    markupButton('highlight'),
    markupButton('underline'),
    markupButton('strikeout'),
    markupButton('squiggly'),
    markupButton('area'),
    sep(),
    // As cores e a intensidade valem para a marcação escolhida acima.
    ...colorControls({ tool: markupTool, setTool, rerender: () => showTab('Grifar') }),
    sep(),
    toolButton('note', 'Nota', 'note', 'N'),
    toolButton('text', 'Caixa de texto', 'text', 'T'),
    toolButton('cover', 'Ocultar trecho', 'cover'),
  ],
  Rabiscar: () => [
    toolButton('select', 'Selecionar', 'select', 'V'),
    toolButton('hand', 'Mão', 'hand', 'H'),
    sep(),
    rabiscoButton('pen'),
    rabiscoButton('marker'),
    toolButton('inkeraser', 'Borracha', 'eraser'),
    sep(),
    // Cores e espessura valem para a caneta ou o marcador escolhido (ou o último usado).
    ...freehandControls({
      tool: ['pen', 'marker'].includes(tools.tool) ? tools.tool : rabiscoTool,
      setTool,
      rerender: () => showTab('Rabiscar'),
    }),
  ],
  Desenhar: () => [
    toolButton('pen', 'Caneta', 'pen', 'P'),
    toolButton('rect', 'Retângulo', 'rect', 'R'),
    toolButton('ellipse', 'Elipse', 'ellipse'),
    toolButton('line', 'Linha', 'line'),
    toolButton('arrow', 'Seta', 'arrow'),
    toolButton('eraser', 'Apagador', 'eraser', 'E'),
    sep(),
    el(
      'div',
      { class: 'swatches', style: 'padding:0 6px' },
      INK_COLORS.map((color) =>
        el('button', {
          class: 'swatch',
          title: `Cor ${color}`,
          style: `background:${color}`,
          onclick: guard(() => {
            for (const t of ['pen', 'rect', 'ellipse', 'line', 'arrow', 'text', 'note', 'cover']) prefs.setStyle(t, { color });
            toast('Cor aplicada às ferramentas de desenho.');
          }),
        }),
      ),
    ),
    sep(),
    toolButton('stamp', 'Carimbo', 'stamp'),
    el(
      'select',
      {
        title: 'Texto do carimbo',
        'aria-label': 'Texto do carimbo',
        onchange: (event) => {
          tools.stampLabel = event.target.value;
        },
      },
      STAMPS.map((s) => el('option', { value: s, selected: s === tools.stampLabel }, s)),
    ),
    sep(),
    action('Imagem', 'image', insertImage),
    action('Assinatura', 'signature', armSignature),
  ],
  Páginas: () => [
    action('Organizar', 'grid', () => organizer.open()),
    sep(),
    action('Girar à esquerda', 'rotateL', pageOp(() => rotatePages([viewer.currentIndex()], -90))),
    action('Girar à direita', 'rotateR', pageOp(() => rotatePages([viewer.currentIndex()], 90))),
    action('Excluir página', 'trash', pageOp(() => deletePages([viewer.currentIndex()], viewer.count))),
    sep(),
    action(
      'Página em branco',
      'blank',
      pageOp(async () => {
        const at = viewer.currentIndex();
        const size = viewer.pages[at].proxy.getViewport({ scale: 1 });
        await insertBlankPage(at + 1, [size.width, size.height]);
      }),
    ),
    action('Inserir PDF', 'insert', pageOp(() => insertFiles(viewer.currentIndex() + 1))),
    sep(),
    action('Extrair página', 'extract', () => extractToFile([viewer.currentIndex()], rasterizeText)),
    action('Dividir…', 'split', splitDocument),
    sep(),
    action('Combinar PDFs', 'merge', combineDocuments),
    action('Imagens → PDF', 'image', imagesDocument),
  ],
  Ferramentas: () => [
    action('Reconhecer texto (OCR)', 'ocr', () => runOcr(viewer)),
    action('Resumo de estudo', 'summary', () => exportSummary(viewer)),
    action('Texto (.txt)', 'txt', () => exportText(viewer)),
    action('Imagem PNG', 'png', () => exportImages(viewer)),
    sep(),
    action('Marcar página', 'bookmark', () => panels.addBookmark()),
    action('Buscar e grifar', 'search', () => panels.show('search')),
  ],
};

function showTab(name) {
  currentTab = name;
  ribbonButtons.clear();
  for (const [label, button] of tabButtons) button.setAttribute('aria-selected', String(label === name));
  $('ribbon').replaceChildren(...TABS[name]());
  for (const [t, button] of ribbonButtons) button.setAttribute('aria-pressed', String(t === tools.tool));
}

function toggleTwoUp() {
  prefs.twoUp = !prefs.twoUp;
  prefs.save('twoUp');
  $('pages').classList.toggle('two-up', prefs.twoUp);
  quick.twoUp.setAttribute('aria-pressed', String(prefs.twoUp));
  viewer.relayout();
}

/** Cadeado do zoom (iPad): travado, a pinça e a palma não ampliam nem reduzem o PDF. */
function setZoomLock(on) {
  viewer.locked = on;
  quick.zoomLock?.setAttribute('aria-pressed', String(on));
  quick.zoomLock?.replaceChildren(icon(on ? 'lock' : 'unlock'));
  quick.zoomLock?.setAttribute('title', on ? 'Zoom travado (toque para destravar)' : 'Zoom destravado (toque para travar)');
}

function toggleNight() {
  prefs.night = !prefs.night;
  prefs.save('night');
  $('pages').classList.toggle('night', prefs.night);
  quick.night.setAttribute('aria-pressed', String(prefs.night));
}

// ---------------------------------------------------------- montagem da tela

$('quick').replaceChildren(
  iconButton('open', 'open', 'Abrir (Ctrl+O)', openFile),
  iconButton('save', 'save', 'Salvar (Ctrl+S)', () => save()),
  iconButton('undo', 'undo', 'Desfazer (Ctrl+Z)', undo),
  iconButton('redo', 'redo', 'Refazer (Ctrl+Y)', redo),
  iconButton('print', 'print', 'Imprimir (Ctrl+P)', () => printDocument(viewer)),
  iconButton('penOnly', 'pen', 'Só caneta: com ela ligada, o dedo só navega', () => tools.setPenOnly(!tools.penOnly)),
);
quick.penOnly.setAttribute('aria-pressed', String(tools.penOnly));

$('viewtools').replaceChildren(
  iconButton('zoomOut', 'zoomOut', 'Diminuir zoom (Ctrl −)', () => viewer.setScale(viewer.scale / 1.2)),
  iconButton('zoomIn', 'zoomIn', 'Aumentar zoom (Ctrl +)', () => viewer.setScale(viewer.scale * 1.2)),
  iconButton('fitWidth', 'fitWidth', 'Ajustar à largura', () => viewer.fit('width', prefs.twoUp)),
  iconButton('fitPage', 'fitPage', 'Ajustar à página', () => viewer.fit('page', prefs.twoUp)),
  iconButton('twoUp', 'twoUp', 'Duas páginas lado a lado', toggleTwoUp),
  iconButton('night', 'moon', 'Modo noturno', toggleNight),
  iconButton('rotateView', 'rotateView', 'Girar a visualização', () => viewer.rotateView()),
  // No iPad: cadeado do zoom. Começa travado a cada PDF aberto.
  ...(IPAD
    ? [iconButton('zoomLock', 'lock', 'Zoom travado', () => setZoomLock(!viewer.locked))]
    : []),
);
quick.twoUp.setAttribute('aria-pressed', String(prefs.twoUp));
quick.night.setAttribute('aria-pressed', String(prefs.night));
// No iPad, as opções de visualização ficam na barra inferior e deixam o topo livre para o PDF.
if (IPAD) $('statusbar').append($('viewtools'));

for (const name of Object.keys(TABS)) {
  const button = el('button', { role: 'tab', onclick: () => showTab(name) }, name);
  tabButtons.set(name, button);
}
$('tabs').replaceChildren(...tabButtons.values());

$('w-open').onclick = guard(openFile);
$('w-merge').onclick = guard(combineDocuments);
$('w-images').onclick = guard(imagesDocument);

$('page-input').addEventListener('change', (event) => {
  const n = parseInt(event.target.value, 10);
  if (n >= 1 && n <= viewer.count) viewer.scrollTo(n - 1);
  else event.target.value = String(viewer.currentIndex() + 1);
});

// ---------------------------------------------------------- eventos do visualizador

viewer.addEventListener('pagechange', () => {
  if (!store.state) return;
  const index = viewer.currentIndex();
  if (document.activeElement !== $('page-input')) $('page-input').value = String(index + 1);
  panels.markCurrent(index);
});
viewer.addEventListener('scalechange', () => {
  $('zoom-label').textContent = `${Math.round(viewer.scale * 100)}%`;
});
viewer.addEventListener('selection', () => panels.markSelected());
viewer.addEventListener('link', ({ detail }) => {
  if (detail.url) platform.openExternal(detail.url);
  else if (detail.dest) panels.goToDestination(detail.dest);
});
viewer.addEventListener('field', ({ detail }) => {
  store.state.formValues = { ...store.state.formValues, [detail.name]: detail.value };
  store.markUnsaved();
});

$('viewer').addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey || !store.state) return;
    event.preventDefault();
    if (viewer.locked) return;
    viewer.setScale(viewer.scale * Math.exp(-event.deltaY * 0.0015));
  },
  { passive: false },
);

// No iPad, o gesto de pinça do próprio Safari (fora do PDF) não amplia a tela do app.
if (IPAD) {
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
  }
}

store.addEventListener('change', ({ detail }) => {
  if (detail.reload) queueReload();
  else {
    viewer.annots = store.state?.annots ?? [];
    viewer.redraw();
    panels.refresh();
  }
  updateChrome();
  scheduleRecovery();
});

// ---------------------------------------------------------- teclado

document.addEventListener('keydown', (event) => {
  const active = document.activeElement;
  const typing =
    !!active &&
    /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) &&
    !/^(range|color|checkbox|radio)$/.test(active.type);
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

  if (mod && key === 's') {
    event.preventDefault();
    guard(() => save({ as: event.shiftKey }))();
    return;
  }
  if (mod && key === 'o') {
    event.preventDefault();
    guard(openFile)();
    return;
  }
  if (mod && key === 'p') {
    event.preventDefault();
    if (store.state) guard(() => printDocument(viewer))();
    return;
  }
  if (mod && key === 'f' && store.state) {
    event.preventDefault();
    panels.show('search');
    return;
  }
  if (mod && key === 'z' && !typing) {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && key === 'y' && !typing) {
    event.preventDefault();
    redo();
    return;
  }
  if (mod && (key === '=' || key === '+')) {
    event.preventDefault();
    viewer.setScale(viewer.scale * 1.2);
    return;
  }
  if (mod && key === '-') {
    event.preventDefault();
    viewer.setScale(viewer.scale / 1.2);
    return;
  }
  if (mod && key === '0') {
    event.preventDefault();
    viewer.setScale(1);
    return;
  }
  if (typing || !store.state) return;
  if (key === 'Delete' || key === 'Backspace') {
    if (tools.deleteSelected()) event.preventDefault();
    return;
  }
  if (key === 'Escape') {
    if (hidePopup()) return;
    tools.finishEditor();
    setTool('select');
    tools.select(null);
    return;
  }
  if (mod || event.altKey) return;
  const shortcut = { v: 'select', h: 'hand', g: 'highlight', n: 'note', t: 'text', p: 'pen', e: 'eraser', r: 'rect' }[key];
  if (shortcut) setTool(shortcut);
});

// ---------------------------------------------------------- arrastar PDF para a janela

let dragDepth = 0;
const hasFiles = (event) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
window.addEventListener('dragenter', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  document.body.classList.add('dragging');
});
window.addEventListener('dragover', (event) => {
  if (hasFiles(event)) event.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dragging');
});
window.addEventListener('drop', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const file = Array.from(event.dataTransfer.files).find((f) => /\.pdf$/i.test(f.name));
  if (!file) return toast('Solte um arquivo PDF.', { error: true });
  guard(() => openDropped(file))();
});

// ---------------------------------------------------------- janela e início

platform.onSaveAndClose?.(guard(async () => {
  if (await save()) platform.closeNow();
}));
platform.onDiscard?.(guard(async () => {
  if (store.doc?.path) await platform.recoveryClear(store.doc.path);
}));
window.addEventListener('beforeunload', (event) => {
  if (!platform.desktop && store.dirty) event.preventDefault();
});

async function renderWelcome() {
  if (IPAD) return renderSavedList($('recent'));
  const list = await platform.recent();
  $('recent').replaceChildren(
    ...(list.length
      ? [
          el('small', {}, 'Abertos recentemente'),
          ...list.slice(0, 8).map((item) =>
            el('button', { title: item.path, onclick: guard(() => openRecent(item.path)) }, item.name),
          ),
        ]
      : []),
  );
}

async function start() {
  if (IPAD) keepSaved();
  showTab(currentTab);
  updateChrome();
  const initial = await platform.initialFile();
  if (initial) await loadDocument(initial);
  else await renderWelcome();
}

// Modo offline e instalação na tela inicial (só em endereço https ou localhost; o Electron não precisa).
if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
  navigator.serviceWorker.register('sw.js').catch((error) => console.warn('Modo offline indisponível:', error));
}

start().catch(fail);
