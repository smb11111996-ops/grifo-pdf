// No programa de computador usa a ponte do Electron; no navegador (desenvolvimento)
// abre com o seletor de arquivos e "salva" baixando o arquivo.

const native = window.grifo;

function pickFiles({ multi, images } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = !!multi;
    input.accept = images ? 'image/png,image/jpeg' : 'application/pdf,.pdf';
    input.onchange = async () =>
      resolve(
        await Promise.all(
          [...input.files].map(async (f) => ({ path: null, name: f.name, data: new Uint8Array(await f.arrayBuffer()) })),
        ),
      );
    input.oncancel = () => resolve([]);
    input.click();
  });
}

function download(name, data) {
  const url = URL.createObjectURL(new Blob([data]));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const baseName = (p) => p.split(/[\\/]/).pop();

export const platform = native ?? {
  desktop: false,
  pathForFile: () => null,
  authorizePath: async () => false,
  openDialog: pickFiles,
  saveDialog: async ({ defaultPath }) => baseName(defaultPath),
  folderDialog: async () => 'downloads',
  writeFile: async (path, data) => download(baseName(path), data),
  writeInFolder: async (_folder, name, data) => download(name, data),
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
