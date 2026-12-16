import { Compartment, EditorState, EditorSelection, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, placeholder } from '@codemirror/view';
import { history, historyKeymap, standardKeymap, undo, redo, isolateHistory } from '@codemirror/commands';
import { markdownKeymap } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { liveFormatting, readerMarkdown } from './format.js';
import { liveBlocks } from './blocks.js';
import { focusTable } from './table.js';

const highlight = StateEffect.define();
const match = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(highlight)) return effect.value;
    return tr.docChanged || tr.selection ? Decoration.none : value;
  },
  provide: field => EditorView.decorations.from(field)
});
const cursorAt = (doc, anchor, head = anchor) =>
  EditorSelection.single(Math.min(doc.length, anchor), Math.min(doc.length, head));
const readOnly = lock => [EditorState.readOnly.of(lock), EditorView.editable.of(!lock)];
const wrap = enabled => enabled ? EditorView.lineWrapping : [];
const BOTH = 'full';

/**
 * 每次只为当前标签保留一个视图。源码和实时编辑共享同一文档、选区和撤销记录。
 * @param {object} config 初始文档、视图选项和事件回调
 * @returns {object} 编辑器实例及操作接口
 */
export function mount(config) {
  const mode = new Compartment(), lock = new Compartment(), wrapping = new Compartment();
  let live = config.live, base = config.base, theme = config.theme;
  let typewriter = config.typewriter;
  const display = () => live ? [
    EditorView.editorAttributes.of({ class: 'live-markdown' }),
    liveFormatting, liveBlocks({ base, theme, render: config.render, renderCell: config.renderCell,
      follow: config.follow, warn: config.warn })
  ] : [];
  const doc = typeof config.source === 'string' ? EditorState.create({ doc: config.source }).doc : config.source;
  const view = new EditorView({
    parent: config.parent,
    state: EditorState.create({
      doc, selection: cursorAt(doc, config.from, config.to),
      extensions: [
        readerMarkdown, mode.of(display()), wrapping.of(wrap(config.wrap)), lock.of(readOnly(config.readOnly)),
        match, history({ minDepth: 50 }),
        keymap.of([{ key: 'Ctrl-Shift-z', run: redo, preventDefault: true }, ...markdownKeymap, ...historyKeymap, ...standardKeymap]),
        EditorView.contentAttributes.of({
          'aria-label': 'Markdown 编辑器', 'aria-multiline': 'true', autocapitalize: 'off', spellcheck: 'false'
        }),
        placeholder('开始编写 Markdown，按 Ctrl+S 保存…'),
        EditorView.domEventHandlers({
          mousedown(event, view) {
            if (!live || !event.ctrlKey || !event.target.closest('.lm-link')) return false;
            const point = document.caretRangeFromPoint(event.clientX, event.clientY);
            if (!point || !view.contentDOM.contains(point.startContainer)) return false;
            const pos = view.posAtDOM(point.startContainer, point.startOffset);
            let link = syntaxTree(view.state).resolveInner(pos, 1);
            while (link && !/^(Auto)?[Ll]ink$/.test(link.name)) link = link.parent;
            if (!link) return false;
            const temp = document.createElement('span');
            const last = view.state.doc.lineAt(link.to).to;
            config.renderCell(temp, view.state.sliceDoc(link.from, last), base);
            const address = temp.querySelector('a[href]')?.getAttribute('href');
            if (!address) return false;
            event.preventDefault();
            config.follow(address);
            return true;
          },
          scroll: () => { config.layout(); },
          focus: () => { queueMicrotask(() => { if (!view.destroyed && view.hasFocus) clearMatch(); }); }
        }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) config.changed(update.state.doc);
          if (update.selectionSet || update.docChanged) {
            config.layout();
            if (typewriter && update.view.hasFocus && update.state.selection.main.empty) center();
          }
        })
      ]
    })
  });
  let frame;
  function center() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (typewriter && !view.composing) {
        view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) });
      }
    });
  }
  function clearMatch() {
    if (view.state.field(match).size) view.dispatch({ effects: highlight.of(Decoration.none) });
  }
  function select(from, to = from, search = false, reveal = true) {
    const selection = cursorAt(view.state.doc, from, to);
    const { main } = selection;
    const effects = [];
    if (search && !main.empty) {
      const decoration = Decoration.mark({ class: 'lm-match' }).range(main.from, main.to);
      effects.push(highlight.of(Decoration.set([decoration])));
    }
    if (reveal) effects.push(EditorView.scrollIntoView(main, { y: 'center' }));
    view.dispatch({ selection, effects });
    if (!search) view.focus();
  }
  function replace(start, end, text, anchor = start + text.length, head = anchor) {
    if (view.state.readOnly) return false;
    view.dispatch({
      changes: { from: start, to: end, insert: text },
      selection: EditorSelection.single(anchor, head),
      annotations: isolateHistory.of(BOTH), scrollIntoView: true
    });
    return true;
  }
  function configure(options) {
    const effects = [];
    if (options.readOnly != null && view.state.readOnly !== options.readOnly)
      effects.push(lock.reconfigure(readOnly(options.readOnly)));
    if (options.wrap != null && view.lineWrapping !== options.wrap)
      effects.push(wrapping.reconfigure(wrap(options.wrap)));
    if ((options.live != null && options.live !== live) || (options.theme && options.theme !== theme) ||
        (options.base && options.base !== base)) {
      const switching = options.live != null && options.live !== live;
      live = options.live ?? live;
      base = options.base ?? base;
      theme = options.theme ?? theme;
      effects.push(mode.reconfigure(display()));
      if (switching) effects.push(EditorView.scrollIntoView(view.state.selection.main));
    }
    if (options.typewriter != null) {
      typewriter = options.typewriter;
      if (typewriter) center();
      else effects.push(EditorView.scrollIntoView(view.state.selection.main));
    }
    if (effects.length) view.dispatch({ effects });
    view.requestMeasure();
  }
  return {
    view, replace, select, clearMatch, configure,
    focusTable: from => focusTable(view, from),
    undo: forward => forward ? redo(view) : undo(view),
    destroy() { cancelAnimationFrame(frame); view.destroy(); }
  };
}
