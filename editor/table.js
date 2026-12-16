import { WidgetType } from '@codemirror/view';
import { isolateHistory, undo, redo } from '@codemirror/commands';

const LINE = '\n', PIPE = '|', PAD = ' ', RULE = ' --- ', HEADER = 0, ONE = 1;
const EMPTY = '  ', MAX_CELLS = 50000, MAX_RETRIES = 8;
const actions = {
  above: '上方插行', below: '下方插行', left: '左侧插列', right: '右侧插列',
  deleteRow: '删除行', deleteColumn: '删除列'
};
const DELETE_ROW = 'deleteRow', DELETE_COLUMN = 'deleteColumn', RIGHT = 'right', BELOW = 'below';
const UNDO = 'z', REDO = 'y', ESCAPE = 'escape', TAB = 'tab', ENTER = 'enter', BACKSPACE = 'backspace';
const columnActions = new Set(['left', RIGHT, DELETE_COLUMN]);
const inlineKeys = { b: '**', i: '*', u: '<u>' };
const UNDERLINE = '<u>', SELECTOR = 'td,th';
const actualRow = row => row ? row + 1 : row;
const content = text => text.trim().replace(/\\\|/g, PIPE).replace(/<br\s*\/?>/gi, LINE);
const encode = text => text.replaceAll(PIPE, '\\|').replace(/\r\n?|\n/g, '<br>');
const rowText = cells => PIPE + cells.join(PIPE) + PIPE;
const controllers = new WeakMap();

export function fitsTable(doc, from, to) {
  const header = doc.lineAt(from);
  const rows = doc.lineAt(to).number - header.number;
  return rows * splitRow(header.text).parts.length <= MAX_CELLS;
}

function splitRow(line) {
  const parts = line.split(/(?<!\\)\|/);
  const prefix = parts.length > ONE && !parts[0].trim() ? parts.shift() + PIPE : '';
  const suffix = parts.length > ONE && !parts.at(-1).trim() ? PIPE + parts.pop() : '';
  return { prefix, suffix, parts };
}

/**
 * 逐个匹配已渲染的文字节点，跳过 Markdown 标记和链接地址。只在单击时处理当前格。
 * @param {HTMLElement} cell 被点击的单元格
 * @param {string} value 编辑框中的原始内容
 * @param {MouseEvent} mouse 单击事件
 * @returns {number} 编辑框中的插入位置
 */
function cellCaret(cell, value, mouse) {
  const point = document.caretRangeFromPoint(mouse.clientX, mouse.clientY);
  if (!point || !cell.contains(point.startContainer)) return value.length;
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const start = value.indexOf(node.data, offset);
    if (start < 0) continue;
    if (node === point.startContainer) return start + point.startOffset;
    offset = start + node.length;
    const link = node.parentElement.closest('a');
    if (link && value.startsWith('](', offset)) {
      const length = globalThis.ReaderRender.linkEnd(value.slice(offset + ONE));
      if (length) offset += ONE + length;
    }
  }
  // 实体等无法逐字对应时，也只放置光标，避免下一次输入覆盖整个单元格。
  return value.length;
}

function gridFor(view, from) {
  for (const node of view.dom.querySelectorAll('.lm-table')) {
    if (view.posAtDOM(node) === from) return controllers.get(node);
  }
}

export function focusTable(view, from, row = 0, column = 0) {
  let retries = MAX_RETRIES;
  function attempt() {
    if (!view.dom.isConnected) return;
    const grid = gridFor(view, from);
    if (grid && grid.matches()) grid.activate(row, column);
    else if (--retries) requestAnimationFrame(attempt);
  }
  requestAnimationFrame(attempt);
}

/** 每张可见表格只创建一个当前单元格的输入框，文档始终由 CodeMirror 管理。
 * @author Codex
 * @date 2026-12-16
 */
class Grid {
  constructor(view, node, text, options) {
    Object.assign(this, { view, node, text, options });
    this.lines = text.split(LINE);
    this.rows = this.lines.map(splitRow);
    this.columns = this.rows[0].parts.length;
    this.count = this.rows.length - 1;
    const table = this.table = document.createElement('table');
    const head = table.createTHead(), body = table.createTBody();
    const align = this.rows[1].parts.map(raw => {
      const value = raw.trim();
      return value.endsWith(':') ? value.startsWith(':') ? 'center' : 'right' : 'left';
    });
    for (let r = 0; r < this.count; r++) {
      const tr = (r ? body : head).insertRow();
      for (let c = 0; c < this.columns; c++) {
        const cell = document.createElement(r ? 'td' : 'th');
        if (align[c]) cell.style.textAlign = align[c];
        this.draw(cell, r, c);
        tr.append(cell);
      }
    }
    node.append(table);
    node.onmousedown = event => {
      const cell = event.target.closest(SELECTOR);
      if (!cell || event.target === this.field || event.button || this.view.state.readOnly) return;
      event.preventDefault();
      const link = event.target.closest('a[href]');
      if (event.ctrlKey && link) return this.options.follow(link.getAttribute('href'));
      this.activate(cell.parentElement.rowIndex, cell.cellIndex, event);
    };
    node.onclick = event => { if (event.target.closest('a')) event.preventDefault(); };
    this.resize = new ResizeObserver(() => view.requestMeasure());
    this.resize.observe(node);
  }

