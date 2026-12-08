// Leitura e gravação do PDF com pdf-lib.
//
// Estratégia: `base` é o arquivo como foi aberto. As anotações que sabemos editar são
// "levantadas" para o modelo do aplicativo e escondidas só na cópia exibida na tela.
// Ao salvar, o que não mudou fica intacto no arquivo; o que mudou ou foi criado é
// gravado como anotação PDF padrão, com aparência própria, visível em qualquer leitor.

import {
  TEXT_MARKUPS,
  annotBounds,
  hexToRgb,
  inkOutline,
  localFrame,
  normRect,
  quadPoints,
  rgbToHex,
  round,
  uid,
  wrapText,
} from './geometry.js';

const SUBTYPE_TO_TYPE = {
  Highlight: 'highlight',
  Underline: 'underline',
  StrikeOut: 'strikeout',
  Squiggly: 'squiggly',
  Text: 'note',
  Ink: 'ink',
  Square: 'rect',
  Circle: 'ellipse',
  Line: 'line',
  FreeText: 'text',
  Stamp: 'stamp',
};

// Tipos que, vindos de outro programa, podemos recriar sem perder o essencial.
const FOREIGN_EDITABLE = new Set(['Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Text', 'Ink', 'Square', 'Circle', 'Line']);

const TYPE_TO_SUBTYPE = {
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'StrikeOut',
  squiggly: 'Squiggly',
  note: 'Text',
  ink: 'Ink',
  rect: 'Square',
  cover: 'Square',
  ellipse: 'Circle',
  line: 'Line',
  text: 'FreeText',
  stamp: 'Stamp',
  image: 'Stamp',
};

