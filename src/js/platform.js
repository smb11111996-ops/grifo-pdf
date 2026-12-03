// No programa de computador usa a ponte do Electron; no navegador (desenvolvimento e iPad)
// abre com o seletor de arquivos e "salva" pela folha de compartilhamento ou baixando o arquivo.

const native = window.grifo;

/**
 * Seletor de arquivo do navegador. O campo fica na página e é aberto na mesma hora do toque:
 * o Safari do iPad só mostra o seletor assim.
 */
function pickFiles({ multi, images } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = !!multi;
    input.accept = images ? 'image/png,image/jpeg' : 'application/pdf,.pdf';
    input.style.display = 'none';
    input.onchange = async () => {
      const files = [...input.files];
      input.remove();
      resolve(
        await Promise.all(
          files.map(async (f) => ({ path: null, name: f.name, data: new Uint8Array(await f.arrayBuffer()) })),
        ),
      );
    };
    document.body.append(input);
    input.click();
  });
}

const MIME = { pdf: 'application/pdf', png: 'image/png', txt: 'text/plain', md: 'text/markdown' };
const mimeOf = (name) => MIME[name.split('.').pop().toLowerCase()] ?? 'application/octet-stream';

function download(name, data) {
  const url = URL.createObjectURL(new Blob([data], { type: mimeOf(name) }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * No iPad, com o app na tela inicial, o download do Safari não salva em Arquivos.
 * A folha de compartilhamento sim ("Salvar em Arquivos"). Se ela não estiver disponível, baixa.
 */
async function saveFile(name, data) {
  const isIpad = document.body.classList.contains('ipad');
  if (isIpad && navigator.canShare) {
    const file = new File([data], name, { type: mimeOf(name) });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return; // a pessoa fechou a folha de compartilhamento
      }
    }
  }
  download(name, data);
}

const baseName = (p) => p.split(/[\\/]/).pop();

export const platform = native ?? {
  desktop: false,
  pathForFile: () => null,
  authorizePath: async () => false,
  openDialog: pickFiles,
  saveDialog: async ({ defaultPath }) => baseName(defaultPath),
  folderDialog: async () => 'downloads',
  writeFile: async (path, data) => saveFile(baseName(path), data),
  writeInFolder: async (_folder, name, data) => saveFile(name, data),
  recent: async () => [],
  openPath: async () => null,
  opened: async () => {},
  initialFile: async () => null,
  newWindow: async () => window.open(location.href),
  recoverySave: async () => {},
  recoveryLoad: async () => null,
  recoveryClear: async () => {},
  print: async () => window.print(),
  setDirty: () => {},
  closeNow: () => {},
  // No iPad o Safari não oferece tela cheia para páginas: o botão simplesmente não faz nada.
  fullscreen: async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await document.documentElement.requestFullscreen();
    } catch {
      /* navegador recusou a tela cheia */
    }
  },
  openExternal: (url) => window.open(url, '_blank', 'noopener'),
  onSaveAndClose: () => {},
  onDiscard: () => {},
};
