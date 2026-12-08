// Interação com a página: seleção de texto, ferramentas de desenho e edição.
// Caneta e dedo: com "Só caneta" ligado, a caneta marca e o dedo só navega (rola e dá pinça para zoom).
// Enquanto a caneta escreve, qualquer toque (palma) é ignorado.
import { TEXT_MARKUPS, annotBounds, hitTest, mergeLineRects, normRect, translateAnnot } from './geometry.js';
import { handles, inkNode, screenRect, svg, toScreen, unit } from './overlay.js';
import { INK_COLORS, TYPE_NAMES, prefs } from './prefs.js';
import { store } from './store.js';
import { el, hidePopup, icon, showPopup, toast } from './ui.js';

export const STAMPS = ['IMPORTANTE', 'REVISAR', 'DÚVIDA', 'APRENDIDO', 'CAI NA PROVA', 'RESUMIR'];
const MARKUP_TOOLS = new Set(TEXT_MARKUPS);
const DRAW_TOOLS = new Set(['area', 'note', 'text', 'pen', 'marker', 'inkeraser', 'eraser', 'rect', 'ellipse', 'line', 'arrow', 'stamp', 'image', 'signature', 'cover']);
// Desenho à mão livre (caneta e marcador) e as duas borrachas.
const FREEHAND = new Set(['pen', 'marker']);
const ERASERS = new Set(['eraser', 'inkeraser']);

