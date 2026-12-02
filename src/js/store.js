// Estado do documento aberto, com desfazer/refazer.
import { uid } from './geometry.js';

const LIMIT = 80;
const BYTES_BUDGET = 400 * 1024 * 1024;

function snapshot(state) {
  return {
    base: state.base, // imutável: só a referência
    annots: structuredClone(state.annots),
    lifted: [...state.lifted],
    bookmarks: structuredClone(state.bookmarks),
    formValues: { ...state.formValues },
  };
}

class Store extends EventTarget {
  doc = null; // { name, path }
  state = null;
  #undo = [];
  #redo = [];
  #version = 0;
  #counter = 0;
  #saved = 0;

  open(doc, state, { dirty = false } = {}) {
    this.doc = doc;
    this.state = { formValues: {}, bookmarks: [], lifted: [], annots: [], ...state };
    this.#undo = [];
    this.#redo = [];
    this.#version = this.#counter = 0;
    this.#saved = dirty ? -1 : 0;
  }

  get dirty() {
    return !!this.state && this.#version !== this.#saved;
  }

  get version() {
    return this.#version;
  }

  get canUndo() {
    return this.#undo.length > 0;
  }

  get canRedo() {
    return this.#redo.length > 0;
  }

  markSaved(version = this.#version) {
    this.#saved = version;
    this.#emit(false);
  }

  markUnsaved() {
    this.#saved = -1;
    this.#emit(false);
  }

  #emit(reload) {
    this.dispatchEvent(new CustomEvent('change', { detail: { reload } }));
  }

  #trim() {
    const bases = new Set();
    let bytes = 0;
    for (let i = this.#undo.length - 1; i >= 0; i -= 1) {
      const { base } = this.#undo[i].state;
      if (!bases.has(base)) {
        bases.add(base);
        bytes += base.byteLength;
      }
      if (bytes > BYTES_BUDGET || this.#undo.length - i > LIMIT) {
        this.#undo.splice(0, i + 1);
        return;
      }
    }
  }

  /** Aplica uma alteração que pode ser desfeita. */
  apply(mutate) {
    const before = { state: snapshot(this.state), version: this.#version };
    const baseBefore = this.state.base;
    mutate(this.state);
    this.#undo.push(before);
    this.#redo = [];
    this.#version = ++this.#counter;
    this.#trim();
    this.#emit(this.state.base !== baseBefore);
  }

  #travel(from, to) {
    const entry = from.pop();
    if (!entry) return;
    const baseBefore = this.state.base;
    to.push({ state: snapshot(this.state), version: this.#version });
    this.state = entry.state;
    this.#version = entry.version;
    this.#emit(this.state.base !== baseBefore);
  }

  undo() {
    this.#travel(this.#undo, this.#redo);
  }

  redo() {
    this.#travel(this.#redo, this.#undo);
  }

  find(id) {
    return this.state?.annots.find((a) => a.id === id) ?? null;
  }

  add(...annots) {
    const now = Date.now();
    const created = annots.map((a) => ({
      id: uid(),
      opacity: 1,
      text: '',
      author: localStorage.getItem('grifo.autor') || 'Eu',
      created: now,
      modified: now,
      replies: [],
      ...a,
    }));
    this.apply((s) => s.annots.push(...created));
    return created;
  }

  update(id, patch) {
    if (!this.find(id)) return;
    this.apply((s) => {
      const a = s.annots.find((x) => x.id === id);
      Object.assign(a, patch, { modified: Date.now(), dirty: true });
    });
  }

  remove(...ids) {
    const set = new Set(ids);
    if (!this.state.annots.some((a) => set.has(a.id))) return;
    this.apply((s) => {
      s.annots = s.annots.filter((a) => !set.has(a.id));
    });
  }
}

export const store = new Store();