  draw(cell, row, column) {
    const raw = this.rows[actualRow(row)].parts[column] ?? '';
    const value = raw.trim().replace(/\\\|/g, PIPE);
    if (/[<*_~\x60[\]\\:&]/.test(value)) this.options.renderCell(cell, value, this.options.base);
    else cell.textContent = value;
  }

  matches() {
    if (!this.node.isConnected) return false;
    const from = this.view.posAtDOM(this.node);
    return this.view.state.sliceDoc(from, from + this.text.length) === this.text;
  }

  activate(row, column, mouse) {
    if (this.view.state.readOnly || !this.matches()) return;
    const cell = this.table.rows[row]?.cells[column];
    if (!cell) return;
    if (this.field) this.finish();
    const field = document.createElement('textarea');
    const value = content(this.rows[actualRow(row)].parts[column] ?? '');
    const caret = mouse && mouse.detail <= ONE ? cellCaret(cell, value, mouse) : null;
    Object.assign(this, { field, cell, row, column });
    field.className = 'lm-cell-editor';
    field.setAttribute('aria-label', '第 ' + (row + 1) + ' 行，第 ' + (column + 1) + ' 列');
    field.rows = 1;
    field.spellcheck = false;
    field.value = value;
    const width = cell.getBoundingClientRect().width;
    cell.style.width = width + 'px';
    cell.classList.add('lm-active-cell');
    cell.replaceChildren(field);
    field.onbeforeinput = e => { if (this.view.state.readOnly) e.preventDefault(); };
    field.oninput = () => this.write();
    field.onblur = () => this.finish();
    field.onkeydown = e => this.key(e);
    field.focus({ preventScroll: true });
    if (caret == null) field.select();
    else field.setSelectionRange(caret, caret);
    if (!mouse) cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.showTools();
  }

  // 仅替换有改动的行内区间。保留原分隔线、对齐、未编辑列与表格周围的换行。
  write() {
    if (!this.field || this.view.state.readOnly || !this.matches()) return;
    const index = actualRow(this.row);
    const row = this.rows[index];
    const old = this.lines[index], col = this.column;
    const raw = row.parts[col] ?? EMPTY;
    const left = raw.trim() ? raw.slice(0, raw.length - raw.trimStart().length) : PAD;
    const right = raw.trim() ? raw.slice(raw.trimEnd().length) : PAD;
    while (row.parts.length <= col) row.parts.push(EMPTY);
    row.parts[col] = left + encode(this.field.value) + right;
    const line = row.prefix + row.parts.join(PIPE) + row.suffix;
    if (line === old) return;
    const start = this.view.posAtDOM(this.node);
    const from = this.view.state.doc.line(this.view.state.doc.lineAt(start).number + index).from;
    const offset = index ? from : start;
    let prefix = 0, suffix = 0;
    const limit = Math.min(old.length, line.length);
    while (prefix < limit && old[prefix] === line[prefix]) prefix++;
    while (suffix < limit - prefix && old.at(-suffix - 1) === line.at(-suffix - 1)) suffix++;
    this.lines[index] = line;
    this.text = this.lines.join(LINE);
    this.view.dispatch({
      changes: { from: offset + prefix, to: offset + old.length - suffix, insert: line.slice(prefix, line.length - suffix) },
      userEvent: 'input.type'
    });
    this.position();
  }

  showTools() {
    const tools = this.tools = document.createElement('div');
    tools.className = 'lm-table-tools';
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', '表格行列操作');
    for (const [action, title] of Object.entries(actions)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.tableAction = action;
      button.textContent = title;
      button.disabled = action === DELETE_ROW && this.count <= ONE ||
        action === DELETE_COLUMN && this.columns <= ONE;
      button.onmousedown = e => e.preventDefault();
      button.onclick = () => this.change(action);
      tools.append(button);
    }
    document.body.append(tools);
    this.listeners = new AbortController();
    const { signal } = this.listeners;
    window.addEventListener('scroll', () => this.position(), { signal, capture: true, passive: true });
    window.addEventListener('resize', () => this.position(), { signal });
    this.position();
  }