export function createTools(viewer, { onToolChange, onPenOnlyChange }) {
  let tool = 'select';
  let stampLabel = STAMPS[0];
  let pendingImage = null; // { data, width, height }
  let gesture = null;
  let penOnly = prefs.penOnly;
  const touches = new Map(); // dedos na tela: pointerId -> { x, y }
  let pinch = null; // { dist, scale }
  let glideToken = 0; // invalida a inércia de rolagem antiga

  const setTool = (name) => {
    finishEditor();
    hidePopup();
    select(null);
    tool = name;
    document.body.dataset.tool = name;
    document.body.dataset.draw = String(DRAW_TOOLS.has(name));
    onToolChange(name);
  };

  function setPenOnly(value) {
    penOnly = !!value;
    prefs.penOnly = penOnly;
    prefs.save('penOnly');
    onPenOnlyChange?.(penOnly);
  }

  function select(id) {
    if (viewer.selected === id) return;
    const before = viewer.selected && store.find(viewer.selected);
    viewer.selected = id;
    if (before) viewer.drawAnnots(before.page);
    const after = id && store.find(id);
    if (after) viewer.drawAnnots(after.page);
    viewer.dispatchEvent(new Event('selection'));
  }

  const topHit = (page, point, filter = () => true) => {
    const tolerance = 5 / unit(page.viewport);
    const list = store.state.annots.filter((a) => a.page === page.index && filter(a));
    // As formas ficam por cima dos grifos na tela, então têm prioridade.
    const ordered = [...list.filter((a) => TEXT_MARKUPS.includes(a.type)), ...list.filter((a) => !TEXT_MARKUPS.includes(a.type))];
    return ordered.reverse().find((a) => hitTest(a, point, tolerance)) ?? null;
  };

  const handleAt = (page, a, clientX, clientY) => {
    const box = page.div.getBoundingClientRect();
    return handles(page.viewport, a).find((h) => Math.hypot(h.at[0] - (clientX - box.left), h.at[1] - (clientY - box.top)) <= 9);
  };

  // ---------------------------------------------------------- seleção de texto

  /** Verdadeiro se o ponto da tela está sobre uma palavra (e não sobre o espaço em branco da página). */
  const onTextAt = (clientX, clientY) => !!document.elementFromPoint(clientX, clientY)?.closest('.textLayer span');

  /** Posição do texto sob o ponto da tela (caneta, dedo ou mouse). */
  function caretAt(clientX, clientY) {
    let node = null;
    let offset = 0;
    const range = document.caretRangeFromPoint?.(clientX, clientY);
    if (range) ({ startContainer: node, startOffset: offset } = range);
    else {
      const position = document.caretPositionFromPoint?.(clientX, clientY);
      if (position) ({ offsetNode: node, offset } = position);
    }
    if (!node) return null;
    const element = node.nodeType === 1 ? node : node.parentElement;
    return element?.closest('.textLayer') ? { node, offset } : null;
  }

  /** Seleção nativa entre duas posições de texto, mesmo quando o navegador não faz arrasto de texto. */
  function extendSelection(anchor, focus) {
    const origin = document.createRange();
    origin.setStart(anchor.node, anchor.offset);
    origin.collapse(true);
    const range = document.createRange();
    if (origin.comparePoint(focus.node, focus.offset) < 0) {
      range.setStart(focus.node, focus.offset);
      range.setEnd(anchor.node, anchor.offset);
    } else {
      range.setStart(anchor.node, anchor.offset);
      range.setEnd(focus.node, focus.offset);
    }
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function selectionParts() {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return [];
    const range = selection.getRangeAt(0);
    const parts = [];
    for (const page of viewer.pages) {
      if (!page.textDiv.firstChild || !range.intersectsNode(page.textDiv)) continue;
      const walker = document.createTreeWalker(page.textDiv, NodeFilter.SHOW_TEXT);
      const rects = [];
      let text = '';
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node)) continue;
        const sub = document.createRange();
        sub.setStart(node, node === range.startContainer ? range.startOffset : 0);
        sub.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
        if (sub.collapsed) continue;
        rects.push(...sub.getClientRects());
        const piece = sub.toString();
        const lineBreak = node.parentElement.nextElementSibling?.tagName === 'BR';
        text += piece + (lineBreak ? ' ' : '');
      }
      if (!rects.length || !text.trim()) continue;
      // Texto na vertical (página girada) não deve ser unido por linha.
      const vertical = rects.filter((r) => r.height > r.width * 2 && r.height > 20).length > rects.length / 2;
      const lines = vertical ? rects : mergeLineRects(rects);
      const quads = lines.map((r) => [
        ...viewer.toPdf(page, r.left, r.top),
        ...viewer.toPdf(page, r.right, r.top),
        ...viewer.toPdf(page, r.left, r.bottom),
        ...viewer.toPdf(page, r.right, r.bottom),
      ]);
      parts.push({ page: page.index, quads, quoted: text.replace(/\s+/g, ' ').trim(), last: lines[lines.length - 1] });
    }
    return parts;
  }

  function addMarkup(type, parts, color) {
    if (!parts.length) return null;
    const style = prefs.style(type);
    const created = store.add(
      ...parts.map(({ page, quads, quoted }) => ({ type, page, quads, quoted, color: color ?? style.color, opacity: prefs.intensityFor(color ?? style.color) })),
    );
    document.getSelection().removeAllRanges();
    return created[0];
  }

  function selectionPopup(x, y) {
    const parts = selectionParts();
    if (!parts.length) return;
    const act = (type, color) => {
      if (color) prefs.setStyle(type, { color });
      addMarkup(type, parts, color);
      hidePopup();
    };
    showPopup(
      x,
      y,
      el(
        'div',
        { class: 'swatches' },
        prefs.labels.map((label) =>
          el('button', {
            class: 'swatch',
            title: `Grifar: ${label.name}`,
            style: `background:${label.color}`,
            onpointerdown: (e) => e.preventDefault(),
            onclick: () => act('highlight', label.color),
          }),
        ),
      ),
      el(
        'div',
        { class: 'row' },
        ['underline', 'strikeout', 'squiggly'].map((type) =>
          el('button', { class: 'flat', title: TYPE_NAMES[type], onclick: () => act(type) }, icon(type)),
        ),
        el('button', {
          class: 'flat',
          title: 'Grifar e comentar',
          onclick: () => {
            const created = addMarkup('highlight', parts);
            hidePopup();
            if (created) openAnnot(created.id, x, y, true);
          },
        }, icon('note')),
        el('button', {
          class: 'flat',
          onclick: async () => {
            await navigator.clipboard.writeText(parts.map((p) => p.quoted).join('\n'));
            hidePopup();
            toast('Texto copiado');
          },
        }, 'Copiar'),
      ),
    );
  }

  // ---------------------------------------------------------- painel da anotação

  function openAnnot(id, x, y, focusComment = false) {
    const a = store.find(id);
    if (!a) return;
    select(id);
    const patch = (changes) => store.update(id, changes);

    const colors = a.type === 'highlight' ? prefs.labels : [...INK_COLORS, '#ffd43b'].map((color) => ({ color, name: color }));
    const swatches = el(
      'div',
      { class: 'swatches' },
      a.type === 'image'
        ? []
        : colors.map((c) =>
            el('button', {
              class: 'swatch',
              title: c.name,
              style: `background:${c.color}`,
              'aria-pressed': String(c.color === a.color),
              onclick: (e) => {
                patch({ color: c.color });
                for (const b of e.target.parentElement.children) b.setAttribute('aria-pressed', String(b === e.target));
              },
            }),
          ),
      a.type === 'image' ? null : el('input', { type: 'color', value: a.color, title: 'Outra cor', onchange: (e) => patch({ color: e.target.value }) }),
    );

    const range = (label, value, min, max, step, apply) =>
      el('label', { class: 'row' }, label, el('input', { type: 'range', min, max, step, value, onchange: (e) => apply(Number(e.target.value)) }));

    const options = el('div', { class: 'row' });
    if (['ink', 'line', 'rect', 'ellipse'].includes(a.type)) options.append(range('Espessura', a.width || 2, 0.5, 16, 0.5, (width) => patch({ width, ...(a.widths ? { widths: a.widths.map((ws) => ws.map((w) => (w * width) / (a.width || 2))) } : {}) })));
    if (a.type === 'text') options.append(range('Letra', a.fontSize || 12, 7, 48, 1, (fontSize) => patch({ fontSize })));
    if (a.type !== 'cover') options.append(range('Opacidade', a.opacity, 0.15, 1, 0.05, (opacity) => patch({ opacity })));
    if (a.type === 'rect' || a.type === 'ellipse' || a.type === 'text') {
      options.append(
        el('label', { class: 'row' },
          el('input', {
            type: 'checkbox',
            checked: !!a.fill,
            onchange: (e) => patch({ fill: e.target.checked ? (a.type === 'text' ? '#fff3a3' : '#ffe9a8') : null }),
          }),
          'Fundo'),
      );
    }

    const comment = el('textarea', {
      placeholder: a.type === 'text' ? 'Texto da caixa' : 'Escreva seu comentário…',
      value: a.text,
    });
    const saveComment = () => {
      const current = store.find(id);
      if (current && comment.value !== current.text) patch({ text: comment.value });
    };
    comment.addEventListener('change', saveComment);

    const thread = el('div', { class: 'thread' }, (a.replies ?? []).map((r) => el('div', { class: 'reply' }, el('b', {}, `${r.author}: `), r.text)));
    const reply = el('input', { type: 'text', placeholder: 'Responder…' });
    reply.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !reply.value.trim()) return;
      saveComment();
      const entry = { author: localStorage.getItem('grifo.autor') || 'Eu', text: reply.value.trim(), created: Date.now() };
      patch({ replies: [...(store.find(id).replies ?? []), entry] });
      thread.append(el('div', { class: 'reply' }, el('b', {}, `${entry.author}: `), entry.text));
      reply.value = '';
    });

    const footer = el(
      'div',
      { class: 'row' },
      el('button', {
        class: 'flat danger',
        onclick: () => {
          store.remove(id);
          select(null);
          hidePopup();
        },
      }, icon('trash'), 'Excluir'),
      a.type === 'cover'
        ? el('button', { class: 'flat', onclick: () => toggleReveal(id) }, icon('eye'), 'Mostrar/ocultar')
        : null,
      el('span', { style: 'flex:1' }),
      el('button', { class: 'primary', onclick: () => { saveComment(); select(null); hidePopup(); } }, 'Pronto'),
    );

    showPopup(
      x,
      y,
      el('b', {}, TYPE_NAMES[a.type] ?? 'Anotação'),
      a.quoted ? el('div', { class: 'quote' }, `“${a.quoted}”`) : null,
      swatches,
      options.childElementCount ? options : null,
      comment,
      a.type === 'text' ? null : thread,
      a.type === 'text' ? null : reply,
      footer,
    );
    document.getElementById('popup').addEventListener('hide', saveComment, { once: true });
    if (focusComment) comment.focus();
  }

  function toggleReveal(id) {
    if (viewer.revealed.has(id)) viewer.revealed.delete(id);
    else viewer.revealed.add(id);
    const a = store.find(id);
    if (a) viewer.drawAnnots(a.page);
  }

  // ---------------------------------------------------------- caixa de texto

  let editor = null;

  function openEditor(page, rect) {
    const r = screenRect(page.viewport, rect);
    const style = prefs.style('text');
    const area = el('textarea', {
      class: 'inline-editor',
      style: `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;font-size:${style.fontSize * unit(page.viewport)}px;color:${style.color}`,
      placeholder: 'Digite aqui…',
    });
    page.div.append(area);
    editor = { area, page };
    area.addEventListener('blur', () => finishEditor());
    area.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        area.value = '';
        finishEditor();
      }
      if (event.key === 'Enter' && event.ctrlKey) finishEditor();
      event.stopPropagation();
    });
    setTimeout(() => area.focus(), 0);
  }

  function finishEditor() {
    if (!editor) return;
    const { area, page } = editor;
    editor = null;
    const text = area.value.replace(/\s+$/, '');
    const box = page.div.getBoundingClientRect();
    const size = area.getBoundingClientRect();
    area.remove();
    if (!text || !store.state) return;
    const rect = normRect([
      ...page.viewport.convertToPdfPoint(size.left - box.left, size.top - box.top),
      ...page.viewport.convertToPdfPoint(size.right - box.left, size.bottom - box.top),
    ]);
    const style = prefs.style('text');
    store.add({ type: 'text', page: page.index, rect, text, rot: page.proxy.rotate, color: style.color, fontSize: style.fontSize, fill: style.fill });
  }

  /** Caixa de `w` x `h` pontos, em pé na tela, centrada no cursor. */
  function boxAt(page, clientX, clientY, w, h) {
    const s = unit(page.viewport);
    return normRect([
      ...viewer.toPdf(page, clientX - (w * s) / 2, clientY - (h * s) / 2),
      ...viewer.toPdf(page, clientX + (w * s) / 2, clientY + (h * s) / 2),
    ]);
  }

  // ---------------------------------------------------------- gestos

  function preview(page, node) {
    gesture.node?.remove();
    gesture.node = node;
    page.overLayer.append(node);
  }

  /** Espessura de cada ponto do traço: a caneta acompanha a pressão; dedo e mouse usam a espessura cheia. */
  function strokeWidth(event, kind) {
    const base = prefs.style(kind).width || 2;
    if (event.pointerType !== 'pen') return base;
    const pressure = event.pressure > 0 ? Math.min(1, event.pressure) : 0.5;
    return base * (0.35 + 0.65 * pressure);
  }

  function startDraw(page, event) {
    const point = viewer.toPdf(page, event.clientX, event.clientY);
    const { clientX: x, clientY: y } = event;

    if (tool === 'note') {
      const style = prefs.style('note');
      const [a] = store.add({ type: 'note', page: page.index, rect: boxAt(page, x, y, 20, 20), color: style.color });
      setTool('select');
      openAnnot(a.id, x, y, true);
      return;
    }
    if (tool === 'stamp') {
      const width = Math.max(110, stampLabel.length * 13 + 24);
      store.add({ type: 'stamp', page: page.index, rect: boxAt(page, x, y, width, 34), label: stampLabel, rot: page.proxy.rotate, color: '#c4323b' });
      return;
    }
    if (tool === 'image' || tool === 'signature') {
      if (!pendingImage) return;
      const limit = tool === 'signature' ? 160 : 260;
      const k = Math.min(1, limit / pendingImage.width);
      const rect = boxAt(page, x, y, pendingImage.width * k, pendingImage.height * k);
      const [a] = store.add({ type: 'image', page: page.index, rect, image: pendingImage.data, rot: page.proxy.rotate, color: '#000000' });
      setTool('select');
      select(a.id);
      return;
    }
    gesture = {
      kind: tool,
      page,
      start: point,
      startClient: [x, y],
      points: [point],
      widths: [strokeWidth(event, tool)],
      erased: new Set(),
      pointerId: event.pointerId,
      pointerType: event.pointerType,
    };
    if (ERASERS.has(tool)) erase(event);
  }

  function erase(event) {
    const { page, erased } = gesture;
    const point = viewer.toPdf(page, event.clientX, event.clientY);
    const hit = topHit(page, point, (a) => !erased.has(a.id) && (gesture.kind !== 'inkeraser' || a.type === 'ink'));
    if (!hit) return;
    erased.add(hit.id);
    const all = viewer.annots;
    viewer.annots = all.filter((a) => !erased.has(a.id));
    viewer.drawAnnots(page.index);
    viewer.annots = all;
  }

  function moveDraw(event) {
    const { kind, page, start, startClient } = gesture;
    if (ERASERS.has(kind)) return erase(event);
    const point = viewer.toPdf(page, event.clientX, event.clientY);
    const box = page.div.getBoundingClientRect();
    const a = toScreen(page.viewport, start);
    const b = [event.clientX - box.left, event.clientY - box.top];
    gesture.end = point;
    gesture.distance = Math.hypot(event.clientX - startClient[0], event.clientY - startClient[1]);
    const style = prefs.style(kind === 'pen' ? 'pen' : kind);
    const stroke = { stroke: style.color, 'stroke-width': (style.width || 1.5) * unit(page.viewport), fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

    if (FREEHAND.has(kind)) {
      const last = gesture.points[gesture.points.length - 1];
      if (Math.hypot(point[0] - last[0], point[1] - last[1]) > 0.6) {
        gesture.points.push(point);
        gesture.widths.push(strokeWidth(event, kind));
      }
      preview(
        page,
        inkNode(page.viewport, { type: 'ink', strokes: [gesture.points], widths: [gesture.widths], color: style.color, opacity: style.opacity, marker: kind === 'marker' }),
      );
    } else if (kind === 'line' || kind === 'arrow') {
      preview(page, svg('line', { ...stroke, x1: a[0], y1: a[1], x2: b[0], y2: b[1] }));
    } else {
      const rect = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
      const look =
        kind === 'area' ? { fill: style.color, 'fill-opacity': 0.4 }
        : kind === 'cover' ? { fill: style.color, 'fill-opacity': 0.6 }
        : kind === 'text' ? { fill: 'none', stroke: '#2563eb', 'stroke-dasharray': '4 3' }
        : stroke;
      preview(
        page,
        kind === 'ellipse'
          ? svg('ellipse', { ...look, cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2, rx: rect.width / 2, ry: rect.height / 2 })
          : svg('rect', { ...look, ...rect }),
      );
    }
  }

  function endDraw(event) {
    const g = gesture;
    gesture = null;
    g.node?.remove();
    const { kind, page, start, startClient } = g;
    const index = page.index;
    if (ERASERS.has(kind)) {
      if (g.erased.size) store.remove(...g.erased);
      return;
    }
    const end = viewer.toPdf(page, event.clientX, event.clientY);
    const distance = Math.hypot(event.clientX - startClient[0], event.clientY - startClient[1]);
    const style = prefs.style(kind);

    if (FREEHAND.has(kind)) {
      store.add({
        type: 'ink',
        page: index,
        strokes: [g.points],
        widths: [g.widths],
        width: style.width,
        color: style.color,
        opacity: style.opacity,
        marker: kind === 'marker',
      });
      return;
    }
    if (kind === 'text') {
      const rect = distance > 12 ? normRect([...start, ...end]) : boxFromTopLeft(page, startClient, 200, 44);
      setTool('select');
      openEditor(page, rect);
      return;
    }
    if (distance < 6) return;
    if (kind === 'line' || kind === 'arrow') {
      store.add({ type: 'line', page: index, from: start, to: end, arrow: kind === 'arrow', width: style.width, color: style.color, opacity: style.opacity });
      return;
    }
    const rect = normRect([...start, ...end]);
    if (kind === 'area') {
      const [x1, y1] = startClient;
      const left = Math.min(x1, event.clientX);
      const right = Math.max(x1, event.clientX);
      const top = Math.min(y1, event.clientY);
      const bottom = Math.max(y1, event.clientY);
      const quad = [
        ...viewer.toPdf(page, left, top),
        ...viewer.toPdf(page, right, top),
        ...viewer.toPdf(page, left, bottom),
        ...viewer.toPdf(page, right, bottom),
      ];
      store.add({ type: 'highlight', area: true, page: index, quads: [quad], quoted: '', color: style.color, opacity: prefs.intensityFor(style.color) });
      return;
    }
    store.add({
      type: kind,
      page: index,
      rect,
      width: style.width,
      color: style.color,
      opacity: style.opacity,
      ...(kind === 'cover' ? {} : { fill: style.fill }),
    });
  }

  function boxFromTopLeft(page, [x, y], w, h) {
    const s = unit(page.viewport);
    return normRect([...viewer.toPdf(page, x, y), ...viewer.toPdf(page, x + w * s, y + h * s)]);
  }

  // Arrastar ou redimensionar o item selecionado.
  function movedAnnot(event) {
    const { annot, page, handle, startClient } = gesture;
    const point = viewer.toPdf(page, event.clientX, event.clientY);
    if (handle?.name === 'from' || handle?.name === 'to') return { ...annot, [handle.name]: point };
    if (handle?.name === 'corner') {
      const box = page.div.getBoundingClientRect();
      const origin = [handle.origin[0] + box.left, handle.origin[1] + box.top];
      const x = Math.max(event.clientX, origin[0] + 12);
      const y = Math.max(event.clientY, origin[1] + 12);
      if (annot.area) {
        return {
          ...annot,
          quads: [[...viewer.toPdf(page, origin[0], origin[1]), ...viewer.toPdf(page, x, origin[1]), ...viewer.toPdf(page, origin[0], y), ...viewer.toPdf(page, x, y)]],
        };
      }
      return { ...annot, rect: normRect([...viewer.toPdf(page, ...origin), ...viewer.toPdf(page, x, y)]) };
    }
    const from = viewer.toPdf(page, ...startClient);
    return translateAnnot(annot, point[0] - from[0], point[1] - from[1]);
  }

  // ---------------------------------------------------------- dedo: rolagem, inércia e pinça

  /** Rolagem com o dedo. `tapId`: anotação sob o dedo; um toque curto nela abre o comentário. */
  function startPan(event, tapId = null) {
    glideToken += 1;
    gesture = {
      kind: 'pan',
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startClient: [event.clientX, event.clientY],
      scroll: [viewer.scroller.scrollLeft, viewer.scroller.scrollTop],
      samples: [[event.clientX, event.clientY, performance.now()]],
      tapId,
    };
    document.body.classList.add('panning');
    event.preventDefault();
  }

  /** Depois de soltar o dedo, a página continua deslizando um pouco, como num leitor de celular. */
  function endPan(g) {
    document.body.classList.remove('panning');
    const last = g.samples.at(-1);
    if (!last) return;
    const recent = g.samples.filter((s) => last[2] - s[2] < 100);
    if (recent.length < 2) return;
    const first = recent[0];
    const dt = last[2] - first[2];
    if (dt <= 0) return;
    glide(-(last[0] - first[0]) / dt, -(last[1] - first[1]) / dt);
  }

  function glide(vx, vy) {
    const token = ++glideToken;
    let previous = performance.now();
    const step = (now) => {
      if (token !== glideToken) return;
      const dt = Math.min(64, now - previous);
      previous = now;
      viewer.scroller.scrollLeft += vx * dt;
      viewer.scroller.scrollTop += vy * dt;
      const decay = Math.pow(0.94, dt / 16);
      vx *= decay;
      vy *= decay;
      if (Math.hypot(vx, vy) > 0.02) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function startPinch() {
    const [a, b] = [...touches.values()];
    pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: viewer.scale };
  }

  function updatePinch() {
    if (!pinch || touches.size < 2 || viewer.locked) return;
    const [a, b] = [...touches.values()];
    viewer.setScale(pinch.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist));
  }

  function endTouch(event) {
    if (!touches.delete(event.pointerId)) return;
    if (touches.size < 2) pinch = null;
  }

  /** Cancela o gesto em andamento sem criar nada (usado por toque cancelado, palma e pinça). */
  function dropGesture() {
    if (!gesture) return;
    if (gesture.kind === 'pan') document.body.classList.remove('panning');
    gesture.node?.remove();
    if (gesture.kind === 'eraser') viewer.redraw();
    gesture = null;
  }

  /** Seleção de texto pela posição da caneta/dedo. Duplo ou triplo toque deixa o navegador escolher palavra ou linha. */
  function startTextSelection(event, hitId = null) {
    const native = event.detail >= 2;
    if (!native) event.preventDefault();
    gesture = {
      kind: 'textselect',
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      hit: hitId,
      startClient: [event.clientX, event.clientY],
      anchor: native ? null : caretAt(event.clientX, event.clientY),
      native,
    };
  }

  // ---------------------------------------------------------- eventos

  viewer.scroller.addEventListener('pointerdown', (event) => {
    glideToken += 1; // encostar na tela para o deslizamento, como nos leitores do iPad
    if (event.button !== 0 || !store.state) return;
    if (event.target.closest('.inline-editor, .fields > *, .links a')) return;
    // Uma seleção que ficou de um toque anterior (ou do próprio iOS) não pode virar marcação deste toque.
    document.getSelection()?.removeAllRanges();

    if (event.pointerType === 'touch') {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size >= 2) {
        dropGesture();
        if (!viewer.locked) startPinch(); // com o zoom travado, dois dedos (ou a palma) não mudam o tamanho
        return;
      }
      // Palma apoiada enquanto a caneta escreve: ignora.
      if (gesture?.pointerType === 'pen') return;
    } else if (event.pointerType === 'pen' && gesture?.pointerType === 'touch') {
      dropGesture(); // a caneta tem prioridade sobre um toque em andamento
    }
    hidePopup();

    if (tool === 'hand' || (event.pointerType === 'touch' && penOnly)) {
      const tappedPage = viewer.pageFrom(event.target);
      const tapped = tappedPage && event.pointerType === 'touch' ? topHit(tappedPage, viewer.toPdf(tappedPage, event.clientX, event.clientY)) : null;
      startPan(event, tapped?.id ?? null);
      return;
    }
    const page = viewer.pageFrom(event.target);
    if (!page) return select(null);

    if (DRAW_TOOLS.has(tool)) {
      event.preventDefault();
      startDraw(page, event);
      return;
    }

    const current = viewer.selected && store.find(viewer.selected);
    const handle = current && current.page === page.index ? handleAt(page, current, event.clientX, event.clientY) : null;
    const point = viewer.toPdf(page, event.clientX, event.clientY);
    const hit = handle ? current : topHit(page, point);
    // Dedo fora do texto (com "Só caneta" desligado): rola a página, como num leitor comum.
    if (!hit && event.pointerType === 'touch' && !onTextAt(event.clientX, event.clientY)) {
      select(null);
      startPan(event);
      return;
    }
    if (!hit) {
      select(null);
      startTextSelection(event);
      return;
    }
    const movable = !TEXT_MARKUPS.includes(hit.type) || hit.area;
    if (movable && tool === 'select') {
      event.preventDefault();
      gesture = {
        kind: 'move',
        annot: structuredClone(hit),
        page,
        handle,
        startClient: [event.clientX, event.clientY],
        moved: false,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
      };
    } else {
      startTextSelection(event, hit.id);
    }
  });

  window.addEventListener('pointermove', (event) => {
    if (touches.has(event.pointerId)) {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch) return updatePinch();
    }
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.kind === 'pan') {
      viewer.scroller.scrollLeft = gesture.scroll[0] - (event.clientX - gesture.startClient[0]);
      viewer.scroller.scrollTop = gesture.scroll[1] - (event.clientY - gesture.startClient[1]);
      gesture.samples.push([event.clientX, event.clientY, performance.now()]);
      if (gesture.samples.length > 8) gesture.samples.shift();
    } else if (gesture.kind === 'move') {
      if (!gesture.moved && Math.hypot(event.clientX - gesture.startClient[0], event.clientY - gesture.startClient[1]) < 4) return;
      gesture.moved = true;
      gesture.result = movedAnnot(event);
      viewer.drawAnnots(gesture.page.index, gesture.result);
    } else if (gesture.kind === 'textselect') {
      if (gesture.native) return;
      const focus = caretAt(event.clientX, event.clientY);
      // Arrasto que começa fora do texto passa a selecionar a partir do primeiro trecho de texto que encontrar.
      gesture.anchor ??= focus;
      if (focus && gesture.anchor) extendSelection(gesture.anchor, focus);
    } else moveDraw(event);
  });

  window.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'touch') endTouch(event);
    if (event.button !== 0) return;
    const g = gesture;
    if (!g || g.pointerId !== event.pointerId) return;

    if (g.kind === 'pan') {
      gesture = null;
      const moved = Math.hypot(event.clientX - g.startClient[0], event.clientY - g.startClient[1]);
      const quick = performance.now() - g.samples[0][2] < 500;
      endPan(g);
      if (g.tapId && moved < 10 && quick) openAnnot(g.tapId, event.clientX, event.clientY);
    } else if (g.kind === 'move') {
      gesture = null;
      if (!g.moved) {
        if (g.annot.type === 'cover') {
          toggleReveal(g.annot.id);
        }
        openAnnot(g.annot.id, event.clientX, event.clientY);
        return;
      }
      const { rect, from, to, quads, strokes } = g.result;
      store.update(g.annot.id, Object.fromEntries(Object.entries({ rect, from, to, quads, strokes }).filter(([, v]) => v)));
      select(g.annot.id);
    } else if (g.kind === 'textselect') {
      gesture = null;
      const { clientX, clientY } = event;
      const dragged = Math.hypot(clientX - g.startClient[0], clientY - g.startClient[1]) >= 6;
      // Espera o navegador terminar de atualizar a seleção.
      setTimeout(() => {
        const selection = document.getSelection();
        // Só conta a seleção que este gesto fez: um arrasto (ou a palavra do duplo toque).
        const madeNow = !selection.isCollapsed && (g.native || dragged);
        if (!madeNow) {
          selection.removeAllRanges();
          if (g.hit) openAnnot(g.hit, clientX, clientY);
          return;
        }
        if (MARKUP_TOOLS.has(tool)) addMarkup(tool, selectionParts());
        else if (tool === 'select') selectionPopup(clientX, clientY);
      }, 0);
    } else endDraw(event);
  });

  window.addEventListener('pointercancel', (event) => {
    endTouch(event);
    if (gesture?.pointerId === event.pointerId) dropGesture();
  });

  // No iPad, o iOS faz a própria seleção de texto com a caneta segurada ou com o dedo, e isso virava marcação.
  // Só a seleção que este app faz (arrasto ou duplo toque) é aceita.
  document.addEventListener('selectstart', (event) => {
    if (!document.body.classList.contains('ipad')) return;
    if (gesture?.kind === 'textselect' && gesture.native) return;
    event.preventDefault();
  });

  viewer.scroller.addEventListener('pointermove', (event) => {
    if (gesture || tool !== 'select' || !store.state) return;
    const page = viewer.pageFrom(event.target);
    if (!page) return;
    const hit = topHit(page, viewer.toPdf(page, event.clientX, event.clientY));
    page.div.classList.toggle('over-item', !!hit && (!TEXT_MARKUPS.includes(hit.type) || !!hit.area));
    page.div.title = hit?.text && hit.type !== 'text' ? hit.text : '';
  });

  setTool('select');

  return {
    setTool,
    setPenOnly,
    get penOnly() {
      return penOnly;
    },
    get tool() {
      return tool;
    },
    set stampLabel(value) {
      stampLabel = value;
    },
    get stampLabel() {
      return stampLabel;
    },
    setImage(image) {
      pendingImage = image;
    },
    openAnnot,
    select,
    finishEditor,
    addMarkupFromSelection: (type) => addMarkup(type, selectionParts()),
    deleteSelected() {
      if (!viewer.selected) return false;
      store.remove(viewer.selected);
      select(null);
      hidePopup();
      return true;
    },
    boundsOf: (a) => annotBounds(a),
  };
}