const DATA_KEY = 'GrifoData';
const BOOKMARKS_KEY = 'GrifoBookmarks';

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function createPdfIO(PDFLib) {
  const {
    PDFDocument,
    PDFName,
    PDFString,
    PDFHexString,
    PDFNumber,
    PDFArray,
    PDFDict,
    PDFRef,
    StandardFonts,
    LineCapStyle,
    LineJoinStyle,
    TextRenderingMode,
    degrees,
    pushGraphicsState,
    popGraphicsState,
    setFillingRgbColor,
    setStrokingRgbColor,
    setLineWidth,
    setLineCap,
    setLineJoin,
    moveTo,
    lineTo,
    appendBezierCurve,
    closePath,
    fill,
    stroke,
    fillAndStroke,
    setGraphicsState,
    concatTransformationMatrix,
    drawObject,
    beginText,
    endText,
    setFontAndSize,
    setTextMatrix,
    showText,
    setTextRenderingMode,
    setCharacterSqueeze,
  } = PDFLib;

  const N = (name) => PDFName.of(name);
  const load = (bytes) => PDFDocument.load(bytes, { updateMetadata: false });
  const refKey = (ref) => `${ref.objectNumber} ${ref.generationNumber}`;
  const keyRef = (key) => PDFRef.of(...key.split(' ').map(Number));

  // ---------------------------------------------------------------- leitura

  const textOf = (dict, key) => {
    const v = dict.lookup(N(key));
    return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : '';
  };
  const nameOf = (dict, key) => {
    const v = dict.lookup(N(key));
    return v instanceof PDFName ? v.decodeText() : '';
  };
  const numOf = (dict, key, fallback) => {
    const v = dict.lookup(N(key));
    return v instanceof PDFNumber ? v.asNumber() : fallback;
  };
  const numsOf = (value) =>
    value instanceof PDFArray
      ? value.asArray().map((_, i) => {
          const n = value.lookup(i);
          return n instanceof PDFNumber ? n.asNumber() : 0;
        })
      : null;
  const arrOf = (dict, key) => numsOf(dict.lookup(N(key)));

  const colorOf = (dict, key) => {
    const c = arrOf(dict, key);
    if (!c) return null;
    if (c.length === 1) return rgbToHex([c[0], c[0], c[0]]);
    if (c.length === 3) return rgbToHex(c);
    if (c.length === 4) return rgbToHex([0, 1, 2].map((i) => (1 - c[i]) * (1 - c[3])));
    return null;
  };

  const dateOf = (dict, key) => {
    const v = dict.lookup(N(key));
    try {
      return v instanceof PDFString || v instanceof PDFHexString ? v.decodeDate().getTime() : 0;
    } catch {
      return 0;
    }
  };

  const widthOf = (dict) => {
    const bs = dict.lookup(N('BS'));
    if (bs instanceof PDFDict) return numOf(bs, 'W', 1);
    const border = arrOf(dict, 'Border');
    return border?.[2] ?? 1;
  };

  function parseData(dict) {
    try {
      const raw = textOf(dict, DATA_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function parseAnnot(dict, pageIndex) {
    const subtype = nameOf(dict, 'Subtype');
    const type = SUBTYPE_TO_TYPE[subtype];
    const rect = arrOf(dict, 'Rect');
    if (!type || !rect || rect.length !== 4) return null;
    if (numOf(dict, 'F', 0) & (2 | 64 | 128)) return null; // oculta, somente leitura ou travada

    let data = parseData(dict);
    // Se outro programa moveu a anotação, nossos dados extras ficaram velhos.
    if (data && (!data.rect || data.rect.some((v, i) => Math.abs(v - normRect(rect)[i]) > 1.5))) data = null;
    if (!data && !FOREIGN_EDITABLE.has(subtype)) return null;

    const base = {
      id: textOf(dict, 'NM') || uid(),
      page: pageIndex,
      type: data?.type ?? type,
      color: colorOf(dict, 'C') ?? '#ffd400',
      opacity: numOf(dict, 'CA', 1),
      text: textOf(dict, 'Contents'),
      author: textOf(dict, 'T'),
      created: dateOf(dict, 'CreationDate') || dateOf(dict, 'M'),
      modified: dateOf(dict, 'M'),
      replies: [],
    };

    if (data) {
      const { rect: stored, ...extras } = data;
      const usesRect = !TEXT_MARKUPS.includes(data.type) && data.type !== 'ink' && data.type !== 'line';
      return { ...base, ...extras, ...(usesRect ? { rect: stored } : {}) };
    }

    if (TEXT_MARKUPS.includes(type)) {
      const qp = arrOf(dict, 'QuadPoints');
      const quads = [];
      for (let i = 0; qp && i + 7 < qp.length; i += 8) quads.push(qp.slice(i, i + 8));
      if (!quads.length) return null;
      return { ...base, quads, quoted: '' };
    }
    if (type === 'note') return { ...base, rect: [rect[0], rect[3] - 20, rect[0] + 20, rect[3]] };
    if (type === 'ink') {
      const list = dict.lookup(N('InkList'));
      if (!(list instanceof PDFArray)) return null;
      const strokes = [];
      for (let i = 0; i < list.size(); i += 1) {
        const flat = numsOf(list.lookup(i)) ?? [];
        const pts = [];
        for (let j = 0; j + 1 < flat.length; j += 2) pts.push([flat[j], flat[j + 1]]);
        if (pts.length) strokes.push(pts);
      }
      return strokes.length ? { ...base, strokes, width: widthOf(dict) } : null;
    }
    if (type === 'line') {
      const l = arrOf(dict, 'L');
      if (!l) return null;
      const le = dict.lookup(N('LE'));
      const arrow = le instanceof PDFArray && String(le.get(1)).includes('Arrow');
      return { ...base, from: [l[0], l[1]], to: [l[2], l[3]], arrow, width: widthOf(dict) };
    }
    const interior = colorOf(dict, 'IC');
    return { ...base, rect: normRect(rect), width: widthOf(dict), fill: interior };
  }

  function pageAnnotEntries(doc, pageIndex) {
    const arr = doc.getPage(pageIndex).node.Annots();
    if (!arr) return [];
    return arr
      .asArray()
      .map((item) => ({ item, dict: doc.context.lookup(item) }))
      .filter((e) => e.item instanceof PDFRef && e.dict instanceof PDFDict);
  }

  /** Lê as anotações editáveis das páginas pedidas (todas, se omitido). */
  function readAnnots(doc, pageIndices) {
    const annots = [];
    const lifted = [];
    const indices = pageIndices ?? doc.getPageIndices();
    for (const pageIndex of indices) {
      const entries = pageAnnotEntries(doc, pageIndex);
      const byRef = new Map();
      for (const { item, dict } of entries) {
        if (dict.has(N('IRT'))) continue;
        const model = parseAnnot(dict, pageIndex);
        if (!model) continue;
        model.src = [refKey(item)];
        const popup = dict.get(N('Popup'));
        if (popup instanceof PDFRef) model.src.push(refKey(popup));
        byRef.set(refKey(item), model);
        annots.push(model);
      }
      for (const { item, dict } of entries) {
        const irt = dict.get(N('IRT'));
        if (!(irt instanceof PDFRef) || nameOf(dict, 'Subtype') !== 'Text') continue;
        const parent = byRef.get(refKey(irt));
        if (!parent || dict.has(N('State'))) continue;
        parent.replies.push({ author: textOf(dict, 'T'), text: textOf(dict, 'Contents'), created: dateOf(dict, 'M') });
        parent.src.push(refKey(item));
        const popup = dict.get(N('Popup'));
        if (popup instanceof PDFRef) parent.src.push(refKey(popup));
      }
    }
    for (const a of annots) lifted.push(...a.src);
    return { annots, lifted };
  }

  function readBookmarks(doc) {
    try {
      const v = doc.catalog.lookup(N(BOOKMARKS_KEY));
      return v instanceof PDFHexString || v instanceof PDFString ? JSON.parse(v.decodeText()) : [];
    } catch {
      return [];
    }
  }

  async function open(bytes) {
    const doc = await load(bytes);
    const { annots, lifted } = readAnnots(doc);
    return { annots, lifted, bookmarks: readBookmarks(doc), pageCount: doc.getPageCount() };
  }

  function stripRefs(doc, remove, destroy) {
    if (!remove.size) return;
    for (const page of doc.getPages()) {
      const arr = page.node.Annots();
      if (!arr) continue;
      for (let i = arr.size() - 1; i >= 0; i -= 1) {
        const item = arr.get(i);
        if (item instanceof PDFRef && remove.has(refKey(item))) arr.remove(i);
      }
    }
    if (destroy) for (const key of remove) doc.context.delete(keyRef(key));
  }

  /** Cópia para a tela, sem as anotações que o aplicativo desenha por conta própria. */
  async function displayBytes(base, lifted) {
    if (!lifted.length) return base;
    const doc = await load(base);
    stripRefs(doc, new Set(lifted), false);
    return doc.save({ updateFieldAppearances: false });
  }

  // ---------------------------------------------------------------- gravação

  function canEncode(font, text) {
    try {
      font.encodeText(text.replace(/[\r\n\t]/g, ' '));
      return true;
    } catch {
      return false;
    }
  }

  function sanitize(font, text) {
    return [...text.replace(/[\r\n\t]/g, ' ')].map((ch) => (canEncode(font, ch) ? ch : '?')).join('');
  }

  async function fontFor(res, name) {
    res.fonts[name] ??= await res.doc.embedFont(StandardFonts[name]);
    return res.fonts[name];
  }

  function ellipsePath(x1, y1, x2, y2) {
    const k = 0.5522847498;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const rx = (x2 - x1) / 2;
    const ry = (y2 - y1) / 2;
    return [
      moveTo(cx + rx, cy),
      appendBezierCurve(cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry),
      appendBezierCurve(cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy),
      appendBezierCurve(cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry),
      appendBezierCurve(cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy),
      closePath(),
    ];
  }

  const rectPath = (x1, y1, x2, y2) => [moveTo(x1, y1), lineTo(x2, y1), lineTo(x2, y2), lineTo(x1, y2), closePath()];

  const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

  function markupOps(a) {
    const color = hexToRgb(a.color);
    const ops = [];
    for (const quad of a.quads) {
      const [ul, ur, ll, lr] = quadPoints(quad);
      const height = Math.hypot(ul[0] - ll[0], ul[1] - ll[1]) || 10;
      if (a.type === 'highlight') {
        ops.push(setFillingRgbColor(...color), moveTo(...ul), lineTo(...ur), lineTo(...lr), lineTo(...ll), closePath(), fill());
        continue;
      }
      const thickness = Math.max(0.7, height * 0.075);
      ops.push(setStrokingRgbColor(...color), setLineWidth(thickness));
      if (a.type === 'squiggly') {
        const length = Math.hypot(lr[0] - ll[0], lr[1] - ll[1]);
        const amp = Math.max(1, height * 0.1);
        const steps = Math.max(2, Math.round(length / (amp * 1.6)));
        for (let i = 0; i <= steps; i += 1) {
          const bottom = lerp(ll, lr, i / steps);
          const top = lerp(ul, ur, i / steps);
          const p = lerp(bottom, top, (i % 2 ? amp * 1.6 : amp * 0.3) / height);
          ops.push(i ? lineTo(...p) : moveTo(...p));
        }
      } else {
        const t = a.type === 'underline' ? 0.08 : 0.5;
        ops.push(moveTo(...lerp(ll, ul, t)), lineTo(...lerp(lr, ur, t)));
      }
      ops.push(stroke());
    }
    return ops;
  }

  async function textBoxContent(a, res, frame) {
    const size = a.fontSize || 12;
    const font = await fontFor(res, 'Helvetica');
    const ops = [];
    const resources = {};
    if (a.fill) ops.push(setFillingRgbColor(...hexToRgb(a.fill)), ...rectPath(0, 0, frame.w, frame.h), fill());
    const text = a.text || '';
    if (text.split(/\r?\n/).every((line) => canEncode(font, line))) {
      const lines = wrapText(text, frame.w - 6, (s) => font.widthOfTextAtSize(sanitize(font, s), size));
      resources.Font = { F0: font.ref };
      ops.push(beginText(), setFillingRgbColor(...hexToRgb(a.color)), setFontAndSize('F0', size));
      lines.forEach((line, i) => {
        ops.push(setTextMatrix(1, 0, 0, 1, 3, frame.h - 3 - size * (0.85 + i * 1.2)), showText(font.encodeText(sanitize(font, line))));
      });
      ops.push(endText());
    } else if (res.rasterizeText) {
      // Letras fora do alfabeto da fonte padrão (grego, símbolos, emoji): grava como imagem.
      const png = await res.rasterizeText({ text, size, color: a.color, width: frame.w, height: frame.h });
      const image = await res.doc.embedPng(png);
      resources.XObject = { Im0: image.ref };
      ops.push(pushGraphicsState(), concatTransformationMatrix(frame.w, 0, 0, frame.h, 0, 0), drawObject('Im0'), popGraphicsState());
    }
    return { ops, resources };
  }

  async function stampContent(a, res, frame) {
    const font = await fontFor(res, 'HelveticaBold');
    const label = sanitize(font, a.label || 'OK');
    const color = hexToRgb(a.color);
    let size = frame.h * 0.5;
    const max = frame.w - 14;
    const width = font.widthOfTextAtSize(label, size);
    if (width > max) size *= max / width;
    const ops = [
      setFillingRgbColor(1, 1, 1),
      setStrokingRgbColor(...color),
      setLineWidth(2),
      ...rectPath(1.5, 1.5, frame.w - 1.5, frame.h - 1.5),
      fillAndStroke(),
      beginText(),
      setFillingRgbColor(...color),
      setFontAndSize('F0', size),
      setTextMatrix(1, 0, 0, 1, (frame.w - font.widthOfTextAtSize(label, size)) / 2, (frame.h - size * 0.72) / 2),
      showText(font.encodeText(label)),
      endText(),
    ];
    return { ops, resources: { Font: { F0: font.ref } } };
  }

  async function imageContent(a, res, frame) {
    const bytes = base64ToBytes(a.image.slice(a.image.indexOf(',') + 1));
    const image = a.image.startsWith('data:image/jpeg') ? await res.doc.embedJpg(bytes) : await res.doc.embedPng(bytes);
    return {
      ops: [pushGraphicsState(), concatTransformationMatrix(frame.w, 0, 0, frame.h, 0, 0), drawObject('Im0'), popGraphicsState()],
      resources: { XObject: { Im0: image.ref } },
    };
  }

  /** Traço com espessura variável: o contorno de cada trecho, preenchido. */
  function inkFillOps(a, color) {
    const ops = [setFillingRgbColor(...color)];
    a.strokes.forEach((points, i) => {
      for (const ring of inkOutline(points, a.widths[i] ?? [])) {
        ring.forEach((p, k) => ops.push(k ? lineTo(...p) : moveTo(...p)));
        ops.push(closePath(), fill());
      }
    });
    return ops;
  }

  async function appearanceFor(a, res, rect) {
    const color = hexToRgb(a.color);
    const state = { Type: 'ExtGState', ca: a.opacity ?? 1, CA: a.opacity ?? 1 };
    if (a.type === 'highlight' || a.marker) state.BM = 'Multiply';
    let resources = {};
    let ops = [];

    if (TEXT_MARKUPS.includes(a.type)) ops = markupOps(a);
    else if (a.type === 'rect' || a.type === 'ellipse' || a.type === 'cover') {
      const w = a.type === 'cover' ? 0 : a.width || 2;
      const [x1, y1, x2, y2] = normRect(a.rect);
      const args = [x1 + w / 2, y1 + w / 2, x2 - w / 2, y2 - w / 2];
      const path = a.type === 'ellipse' ? ellipsePath(...args) : rectPath(...args);
      if (a.type === 'cover') ops = [setFillingRgbColor(...color), ...path, fill()];
      else if (a.fill) {
        ops = [setFillingRgbColor(...hexToRgb(a.fill)), setStrokingRgbColor(...color), setLineWidth(w), ...path, fillAndStroke()];
      } else ops = [setStrokingRgbColor(...color), setLineWidth(w), ...path, stroke()];
    } else if (a.type === 'ink') {
      ops = a.widths ? inkFillOps(a, color) : [setStrokingRgbColor(...color), setLineWidth(a.width || 2), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round)];
      for (const points of a.widths ? [] : a.strokes) {
        ops.push(moveTo(...points[0]));
        for (const p of points.length > 1 ? points.slice(1) : points) ops.push(lineTo(...p));
        ops.push(stroke());
      }
    } else if (a.type === 'line') {
      const w = a.width || 2;
      ops = [setStrokingRgbColor(...color), setLineWidth(w), setLineCap(LineCapStyle.Round), moveTo(...a.from), lineTo(...a.to), stroke()];
      if (a.arrow) {
        const angle = Math.atan2(a.to[1] - a.from[1], a.to[0] - a.from[0]);
        const size = w * 4 + 3;
        const head = (d) => [a.to[0] - size * Math.cos(angle + d), a.to[1] - size * Math.sin(angle + d)];
        ops.push(moveTo(...head(0.45)), lineTo(...a.to), lineTo(...head(-0.45)), stroke());
      }
    } else if (a.type === 'note') {
      const [x, y, x2, y2] = normRect(a.rect);
      const w = x2 - x;
      const h = y2 - y;
      ops = [
        setFillingRgbColor(...color),
        setStrokingRgbColor(0.25, 0.25, 0.25),
        setLineWidth(0.8),
        ...rectPath(x + 1, y + 1, x2 - 1, y2 - 1),
        fillAndStroke(),
      ];
      for (const t of [0.3, 0.5, 0.7]) ops.push(moveTo(x + w * 0.2, y + h * t), lineTo(x + w * 0.8, y + h * t), stroke());
    } else {
      const frame = localFrame(a.rect, a.rot);
      const build = a.type === 'text' ? textBoxContent : a.type === 'stamp' ? stampContent : imageContent;
      const content = await build(a, res, frame);
      resources = content.resources;
      ops = [pushGraphicsState(), concatTransformationMatrix(...frame.matrix), ...content.ops, popGraphicsState()];
    }

    const form = res.doc.context.formXObject([pushGraphicsState(), setGraphicsState('GS0'), ...ops, popGraphicsState()], {
      BBox: res.doc.context.obj(rect),
      Resources: res.doc.context.obj({ ...resources, ExtGState: { GS0: state } }),
    });
    return res.doc.context.register(form);
  }

  async function writeAnnot(a, res) {
    const { doc } = res;
    const { context } = doc;
    const page = doc.getPage(a.page);
    const rect = annotBounds(a).map(round);
    const dict = context.obj({ Type: 'Annot', Subtype: TYPE_TO_SUBTYPE[a.type], Rect: rect, F: 4 });
    const set = (key, value) => dict.set(N(key), value);

    set('NM', PDFString.of(a.id.replace(/[^\w-]/g, '')));
    set('Contents', PDFHexString.fromText(a.text || ''));
    set('T', PDFHexString.fromText(a.author || ''));
    set('M', PDFString.fromDate(new Date(a.modified || Date.now())));
    set('CreationDate', PDFString.fromDate(new Date(a.created || Date.now())));
    set('C', context.obj(hexToRgb(a.type === 'text' && a.fill ? a.fill : a.color)));
    if ((a.opacity ?? 1) < 1) set('CA', PDFNumber.of(a.opacity));

    const extras = { type: a.type, rect, color: a.color };
    for (const key of ['quoted', 'rot', 'fontSize', 'fill', 'label', 'image', 'area', 'marker']) {
      if (a[key] !== undefined && a[key] !== null) extras[key] = a[key];
    }

    if (TEXT_MARKUPS.includes(a.type)) {
      set('QuadPoints', context.obj(a.quads.flat().map(round)));
      extras.quads = a.quads.map((q) => q.map(round));
    } else if (a.type === 'ink') {
      set('InkList', context.obj(a.strokes.map((s) => s.flat().map(round))));
      set('BS', context.obj({ W: a.width || 2 }));
      extras.width = a.width;
      extras.strokes = a.strokes.map((s) => s.map((p) => p.map(round)));
      if (a.widths) extras.widths = a.widths.map((ws) => ws.map(round));
    } else if (a.type === 'line') {
      set('L', context.obj([...a.from, ...a.to].map(round)));
      set('BS', context.obj({ W: a.width || 2 }));
      set('LE', context.obj(['None', a.arrow ? 'OpenArrow' : 'None']));
      Object.assign(extras, { width: a.width, from: a.from.map(round), to: a.to.map(round), arrow: !!a.arrow });
    } else {
      extras.rect = rect;
      if (a.type === 'rect' || a.type === 'ellipse' || a.type === 'cover') {
        set('BS', context.obj({ W: a.type === 'cover' ? 0 : a.width || 2 }));
        if (a.fill || a.type === 'cover') set('IC', context.obj(hexToRgb(a.type === 'cover' ? a.color : a.fill)));
        extras.width = a.width;
      }
      if (a.type === 'note') set('Name', N('Note'));
      if (a.type === 'text') {
        const rgbOps = hexToRgb(a.color).map(round).join(' ');
        set('DA', PDFString.of(`${rgbOps} rg /Helv ${a.fontSize || 12} Tf`));
        if ((a.rot || 0) !== 0) set('Rotate', PDFNumber.of(a.rot));
      }
      if (a.type === 'stamp') set('Name', N('GrifoStamp'));
    }

    set(DATA_KEY, PDFHexString.fromText(JSON.stringify(extras)));
    set('AP', context.obj({ N: await appearanceFor(a, res, rect) }));

    const ref = context.register(dict);
    page.node.addAnnot(ref);
    const refs = [refKey(ref)];

    for (const reply of a.replies ?? []) {
      const child = context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [rect[0], rect[1], rect[0], rect[1]], F: 28, RT: 'R' });
      child.set(N('IRT'), ref);
      child.set(N('Contents'), PDFHexString.fromText(reply.text || ''));
      child.set(N('T'), PDFHexString.fromText(reply.author || ''));
      child.set(N('M'), PDFString.fromDate(new Date(reply.created || Date.now())));
      const childRef = context.register(child);
      page.node.addAnnot(childRef);
      refs.push(refKey(childRef));
    }
    return refs;
  }

  function applyForm(doc, formValues) {
    const names = Object.keys(formValues ?? {});
    if (!names.length) return;
    const form = doc.getForm();
    for (const name of names) {
      const value = formValues[name];
      try {
        const field = form.getField(name);
        const kind = field.constructor.name;
        if (field.setText) field.setText(String(value ?? ''));
        else if (kind === 'PDFCheckBox') value ? field.check() : field.uncheck();
        else if (field.select && value) field.select(String(value));
      } catch (err) {
        console.warn(`Campo de formulário não gravado: ${name}`, err);
      }
    }
  }

  /** Gera o PDF final: base + estado atual das anotações. Nada é acrescentado além disso. */
  async function exportBytes(base, state, { rasterizeText } = {}) {
    const doc = await load(base);
    const keep = new Set();
    for (const a of state.annots) if (a.src && !a.dirty) a.src.forEach((k) => keep.add(k));
    stripRefs(doc, new Set((state.lifted ?? []).filter((k) => !keep.has(k))), true);

    const res = { doc, fonts: {}, rasterizeText };
    for (const a of state.annots) {
      if (a.src && !a.dirty) continue;
      await writeAnnot(a, res);
    }

    if (state.bookmarks?.length) doc.catalog.set(N(BOOKMARKS_KEY), PDFHexString.fromText(JSON.stringify(state.bookmarks)));
    else doc.catalog.delete(N(BOOKMARKS_KEY));

    applyForm(doc, state.formValues);
    return doc.save();
  }

  // ---------------------------------------------------------------- páginas

  /** Reconstrói a árvore de páginas na ordem dada (referências são preservadas). */
  function setPageRefs(doc, refs) {
    const { context, catalog } = doc;
    for (const ref of refs) {
      const leaf = context.lookup(ref);
      for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
        if (!leaf.get(N(key))) {
          const inherited = leaf.getInheritableAttribute?.(N(key));
          if (inherited) leaf.set(N(key), inherited);
        }
      }
    }
    const rootRef = catalog.get(N('Pages'));
    const root = context.lookup(rootRef);
    for (const ref of refs) context.lookup(ref).set(N('Parent'), rootRef);
    root.set(N('Kids'), context.obj(refs));
    root.set(N('Count'), PDFNumber.of(refs.length));
  }

  async function rotatePages(bytes, indices, delta) {
    const doc = await load(bytes);
    for (const i of indices) {
      const page = doc.getPage(i);
      page.setRotation(degrees((((page.getRotation().angle + delta) % 360) + 360) % 360));
    }
    return doc.save();
  }

  /** `order` lista os índices antigos na nova ordem; páginas ausentes são removidas. */
  async function reorderPages(bytes, order) {
    if (!order.length) throw new Error('O documento precisa ter ao menos uma página.');
    const doc = await load(bytes);
    const refs = doc.getPages().map((p) => p.ref);
    setPageRefs(doc, order.map((i) => refs[i]));
    return doc.save();
  }

  async function spliceIn(doc, at, addPages) {
    const before = doc.getPages().map((p) => p.ref);
    for (const page of addPages) doc.addPage(page);
    const added = doc.getPages().slice(before.length).map((p) => p.ref);
    setPageRefs(doc, [...before.slice(0, at), ...added, ...before.slice(at)]);
    return added.length;
  }

  async function insertBlank(bytes, at, size) {
    const doc = await load(bytes);
    await spliceIn(doc, at, [size]);
    return doc.save();
  }

  /** Insere todas as páginas de outro PDF; devolve também as anotações que vieram junto. */
  async function insertFrom(bytes, at, otherBytes) {
    const doc = await load(bytes);
    const other = await load(otherBytes);
    const copied = await doc.copyPages(other, other.getPageIndices());
    const count = await spliceIn(doc, at, copied);
    const out = await doc.save();
    const reread = await load(out);
    const indices = Array.from({ length: count }, (_, i) => at + i);
    const { annots, lifted } = readAnnots(reread, indices);
    return { bytes: out, count, annots, lifted };
  }

  async function extractPages(bytes, indices) {
    const doc = await load(bytes);
    const out = await PDFDocument.create();
    const pages = await out.copyPages(doc, indices);
    for (const page of pages) out.addPage(page);
    return out.save();
  }

  async function mergeDocs(list) {
    const out = await PDFDocument.create();
    for (const bytes of list) {
      const doc = await load(bytes);
      const pages = await out.copyPages(doc, doc.getPageIndices());
      for (const page of pages) out.addPage(page);
    }
    return out.save();
  }

  async function imagesToPdf(images) {
    const out = await PDFDocument.create();
    for (const { bytes, type } of images) {
      const image = type === 'image/jpeg' ? await out.embedJpg(bytes) : await out.embedPng(bytes);
      const scale = Math.min(1, 842 / Math.max(image.width, image.height));
      const page = out.addPage([image.width * scale, image.height * scale]);
      page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    }
    return out.save();
  }

  /**
   * Acrescenta texto invisível reconhecido por OCR.
   * words: [{ text, start: [x,y], end: [x,y], height }] em pontos PDF (linha de base).
   */
  async function addTextLayer(bytes, pages) {
    const doc = await load(bytes);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const { index, words } of pages) {
      if (!words.length) continue;
      const page = doc.getPage(index);
      const key = page.node.newFontDictionary('GrifoOCR', font.ref);
      const ops = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
      for (const word of words) {
        const text = sanitize(font, word.text);
        const size = Math.max(2, word.height);
        const dx = word.end[0] - word.start[0];
        const dy = word.end[1] - word.start[1];
        const length = Math.hypot(dx, dy);
        const natural = font.widthOfTextAtSize(text, size);
        if (!length || !natural) continue;
        const cos = dx / length;
        const sin = dy / length;
        ops.push(
          setFontAndSize(key, size),
          setCharacterSqueeze((length / natural) * 100),
          setTextMatrix(cos, sin, -sin, cos, word.start[0], word.start[1]),
          showText(font.encodeText(`${text} `)),
        );
      }
      ops.push(endText(), popGraphicsState());
      // Isola o conteúdo original para que uma transformação pendente não desloque o texto.
      page.node.normalize();
      page.node.wrapContentStreams(
        doc.context.register(doc.context.contentStream([pushGraphicsState()])),
        doc.context.register(doc.context.contentStream([popGraphicsState()])),
      );
      page.node.addContentStream(doc.context.register(doc.context.contentStream(ops)));
    }
    return doc.save();
  }

  return {
    open,
    readAnnots,
    displayBytes,
    exportBytes,
    rotatePages,
    reorderPages,
    insertBlank,
    insertFrom,
    extractPages,
    mergeDocs,
    imagesToPdf,
    addTextLayer,
  };
}
