import { RangeSet, StateEffect, StateField } from '@codemirror/state';
import { EditorView, ViewPlugin, WidgetType, Decoration } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';

const TABLE = 'Table', IMAGE = 'Image', FENCE = 'FencedCode', PARAGRAPH = 'Paragraph';
const MERMAID = 'mermaid', INCLUDE = 'include', CODE_INFO = 'CodeInfo';
const embed = /^!(?:\[\[[^\]\n]+\]\]|include\s+"[^"\n]+")\s*$/i;
const spacedPath = /^\([^()<>"'\r\n]+\.\w+\)/;
const PATH_LIMIT = 4096, CLOSE = ']';
const MAX_BLOCK = 64 * 1024, MAX_EMBEDS = 12, TYPING_DELAY = 220;
const schedule = StateEffect.define();
const widgets = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(schedule)) return effect.value;
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: field => EditorView.decorations.from(field)
});

class Preview extends WidgetType {
  constructor(kind, text, inline, editing, options) {
    super();
    Object.assign(this, { kind, text, inline, editing, options });
  }
  eq(other) {
    return this.kind === other.kind && this.text === other.text && this.inline === other.inline &&
      this.editing === other.editing && this.options === other.options;
  }
  toDOM(view) {
    const node = document.createElement(this.inline || this.editing ? 'span' : 'div');
    const controller = new AbortController();
    node.className = 'lm-preview' + (this.inline ? ' inline' : '') + (this.editing ? ' editing' : '');
    node.title = '点击编辑 Markdown';
    node.onmousedown = event => {
      event.preventDefault();
      const end = view.posAtDOM(node);
      const start = this.editing ? end - this.text.length : end;
      let target = Math.max(0, start);
      const cell = event.target.closest('td, th');
      if (cell && this.kind === TABLE) {
        const lines = this.text.split('\n');
        const row = cell.parentElement.rowIndex;
        const line = row ? row + 1 : row;
        const columns = lines[line]?.split(/(?<!\\)\|/) || [];
        const skip = columns[0]?.trim() ? 0 : 1;
        target += lines.slice(0, line).reduce((n, s) => n + s.length + 1, 0);
        target += columns.slice(0, cell.cellIndex + skip).reduce((n, s) => n + s.length + 1, 0);
      }
      view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, target) }, scrollIntoView: true });
      view.focus();
    };
    const { signal } = controller;
    const measure = () => { if (!signal.aborted) view.requestMeasure(); };
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    const draw = () => {
      this.options.render(node, this.text, { ...this.options, signal, onLayout: measure }).catch(error => {
        if (!signal.aborted) node.textContent = error.message;
      });
    };
    const timer = setTimeout(draw, this.editing && this.kind !== TABLE ? TYPING_DELAY : 0);
    node.dispose = () => { clearTimeout(timer); controller.abort(); resize.disconnect(); };
    return node;
  }
  destroy(node) { node.dispose(); }
}

// 多行替换必须由 StateField 提供。只为视口附近的块建立组件，光标进入时就地展开源文。
function blocks(view, options) {
  const { doc, selection } = view.state;
  const result = [];
  let includes = 0;
  function add(kind, from, to) {
    if (to <= from || to - from > MAX_BLOCK) return;
    if (kind === INCLUDE && ++includes > MAX_EMBEDS) return;
    const editing = selection.ranges.some(r => r.head >= from && r.head <= to || r.anchor >= from && r.anchor <= to);
    const inline = doc.lineAt(from).from !== from || doc.lineAt(to).to !== to;
    const text = doc.sliceString(from, to);
    const widget = new Preview(kind, text, inline, editing, options);
    const block = !inline;
    // 正在编辑的块必须保留末行的原生换行边界，预览作为行内附件呈现在其下方。
    result.push(editing ? Decoration.widget({ widget, side: 1 }).range(to) :
      Decoration.replace({ widget, block, inclusive: block }).range(from, to));
  }
  syntaxTree(view.state).iterate({ ...view.viewport, enter({ name, from, to, node }) {
    if (name === IMAGE) {
      if (embed.test(doc.lineAt(from).text)) return false;
      if (doc.sliceString(to - 1, to) === CLOSE) {
        const suffix = spacedPath.exec(doc.sliceString(to, Math.min(doc.lineAt(to).to, to + PATH_LIMIT)));
        if (!suffix) return false;
        to += suffix[0].length;
      }
      add(name, from, to);
      return false;
    }
    if (name === TABLE) {
      add(name, from, to);
      return false;
    }
    if (name === FENCE) {
      const info = node.getChild(CODE_INFO);
      if (info && doc.sliceString(info.from, info.to).trim().toLowerCase() === MERMAID) add(MERMAID, from, to);
      return false;
    }
    if (name === PARAGRAPH) {
      const first = doc.lineAt(Math.max(view.viewport.from, from));
      const last = Math.min(view.viewport.to, to);
      for (let i = first.number; i <= doc.lines; i++) {
        const line = doc.line(i);
        if (line.from > last) break;
        if (line.length < MAX_BLOCK && embed.test(line.text)) add(INCLUDE, line.from, line.to);
      }
    }
  } });
  return Decoration.set(result, true);
}

export function liveBlocks(options) {
  const plugin = ViewPlugin.fromClass(class {
    constructor(view) { this.queue(view); }
    update(update) {
      if (update.docChanged || update.selectionSet || update.viewportChanged ||
          syntaxTree(update.state) !== syntaxTree(update.startState)) this.queue(update.view);
    }
    queue(view) {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        if (view.composing) return;
        const decorations = blocks(view, options);
        if (!RangeSet.eq([view.state.field(widgets)], [decorations])) view.dispatch({ effects: schedule.of(decorations) });
      });
    }
    destroy() { cancelAnimationFrame(this.frame); }
  });
  return [widgets, plugin];
}
