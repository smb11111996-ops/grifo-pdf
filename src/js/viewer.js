// Visualizador: páginas desenhadas sob demanda, camada de texto, links e formulários.
import { pdfjs } from './lib.js';
import { drawPage, screenRect, svg, toScreen } from './overlay.js';
import { quadPoints } from './geometry.js';
import { el } from './ui.js';

const CSS_UNITS = 96 / 72;
const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
const KEEP_AROUND = 6;

export class Viewer extends EventTarget {
  pdf = null;
  pages = [];
  scale = 1; // 1 = 100 %
  rotation = 0; // giro só de visualização
  selected = null;
  locked = false; // zoom travado: pinça com os dedos não altera o tamanho
  revealed = new Set();
  searchMarks = new Map(); // página -> [{ quad, current }]
  formValues = {};
  annots = [];
  #observer;
  #visible = new Set();
  #generation = 0;

  constructor(scroller, container) {
    super();
    this.scroller = scroller;
    this.container = container;
    let frame = 0;
    scroller.addEventListener('scroll', () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => this.dispatchEvent(new Event('pagechange')));
    });
    this.#observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number(entry.target.dataset.index);
          if (entry.isIntersecting) {
            this.#visible.add(index);
            this.#render(index);
          } else this.#visible.delete(index);
        }
        this.#release();
      },
      { root: scroller, rootMargin: '700px' },
    );
    document.addEventListener('selectionchange', () => {
      if (document.getSelection().isCollapsed) {
        for (const page of this.pages) page.textDiv?.classList.remove('selecting');
      }
    });
  }

  get count() {
    return this.pages.length;
  }

  async setDocument(pdf) {
    const keep = this.pdf ? this.position() : null;
    const old = this.pdf;
    const generation = ++this.#generation;
    const proxies = [];
    for (let start = 1; start <= pdf.numPages; start += 40) {
      const chunk = Array.from({ length: Math.min(40, pdf.numPages - start + 1) }, (_, i) => pdf.getPage(start + i));
      proxies.push(...(await Promise.all(chunk)));
    }
    if (generation !== this.#generation) return;

    this.#observer.disconnect();
    this.#visible.clear();
    for (const page of this.pages) page.renderTask?.cancel();
    this.pdf = pdf;
    this.searchMarks.clear();
    this.pages = proxies.map((proxy, index) => this.#createPage(proxy, index));
    this.container.replaceChildren(...this.pages.map((p) => p.div));
    this.#layout();
    for (const page of this.pages) this.#observer.observe(page.div);
    old?.loadingTask?.destroy();
    if (keep) this.restore(keep);
    this.dispatchEvent(new Event('pagechange'));
  }

  close() {
    this.#generation += 1;
    this.#observer.disconnect();
    this.pdf?.loadingTask?.destroy();
    this.pdf = null;
    this.pages = [];
    this.container.replaceChildren();
  }

  #createPage(proxy, index) {
    const canvas = el('canvas');
    const textDiv = el('div', { class: 'textLayer' });
    const markupLayer = svg('svg', { class: 'layer-markup' });
    const searchLayer = svg('svg', { class: 'layer-search' });
    const overLayer = svg('svg', { class: 'layer-over' });
    const links = el('div', { class: 'links' });
    const fields = el('div', { class: 'fields' });
    const catcher = el('div', { class: 'catcher' });
    const div = el('div', { class: 'page', dataset: { index } }, canvas, markupLayer, searchLayer, textDiv, links, fields, overLayer, catcher);
    div.addEventListener('pointerdown', () => textDiv.classList.add('selecting'));
    return { index, proxy, div, canvas, textDiv, markupLayer, searchLayer, overLayer, links, fields, viewport: null, key: '', renderTask: null };
  }

  #viewportFor(proxy) {
    return proxy.getViewport({ scale: this.scale * CSS_UNITS, rotation: (proxy.rotate + this.rotation) % 360 });
  }

  #layout() {
    for (const page of this.pages) {
      page.viewport = this.#viewportFor(page.proxy);
      page.div.style.width = `${Math.floor(page.viewport.width)}px`;
      page.div.style.height = `${Math.floor(page.viewport.height)}px`;
      page.div.style.setProperty('--total-scale-factor', page.viewport.scale * (page.proxy.userUnit || 1));
      for (const layer of [page.markupLayer, page.searchLayer, page.overLayer]) {
        layer.setAttribute('viewBox', `0 0 ${page.viewport.width} ${page.viewport.height}`);
      }
      this.drawAnnots(page.index);
      this.drawSearch(page.index);
      page.key = '';
    }
  }

  async #render(index) {
    const page = this.pages[index];
    if (!page) return;
    const key = `${this.scale}:${this.rotation}`;
    if (page.key === key) return;
    page.key = key;
    page.renderTask?.cancel();

    const { viewport, proxy } = page;
    // iPad: o Safari derruba a página se os canvas somarem muita memória; páginas ampliadas usam menos pixels.
    const limits = [window.devicePixelRatio || 1, 4096 / Math.max(viewport.width, viewport.height) || 1];
    if (document.body.classList.contains('ipad')) limits.push(Math.sqrt(8e6 / (viewport.width * viewport.height)));
    const ratio = Math.min(...limits);
    // Desenha fora da tela e troca no fim, para a página não piscar.
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    try {
      const annotations = await proxy.getAnnotations();
      const hasFields = annotations.some((a) => a.subtype === 'Widget');
      page.renderTask = proxy.render({
        canvas,
        viewport,
        transform: [ratio, 0, 0, ratio, 0, 0],
        annotationMode: hasFields ? pdfjs.AnnotationMode.ENABLE_FORMS : pdfjs.AnnotationMode.ENABLE,
      });
      await page.renderTask.promise;
      if (page.key !== key) return;
      page.canvas.replaceWith(canvas);
      page.canvas = canvas;

      page.textDiv.replaceChildren();
      const textLayer = new pdfjs.TextLayer({
        textContentSource: proxy.streamTextContent({ includeMarkedContent: true, disableNormalization: true }),
        container: page.textDiv,
        viewport,
      });
      await textLayer.render();
      if (page.key !== key) return;
      page.textDiv.append(el('div', { class: 'endOfContent' }));
      this.#addLinks(page, annotations);
      this.#addFields(page, annotations);
      this.dispatchEvent(new CustomEvent('rendered', { detail: { index } }));
    } catch (error) {
      if (error?.name !== 'RenderingCancelledException') {
        page.key = '';
        console.error(`Falha ao desenhar a página ${index + 1}`, error);
      }
    }
  }

  /** Libera a memória das páginas distantes. */
  #release() {
    if (!this.#visible.size) return;
    const keep = document.body.classList.contains('ipad') ? 2 : KEEP_AROUND; // no iPad, menos páginas na memória
    const min = Math.min(...this.#visible) - keep;
    const max = Math.max(...this.#visible) + keep;
    for (const page of this.pages) {
      if ((page.index >= min && page.index <= max) || !page.key) continue;
      page.renderTask?.cancel();
      page.canvas.width = 0;
      page.canvas.height = 0;
      page.textDiv.replaceChildren();
      page.links.replaceChildren();
      page.fields.replaceChildren();
      page.key = '';
    }
  }

  #addLinks(page, annotations) {
    page.links.replaceChildren(
      ...annotations
        .filter((a) => a.subtype === 'Link' && (a.url || a.unsafeUrl || a.dest))
        .map((a) => {
          const r = screenRect(page.viewport, a.rect);
          return el('a', {
            style: `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`,
            title: a.url || a.unsafeUrl || 'Ir para o trecho',
            onclick: (event) => {
              event.preventDefault();
              this.dispatchEvent(new CustomEvent('link', { detail: { url: a.url || a.unsafeUrl, dest: a.dest } }));
            },
          });
        }),
    );
  }

  #addFields(page, annotations) {
    const nodes = [];
    for (const a of annotations) {
      if (a.subtype !== 'Widget' || !a.fieldName || a.hidden || a.pushButton || a.fieldType === 'Sig') continue;
      const name = a.fieldName;
      const saved = this.formValues[name];
      const r = screenRect(page.viewport, a.rect);
      const commit = (value) => this.dispatchEvent(new CustomEvent('field', { detail: { name, value } }));
      let input;
      if (a.fieldType === 'Btn') {
        const radio = !!a.radioButton;
        const value = radio ? a.buttonValue : a.exportValue;
        const current = saved ?? a.fieldValue;
        input = el('input', {
          type: radio ? 'radio' : 'checkbox',
          name,
          checked: radio ? current === value : saved !== undefined ? !!saved : !!current && current !== 'Off',
          onchange: () => commit(radio ? value : input.checked),
        });
      } else if (a.fieldType === 'Ch') {
        const current = [saved ?? a.fieldValue].flat()[0];
        input = el(
          'select',
          { onchange: () => commit(input.value) },
          (a.options ?? []).map((o) => el('option', { value: o.exportValue, selected: o.exportValue === current }, o.displayValue)),
        );
      } else {
        input = el(a.multiLine ? 'textarea' : 'input', { onchange: () => commit(input.value) });
        input.value = saved ?? a.fieldValue ?? '';
        if (a.maxLen) input.maxLength = a.maxLen;
      }
      input.disabled = !!a.readOnly;
      input.title = a.alternativeText || name;
      input.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;font-size:${Math.max(8, Math.min(14 * this.scale, r.h * 0.65))}px`;
      nodes.push(input);
    }
    page.fields.replaceChildren(...nodes);
  }

  drawAnnots(index, override) {
    const page = this.pages[index];
    if (!page) return;
    let list = this.annots.filter((a) => a.page === index);
    if (override) {
      list = list.map((a) => (a.id === override.id ? override : a));
      if (!list.includes(override)) list.push(override);
    }
    drawPage(page, list, { selected: this.selected, revealed: this.revealed });
  }

  redraw() {
    for (const page of this.pages) this.drawAnnots(page.index);
  }

  drawSearch(index) {
    const page = this.pages[index];
    if (!page) return;
    page.searchLayer.replaceChildren(
      ...(this.searchMarks.get(index) ?? []).map(({ quad, current }) => {
        const [ul, ur, ll, lr] = quadPoints(quad).map((p) => toScreen(page.viewport, p));
        return svg('polygon', { points: [ul, ur, lr, ll].join(' '), fill: current ? '#ff9f1a' : '#7dd3fc', opacity: 0.75 });
      }),
    );
  }

  toPdf(page, clientX, clientY) {
    const box = page.div.getBoundingClientRect();
    return page.viewport.convertToPdfPoint(clientX - box.left, clientY - box.top);
  }

  toClient(page, point) {
    const box = page.div.getBoundingClientRect();
    const [x, y] = toScreen(page.viewport, point);
    return [x + box.left, y + box.top];
  }

  pageFrom(target) {
    const div = target instanceof Node ? (target.nodeType === 1 ? target : target.parentElement)?.closest('.page') : null;
    return div ? this.pages[Number(div.dataset.index)] : null;
  }

  currentIndex() {
    const view = this.scroller.getBoundingClientRect();
    const middle = view.top + view.height * 0.4;
    let best = 0;
    for (const page of this.pages) {
      const box = page.div.getBoundingClientRect();
      if (box.top <= middle) best = page.index;
      else break;
    }
    return best;
  }

  position() {
    const index = this.currentIndex();
    const page = this.pages[index];
    if (!page) return null;
    const view = this.scroller.getBoundingClientRect();
    const box = page.div.getBoundingClientRect();
    return { index, ratio: (view.top - box.top) / (box.height || 1) };
  }

  restore(position) {
    const page = this.pages[Math.min(position.index, this.count - 1)];
    if (!page) return;
    const view = this.scroller.getBoundingClientRect();
    const box = page.div.getBoundingClientRect();
    this.scroller.scrollTop += box.top - view.top + position.ratio * box.height;
  }

  /** Vai para a página; `point` (PDF) deixa o ponto visível. */
  scrollTo(index, point) {
    const page = this.pages[Math.max(0, Math.min(index, this.count - 1))];
    if (!page) return;
    const view = this.scroller.getBoundingClientRect();
    const box = page.div.getBoundingClientRect();
    let top = box.top - view.top - 10;
    if (point) top = box.top - view.top + toScreen(page.viewport, point)[1] - view.height * 0.35;
    this.scroller.scrollTop += top;
    this.dispatchEvent(new Event('pagechange'));
  }

  setScale(value) {
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, value));
    if (!this.pdf || Math.abs(scale - this.scale) < 0.001) return;
    const position = this.position();
    this.scale = scale;
    this.#relayout(position);
  }

  rotateView() {
    const position = this.position();
    this.rotation = (this.rotation + 90) % 360;
    this.#relayout(position);
  }

  relayout() {
    this.#relayout(this.position());
  }

  #relayout(position) {
    this.#layout();
    if (position) this.restore(position);
    for (const index of this.#visible) this.#render(index);
    this.dispatchEvent(new Event('scalechange'));
  }

  fit(mode, twoUp = false) {
    const page = this.pages[this.currentIndex()];
    if (!page) return;
    const base = page.proxy.getViewport({ scale: CSS_UNITS, rotation: (page.proxy.rotate + this.rotation) % 360 });
    const width = (this.scroller.clientWidth - (twoUp ? 46 : 32)) / (twoUp ? 2 : 1);
    const byWidth = width / base.width;
    this.setScale(mode === 'page' ? Math.min(byWidth, (this.scroller.clientHeight - 28) / base.height) : byWidth);
  }
}