  position() {
    if (!this.tools) return;
    const cell = this.cell.getBoundingClientRect(), area = this.view.scrollDOM.getBoundingClientRect();
    const tools = this.tools, gap = 5;
    tools.hidden = cell.bottom < area.top || cell.top > area.bottom || cell.right < area.left || cell.left > area.right;
    if (tools.hidden) return;
    const table = this.table.getBoundingClientRect();
    // 工具栏优先放在表格外，保持相邻行可见、可点击。
    const above = table.top - tools.offsetHeight - gap;
    const below = table.bottom + gap;
    const firstVisible = area.top + gap;
    const atTop = cell.top < firstVisible + tools.offsetHeight + gap;
    const top = above >= area.top ? above : below + tools.offsetHeight <= area.bottom ? below :
      atTop ? area.bottom - tools.offsetHeight - gap : firstVisible;
    tools.style.top = top + 'px';
    tools.style.left = Math.max(gap, Math.min(cell.left, innerWidth - tools.offsetWidth - gap)) + 'px';
  }

  change(action, targetColumn = this.column) {
    if (this.view.state.readOnly || !this.matches()) return;
    const isCol = columnActions.has(action);
    const removal = action === DELETE_ROW || action === DELETE_COLUMN;
    const count = isCol ? this.columns : this.count;
    if (removal && count <= ONE) return;
    if (!removal && (this.columns + Number(isCol)) * (this.count + Number(!isCol)) > MAX_CELLS) {
      this.options.warn('表格过大，请缩小表格后再插入');
      return;
    }
    const after = action === RIGHT || action === BELOW;
    const index = (isCol ? this.column : this.row) + Number(after);
    const from = this.view.posAtDOM(this.node);
    let lines;
    if (isCol) {
      lines = this.rows.map(({ parts }, i) => {
        const copy = parts.slice();
        while (copy.length < this.columns) copy.push(EMPTY);
        if (removal) copy.splice(index, 1);
        else copy.splice(index, 0, i === ONE ? RULE : EMPTY);
        return rowText(copy);
      });
    } else {
      lines = this.lines.slice();
      const [delimiter] = lines.splice(1, 1);
      if (removal) lines.splice(index, 1);
      else lines.splice(index, 0, rowText(Array(this.columns).fill(EMPTY)));
      lines.splice(1, 0, delimiter);
    }
    const next = lines.join(LINE);
    this.finish();
    this.view.dispatch({
      changes: { from, to: from + this.text.length, insert: next },
      annotations: isolateHistory.of('full')
    });
    const target = removal ? Math.min(index, count - 2) : index;
    focusTable(this.view, from, isCol ? this.row : target, isCol ? target : targetColumn);
  }

  key(event) {
    if (event.isComposing) return;
    const key = event.key.toLowerCase();
    const control = event.ctrlKey || event.metaKey;
    if (control && (key === UNDO || key === REDO)) {
      this.finish();
      this.view.focus();
      (key === REDO || event.shiftKey ? redo : undo)(this.view);
    } else if (control && key === BACKSPACE && event.shiftKey) {
      if (this.row !== HEADER) this.change(DELETE_ROW);
    } else if (control && Object.hasOwn(inlineKeys, key)) {
      const field = this.field, start = field.selectionStart, end = field.selectionEnd;
      const mark = inlineKeys[key], close = mark === UNDERLINE ? '</u>' : mark;
      field.setRangeText(mark + field.value.slice(start, end) + close, start, end);
      field.setSelectionRange(start + mark.length, end + mark.length);
      this.write();
    } else if (key === ESCAPE) {
      this.finish();
      this.view.focus();
    } else if (key === TAB || key === ENTER && !event.shiftKey) {
      const tab = key === TAB, step = event.shiftKey ? -1 : 1;
      const pos = this.row * this.columns + this.column + (tab ? step : this.columns);
      if (pos >= this.count * this.columns) this.change(BELOW, tab ? 0 : this.column);
      else if (pos >= 0) this.activate(Math.floor(pos / this.columns), pos % this.columns);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  finish() {
    if (!this.field) return;
    this.listeners?.abort();
    this.tools?.remove();
    this.field.onblur = null;
    this.cell.classList.remove('lm-active-cell');
    this.cell.style.width = '';
    this.draw(this.cell, this.row, this.column);
    this.field = this.tools = null;
  }
}

/** 表格原位编辑组件，输入时沿用已有的输入框并保留中文组合输入状态。
 * @author Codex
 * @date 2026-12-16
 */
export class TableWidget extends WidgetType {
  constructor(text, options) {
    super();
    this.text = text;
    this.options = options;
  }
  eq(other) { return this.text === other.text && this.options === other.options; }
  toDOM(view) {
    const node = document.createElement('div');
    node.className = 'lm-table';
    controllers.set(node, new Grid(view, node, this.text, this.options));
    return node;
  }
  updateDOM(node) {
    const grid = controllers.get(node);
    if (!grid || grid.text !== this.text) return false;
    const moved = grid.options.base !== this.options.base;
    grid.options = this.options;
    if (moved) {
      for (const cell of node.querySelectorAll('td:has(a,img),th:has(a,img)')) {
        grid.draw(cell, cell.parentElement.rowIndex, cell.cellIndex);
      }
    }
    return true;
  }
  destroy(node) {
    const grid = controllers.get(node);
    grid?.finish();
    grid?.resize.disconnect();
    controllers.delete(node);
  }
}
