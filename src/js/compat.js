// Verifica se o navegador (ou o iPad) tem os recursos que o app usa.
// Não é um script de módulo: roda antes do app e só mostra um aviso se algo faltar.
(function () {
  var faltando = [];
  if (typeof Promise.withResolvers !== 'function') faltando.push('Promise.withResolvers');
  if (typeof Uint8Array.prototype.toBase64 !== 'function') faltando.push('Uint8Array.toBase64');
  if (typeof structuredClone !== 'function') faltando.push('structuredClone');
  if (typeof Array.prototype.at !== 'function') faltando.push('Array.prototype.at');
  if (typeof Object.hasOwn !== 'function') faltando.push('Object.hasOwn');
  if (!faltando.length) return;

  document.addEventListener('DOMContentLoaded', function () {
    var aviso = document.getElementById('compat');
    if (!aviso) return;
    var ipad = /iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
    aviso.textContent = ipad
      ? 'Seu iPad precisa de uma versão mais nova do sistema para abrir alguns PDFs. Atualize em Ajustes > Geral > Atualização de Software (iPadOS 18 ou mais recente) e abra o app de novo.'
      : 'Seu navegador é antigo para este app. Atualize o navegador (ou use o Chrome, o Edge ou o Safari atualizados) e abra o app de novo.';
    aviso.setAttribute('data-faltando', faltando.join(', '));
    aviso.hidden = false;
  });
})();
