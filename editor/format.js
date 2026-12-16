import { Language, syntaxTree } from '@codemirror/language';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { Decoration, ViewPlugin, WidgetType } from '@codemirror/view';

const STAR = '*'.charCodeAt(0), PAIR = 2, SKIP = -1;
const parser = markdownLanguage.parser.configure({
  parseInline: [{
    name: 'CjkStrong', before: 'Emphasis',
    parse(context, char, pos) {
      if (char !== STAR || context.char(pos + 1) !== STAR) return SKIP;
      const end = pos + PAIR;
      if (!globalThis.ReaderRender?.cjkStrong(context.slice(pos - 1, pos), context.slice(end, end + 1))) return SKIP;
      return context.addDelimiter(context.constructor.emphasisAsterisk, pos, end, true, true);
    }
  }]
});
export const readerMarkdown = new Language(markdownLanguage.data, parser, [], 'markdown');

const heading = /^(?:ATX|Setext)Heading([1-6])$/;
const tags = /^<(\/?)(u|ins|del|kbd|mark|sub|sup)>$/i;
const inline = {
  StrongEmphasis: 'strong', Emphasis: 'em', InlineCode: 'code', Strikethrough: 'del'
};
const TASK = 'Task', ORDERED = 'OrderedList', LINK_MARK = 'LinkMark', SPACE = ' ';
const MAX_TAG_LENGTH = 7;
const LINK = 'Link', OPEN = '(', PATH_LIMIT = 4096;
const hidden = Decoration.replace({});
const syntax = Decoration.mark({ class: 'lm-syntax' });

class Bullet extends WidgetType {
  toDOM() {
    const dot = document.createElement('span');
    dot.className = 'lm-bullet';
    dot.textContent = '•';
    return dot;
  }
}
const bullet = Decoration.replace({ widget: new Bullet() });

class Check extends WidgetType {
  constructor(checked, locked) {
    super();
    this.checked = checked;
    this.locked = locked;
  }

  eq(other) {
    return this.checked === other.checked && this.locked === other.locked;
  }

  toDOM(view) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'lm-check';
    box.checked = this.checked;
    box.disabled = this.locked;
    box.setAttribute('aria-label', '标记任务完成');
    box.onchange = () => {
      if (view.state.readOnly) return;
      // 点击时再定位，前面的文字变化后仍能复用这个复选框。
      const from = view.posAtDOM(box) + 1;
      view.dispatch({
        changes: { from, to: from + 1, insert: box.checked ? 'x' : SPACE },
        userEvent: 'input'
      });
      view.focus();
    };
    return box;
  }
}

function decorate(view) {
  const { state } = view;
  const { doc, selection } = state;
  const tree = syntaxTree(state);
  const result = [];
  // 点击正文不会展开两侧标记，避免换行或光标横移。进入标记内部时才允许直接编辑它。
  const active = (from, to) => selection.ranges.some(range =>
    (range.head > from && range.head < to) || (range.anchor > from && range.anchor < to) ||
    (range.from === from && range.to === to && !range.empty));
  const mark = (name, from, to) => {
    if (from < to) result.push(Decoration.mark({ class: 'lm-' + name }).range(from, to));
  };
  const fold = (from, to, reveal, replacement = hidden) => {
    if (from < to) result.push((reveal ? syntax : replacement).range(from, to));
  };
  const withSpace = to => doc.sliceString(to, to + 1) === SPACE ? to + 1 : to;

  for (const viewport of view.visibleRanges) {
    const openTags = [];
    // 长代码块、连续引用可能横跨整篇文档，只给当前视口内的行添加样式。
    const lines = (name, from, to) => {
      const style = Decoration.line({ class: 'lm-' + name });
      const last = Math.min(to, viewport.to);
      for (let i = doc.lineAt(Math.max(from, viewport.from)).number; i <= doc.lines; i++) {
        const start = doc.line(i).from;
        if (start > last) break;
        result.push(style.range(start));
      }
    };
    tree.iterate({ ...viewport, enter(cursor) {
      const { name, from, to } = cursor;
      const level = heading.exec(name);
      if (level) {
        lines('h' + level[1], from, to);
      } else if (Object.hasOwn(inline, name)) {
        const left = cursor.node.firstChild, right = cursor.node.lastChild;
        if (!left || !right || left.from === right.from) return;
        fold(left.from, left.to, active(left.from, left.to));
        fold(right.from, right.to, active(right.from, right.to));
        mark(inline[name], left.to, right.from);
      } else switch (name) {
        case 'HeaderMark':
        case 'QuoteMark': {
          const end = withSpace(to);
          fold(from, end, active(from, end));
          break;
        }
        case 'Blockquote':
          lines('quote', from, to);
          break;
        case 'HorizontalRule':
          if (active(from, to)) mark('syntax', from, to);
          else {
            lines('rule', from, to);
            fold(from, to, false);
          }
          break;
        case 'ListMark': {
          const ordered = cursor.node.parent.parent.name === ORDERED;
          const task = cursor.node.nextSibling?.name === TASK;
          const end = task ? withSpace(to) : to;
          if (ordered) mark('number', from, to);
          else fold(from, end, active(from, end), task ? hidden : bullet);
          break;
        }
        case 'TaskMarker': {
          const checked = doc.sliceString(from + 1, from + 2) !== SPACE;
          const widget = new Check(checked, state.readOnly);
          fold(from, to, active(from, to), Decoration.replace({ widget }));
          break;
        }
        case 'CodeBlock':
        case 'FencedCode':
          lines('fence', from, to);
          break;
        case 'CodeMark':
          if (!Object.hasOwn(inline, cursor.node.parent.name)) fold(from, to, active(from, to));
          break;
        case 'CodeInfo':
          mark('language', from, to);
          break;
        case 'Link':
        case 'Autolink': {
          const [open, close] = cursor.node.getChildren(LINK_MARK);
          if (!open || !close) return;
          let end = to;
          if (name === LINK && close.to === to) {
            // 路径含空格时语法树只识别方括号。普通方括号文本应当保留原样。
            if (doc.sliceString(to, to + 1) !== OPEN) return;
            const suffix = doc.sliceString(to, Math.min(doc.lineAt(to).to, to + PATH_LIMIT));
            const length = globalThis.ReaderRender.linkEnd(suffix);
            if (!length) return;
            end += length;
          }
          mark('link', open.to, close.from);
          fold(open.from, open.to, active(open.from, open.to));
          fold(close.from, end, active(close.from, end) || doc.lineAt(close.from).to < end);
          break;
        }
        case 'URL':
          mark('link', from, to);
          break;
        case 'Paragraph':
          openTags.length = 0;
          break;
        case 'HTMLTag': {
          if (to - from > MAX_TAG_LENGTH) return;
          const tag = tags.exec(doc.sliceString(from, to));
          if (!tag) return;
          const kind = tag[2].toLowerCase();
          if (!tag[1]) openTags.push({ kind, from, to });
          else if (openTags.at(-1)?.kind === kind) {
            const open = openTags.pop();
            fold(open.from, open.to, active(open.from, open.to));
            mark(kind, open.to, from);
            fold(from, to, active(from, to));
          }
          break;
        }
        case 'Image':
        case 'Table':
          return false;
      }
    } });
  }
  return Decoration.set(result, true);
}

export const liveFormatting = ViewPlugin.fromClass(class {
  constructor(view) {
    this.decorations = decorate(view);
  }

  update(update) {
    if (update.docChanged || update.viewportChanged || update.selectionSet ||
        update.startState.readOnly !== update.state.readOnly ||
        syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = decorate(update.view);
    }
  }
}, { decorations: plugin => plugin.decorations });
