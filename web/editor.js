'use strict';

const Editor = (() => {
  const frame = $('editorFrame');
  const pane = $('editPane');
  const prompt = $('unsaved');
  const REFRESH_DELAY = 280;
  const SAVE = 'save', DISCARD = 'discard', CANCEL = 'cancel';
  const dirty = tab => tab?.draft !== undefined;
  let owner, instance, baseline, refreshTimer, idle, library, closing = false;
  const base = tab => tab.url || tab.folder || tab.key;
  const focus = () => instance?.view.focus();
  function resumeEditing(tab) {
    if (instance && owner === tab && !closing && $('find').hidden && !document.querySelector('dialog[open],.lm-cell-editor:focus') &&
        (document.activeElement === document.body || pane.contains(document.activeElement))) focus();
  }
  const clearMatch = () => instance?.clearMatch();
  const select = (...args) => instance?.select(...args);
  const setSelection = (start, end) => select(start, end, false, false);
  const readOnly = () => !instance || instance.view.state.readOnly;

  function load() {
    if (!library) library = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = './vendor/live-editor.min.js';
      script.onload = resolve;
      script.onerror = () => {
        library = null;
        script.remove();
        reject(new Error('无法加载本地编辑器，请检查程序文件。'));
      };
      document.head.append(script);
    });
    return library;
  }

  function update(tab) {
    if (!tab) return;
    const modified = dirty(tab);
    tab.button.classList.toggle('modified', modified);
    tab.button.title = tabTitle(tab) + (modified ? '（未保存）' : '');
    if (tab !== active) return;
    host('title', (modified ? '* ' : '') + tab.name);
    $('location').lastElementChild.textContent = tab.url ? tabTitle(tab) : tab.name + ' · 尚未保存到磁盘';
    $('location').title = tab.url ? '在资源管理器中显示  ' + tabTitle(tab) : '选择保存位置  Ctrl+S';
    $('save').hidden = !!tab.url && !tab.editing && !modified;
    $('save').disabled = !!tab.saving || (!!tab.url && !modified);
    $('discardEdits').disabled = !modified || !!tab.saving;
    $('insertTable').disabled = !!tab.saving;
    $('editState').textContent = tab.saving ? '保存中…' : modified || !tab.url ? '未保存' : '已保存';
    $('editState').classList.toggle('modified', modified);
    if (owner === tab && instance && readOnly() !== (closing || !!tab.saving))
      instance.configure({ readOnly: closing || !!tab.saving });
  }

  function syncChanges() {
    host('changed', null, null, { dirty: tabs.some(dirty) });
  }

  const LARGE = 120000, SLICE = 512, IDLE_MS = 4;
  // 大文档按空闲时段逐批提取标题。只读取不可变文档的行，不在输入时拼接或解析全文。
  function outline(doc) {
    if (doc.length < LARGE) return sidebar.setSourceOutline(ReaderRender.sourceHeadings(doc.toString()));
    const rows = doc.iterLines(), headings = [];
    let offset = 0, fence, previous;
    function scan() {
      const until = performance.now() + IDLE_MS;
      do {
        for (let i = 0; i < SLICE; i++) {
          const { value: row, done } = rows.next();
          if (done) return sidebar.setSourceOutline(headings);
          const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(row);
          if (fence) {
            if (marker && marker[1].startsWith(fence) && !row.slice(marker[0].length).trim()) fence = null;
          } else if (marker) {
            fence = marker[1];
            previous = null;
          } else {
            const header = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/.exec(row);
            if (header) {
              headings.push({ level: header[1].length, title: (header[2] || '').replace(/\s+#+\s*$/, ''), offset });
              previous = null;
            } else if (previous && /^ {0,3}(?:=+|-+)\s*$/.test(row)) {
              headings.push({ ...previous, level: row.includes('=') ? 1 : 2 });
              previous = null;
            } else previous = row.trim() ? { title: row.trim(), offset } : null;
          }
          offset += row.length + 1;
        }
      } while (performance.now() < until);
      idle = requestIdleCallback(scan, { timeout: REFRESH_DELAY });
    }
    scan();
  }

  function refresh() {
    if (!instance) return;
    const doc = instance.view.state.doc;
    $('length').textContent = doc.length.toLocaleString('zh-CN') + ' 字符';
    outline(doc);
    if (!$('find').hidden && !instance.view.hasFocus) ReaderSearch.refresh();
  }

  function changed(doc) {
    const wasDirty = dirty(owner);
    const clean = owner.url ? baseline && doc.eq(baseline) : !doc.length;
    owner.draft = clean ? undefined : doc;
    // Text 的未修改部分与草稿共享，只有未保存的标签需要保留这个还原点。
    owner.savedDoc = clean ? undefined : baseline;
    if (wasDirty !== dirty(owner)) {
      update(owner);
      syncChanges();
    }
    if (!$('find').hidden) ReaderSearch.clear(false);
    clearTimeout(refreshTimer);
    cancelIdleCallback(idle);
    refreshTimer = setTimeout(refresh, REFRESH_DELAY);
  }

  function preferences() {
    instance?.configure({ wrap: prefs.wrap, theme: prefs.theme });
  }

  function updateMode() {
    const source = !!owner.sourceMode;
    $('sourceMode').ariaPressed = String(source);
    $('sourceMode').title = source ? '返回实时编辑  Ctrl+/' : '编辑 Markdown 源码  Ctrl+/';
  }

  function sourceMode() {
    if (!owner) {
      if (!active || !loaded) return;
      active.sourceMode = true;
      return toggle();
    }
    owner.sourceMode = !owner.sourceMode;
    instance.configure({ live: !owner.sourceMode });
    updateMode();
    focus();
  }

  function enter(tab, doc) {
    owner = tab;
    if (!dirty(tab)) {
      tab.hash = doc.hash;
      tab.encoding = doc.encoding;
    }
    pane.hidden = false;
    const start = tab.selectionStart ?? 0;
    instance = LiveMarkdown.mount({
      parent: frame, source: doc.source, from: start, to: tab.selectionEnd ?? start,
      live: !tab.sourceMode, base: base(tab), theme: prefs.theme, wrap: prefs.wrap,
      typewriter: document.body.classList.contains('typewriter'), readOnly: closing || !!tab.saving,
      changed, layout: () => sidebar.layout(false),
      renderCell: ReaderRender.renderCell, follow, warn: toast,
      render: (node, source, options) => ReaderRender.render(node, source, options.base, {
        ...options, live: true, readInclude: async url => (await readDocument(url, options.signal)).source
      })
    });
    baseline = dirty(tab) ? tab.savedDoc : instance.view.state.doc;
    update(tab);
    updateMode();
    const scroller = instance.view.scrollDOM;
    scroller.scrollLeft = tab.editLeft || 0;
    scroller.scrollTop = tab.editTop ?? Math.round((tab.readRatio || 0) * (scroller.scrollHeight - scroller.clientHeight));
    refresh();
    if ($('find').hidden) focus();
  }

  function leave() {
    closeFormats();
    clearTimeout(refreshTimer);
    cancelIdleCallback(idle);
    if (instance) {
      const { selection } = instance.view.state;
      owner.selectionStart = selection.main.from;
      owner.selectionEnd = selection.main.to;
      owner.editTop = instance.view.scrollDOM.scrollTop;
      owner.editLeft = instance.view.scrollDOM.scrollLeft;
      instance.destroy();
    }
    instance = owner = baseline = undefined;
    pane.hidden = true;
  }

  function toggle() {
    if (!active || (!loaded && !active.editing)) return;
    active.starter = false;
    if (instance) {
      const area = instance.view.scrollDOM;
      active.previewRatio = area.scrollTop / Math.max(1, area.scrollHeight - area.clientHeight);
      active.sourceMode = false;
    } else active.editTop = undefined;
    active.editing = !active.editing;
    active.raw = false;
    return activate(active, '', true);
  }

  const formats = {
    bold: ['**', '加粗文字', '**'], italic: ['*', '斜体文字', '*'],
    code: ['\x60', '代码', '\x60'], underline: ['<u>', '下划线文字', '</u>'],
    mark: ['<mark>', '高亮文字', '</mark>'], kbd: ['<kbd>', 'Enter', '</kbd>'],
    sup: ['<sup>', '2', '</sup>'], sub: ['<sub>', '2', '</sub>'],
    ins: ['<ins>', '新增文字', '</ins>'], del: ['<del>', '删除文字', '</del>'],
    strike: ['~~', '删除文字', '~~'], link: ['[', '链接文字', '](https://)'],
    image: ['![', '图片描述', '](https://)']
  };
  const keys = {
    'ctrl+b': 'bold', 'ctrl+i': 'italic', 'ctrl+u': 'underline', 'ctrl+k': 'link',
    'ctrl+shift+\x60': 'code', 'alt+shift+5': 'strike', 'ctrl+shift+i': 'image',
    'ctrl+\\': 'clear', 'ctrl+=': 'promote', 'ctrl+-': 'demote',
    'ctrl+t': 'table', 'ctrl+shift+k': 'codeBlock', 'ctrl+shift+m': 'math',
    'ctrl+shift+q': 'quote', 'ctrl+shift+[': 'ordered', 'ctrl+shift+]': 'list',
    'ctrl+[': 'indent', tab: 'indent', 'ctrl+]': 'outdent', 'shift+tab': 'outdent',
    'ctrl+l': 'line', 'ctrl+d': 'word', 'ctrl+shift+d': 'deleteWord',
    'ctrl+shift+backspace': 'deleteTableRow',
    'ctrl+e': 'scope', 'ctrl+j': 'jump', 'ctrl+shift+c': 'copy'
  };
  const NL = '\n', SPACE = ' ', INDENT = '  ', NONE = -1;
  const FIRST_OFFSET = 0, HEADER_ONLY = 1, MAX_TABLE_CELLS = 50000;
  const CODE = 'code', LINK = 'link', IMAGE = 'image', ITALIC = 'italic';
  const URL_PLACEHOLDER = 'https://';
  const TABLE = 'table', CODE_BLOCK = 'codeBlock', TASK = 'task', BREAK = 'break';
  const TASK_PREFIX = '- [ ] ', TASK_SAMPLE = '待办事项';
  const TASK_MARK = /^(?:[-+*]|\d+[.)])[ \t]+\[[ xX]\](?:[ \t]+|$)/;
  const HEADING = /^(#{1,6})(?:[ \t]+|$)/;
  const PARAGRAPH = /^(?:#{1,6}|>|(?:[-+*]|\d+[.)])(?:[ \t]+\[[ xX]\])?)(?:[ \t]+|$)/;
  const LIST = /^(?:[-+*]|\d+[.)])(?:[ \t]+|$)/;
  const MARKERS = { quote: /^>(?:[ \t]|$)/, list: /^[-+*](?:[ \t]+|$)/, ordered: /^\d+[.)](?:[ \t]+|$)/, task: TASK_MARK };
  const TICK = '\x60', MAX_HEADING = 6;
  const BLOCKS = { codeBlock: [TICK.repeat(3), '代码'], math: ['$$', '公式'] };
  const INLINE = /(!?\[)([^\]\n]*)\]\([^()\n]*\)|(<(u|mark|ins|del|kbd|sub|sup)>)([^\n]*?)<\/\4>|(\*\*\*|\*\*|__|~~|\*|_|\x60+)(\S(?:[^\n]*?\S)?)\6/g;
  let words, tableParser;

  // 每条排版命令只写入一次，Ctrl+Z 能一步撤销整次操作。
  function replace(start, end, text, from, to = from) {
    if (readOnly()) return;
    focus();
    if (instance.view.state.sliceDoc(start, end) !== text) instance.replace(start, end, text, from, to);
  }

  function selection() {
    const { doc, selection } = instance.view.state;
    const { from, to } = selection.main;
    const start = doc.lineAt(from).from, end = doc.lineAt(Math.max(from, to - 1)).to;
    return { from, to, start, end, rows: doc.sliceString(start, end), value: doc.sliceString(from, to),
      get text() { return doc.toString(); } };
  }

  function inlineRange({ rows, start, from, to }) {
    for (const found of rows.matchAll(INLINE)) {
      const left = start + found.index, right = left + found[0].length;
      if (from < left || to > right || from === right || to === left) continue;
      const marker = found[1] || found[3] || found[6];
      const content = found[2] ?? found[5] ?? found[7];
      return { left, right, marker, content };
    }
  }

  function inline(kind, range, write = replace, selectText = setSelection) {
    const { from, to, value, rows, start } = range;
    let [prefix, sample, suffix] = formats[kind];
    const body = value || sample;
    if (kind === CODE && body.includes(TICK)) {
      const fence = longestFence(body) + TICK;
      prefix = fence + SPACE;
      suffix = SPACE + fence;
    }
    const frame = inlineRange(range);
    const link = kind === LINK || kind === IMAGE;
    const complete = frame && (value === frame.content || (from === frame.left && to === frame.right));
    if (link && frame?.marker === prefix && !complete && value !== URL_PLACEHOLDER) {
      return selectText(frame.left + prefix.length + frame.content.length + 2, frame.right - 1);
    }
    if (frame && frame.marker === prefix && (!value || link || complete)) {
      const { left, right, content } = frame;
      const caret = Math.max(left, Math.min(left + content.length, from - prefix.length));
      return write(left, right, content, value ? left : caret, value ? left + content.length : caret);
    }
    const before = rows.slice(Math.max(0, from - start - prefix.length), from - start);
    if (value && !link && before === prefix && rows.startsWith(suffix, to - start) &&
        !(kind === ITALIC && /(^|[^*])\*\*$/.test(rows.slice(Math.max(0, from - start - 3), from - start)))) {
      return write(from - prefix.length, to + suffix.length, value, from - prefix.length, to - prefix.length);
    }
    const offset = from + prefix.length;
    const inserted = prefix + body + suffix;
    if (link && value) return write(from, to, inserted, offset + body.length + 2, from + inserted.length - 1);
    write(from, to, inserted, offset, offset + body.length);
  }

  function paragraph(kind, { rows, start, end, from, to }) {
    const lines = rows.split(NL);
    const marker = MARKERS[kind];
    const remove = marker && lines.every(line => marker.test(line.trimStart()) || (kind === TASK && !line.trim()));
    if (kind === TASK && !rows.trim()) {
      const offset = start + TASK_PREFIX.length;
      return replace(start, end, TASK_PREFIX + TASK_SAMPLE, offset, offset + TASK_SAMPLE.length);
    }
    const level = Number.isInteger(kind) ? kind : 2;
    const changed = lines.map((line, i) => {
      const body = line.trimStart();
      const space = line.slice(0, line.length - body.length);
      const current = HEADING.exec(body)?.[1].length || MAX_HEADING + 1;
      const heading = n => n > MAX_HEADING ? '' : '#'.repeat(n) + SPACE;
      if (kind === TASK && !body) return line;
      if (remove) return space + body.replace(marker, '');
      switch (kind) {
        case 'indent': return INDENT + line;
        case 'outdent': return line.replace(/^(?:\t| {1,2})/, '');
        case 'quote': return space + '> ' + body;
        case 'task': return TASK_MARK.test(body) ? line : space + TASK_PREFIX + body.replace(PARAGRAPH, '');
        case 'list': return space + '- ' + body.replace(LIST, '');
        case 'ordered': return space + (i + 1) + '. ' + body.replace(LIST, '');
        case 'promote': return space + heading(Math.max(1, current - 1)) + body.replace(HEADING, '');
        case 'demote': return space + heading(current + 1) + body.replace(HEADING, '');
        default: return space + (level ? heading(level) : '') + body.replace(PARAGRAPH, '');
      }
    });
    const result = changed.join(NL);
    const left = Math.max(start, from + changed[0].length - lines[0].length);
    const right = Math.max(left, to + result.length - rows.length);
    replace(start, end, result, left, right);
  }

  function longestFence(body) {
    let longest = '';
    for (const [ticks] of body.matchAll(/\x60+/g)) {
      if (ticks.length > longest.length) longest = ticks;
    }
    return longest;
  }

  function block(kind, { text, rows, start, end }) {
    if (kind === TABLE) {
      const cells = rows ? rows.split(NL).map(line => line.replaceAll('|', '\\|').split('\t')) : [['列 1', '列 2']];
      const columns = cells.reduce((width, row) => Math.max(width, row.length), 2);
      if (columns * cells.length > MAX_TABLE_CELLS) return toast('所选文本生成的表格过大，请缩小选区');
      if (cells.length === HEADER_ONLY) cells.push([]);
      cells.splice(1, 0, Array(columns).fill('---'));
      const table = cells.map(row => '| ' + Array.from({ length: columns }, (_, i) => row[i] || '').join(' | ') + ' |').join(NL);
      replace(start, end, table, start + 2, start + 2 + cells[0][0].length);
      if (!owner.sourceMode) instance.focusTable(start);
      return;
    }
    let [fence, sample] = BLOCKS[kind];
    const ticks = longestFence(rows);
    if (kind === CODE_BLOCK && ticks.length >= fence.length) fence = ticks + TICK;
    const outside = start - fence.length - 1;
    if (outside >= FIRST_OFFSET && text.startsWith(fence + NL, outside) && text.startsWith(NL + fence, end) &&
        (!outside || text[outside - 1] === NL) && (!text[end + fence.length + 1] || text[end + fence.length + 1] === NL)) {
      return replace(outside, end + fence.length + 1, rows, outside, outside + rows.length);
    }
    const body = rows || sample;
    const offset = start + fence.length + 1;
    replace(start, end, fence + NL + body + NL + fence, offset, offset + body.length);
  }

  function word({ rows, start, from, to }, remove) {
    if (!remove || from === to) {
      words ||= new Intl.Segmenter('zh-CN', { granularity: 'word' });
      const segments = words.segment(rows);
      const index = from - start;
      let part = segments.containing(index);
      if (!part?.isWordLike && index) part = segments.containing(index - 1);
      if (!part?.isWordLike) return;
      from = start + part.index;
      to = from + part.segment.length;
    }
    if (remove) replace(from, to, '', from);
    else setSelection(from, to);
  }

  function scope(range) {
    const frame = inlineRange(range);
    if (frame) return setSelection(frame.left, frame.right);
    const { start, rows, from } = range;
    for (const cell of rows.matchAll(/(?<!\\)\|((?:\\\||[^|\n])*)(?=\|)/g)) {
      const left = start + cell.index + 1;
      if (from < left || from > left + cell[1].length) continue;
      const first = left + cell[1].length - cell[1].trimStart().length;
      return setSelection(first, first + cell[1].trim().length);
    }
    word(range, false);
  }

  function deleteTableRow({ text, rows, start, end }) {
    const BODY = 'tbody_open';
    const separator = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
    if (rows.includes(NL) || !/(?<!\\)\|/.test(rows) || separator.test(rows)) return;
    // 用 Markdown 解析出的表体范围排除表头、代码围栏及含竖线的普通段落。
    const tokens = [];
    tableParser ||= window.markdownit();
    tableParser.block.parse(text, tableParser, {}, tokens);
    let line = 0;
    for (let pos = 0; pos < start; line++) pos = text.indexOf(NL, pos) + 1;
    if (!tokens.some(t => t.type === BODY && t.map && line >= t.map[0] && line < t.map[1])) return;
    const last = end === text.length;
    const left = last ? start - 1 : start;
    replace(left, last ? end : end + 1, '', left);
  }

  function clearFormat(range) {
    const frame = inlineRange(range);
    const { value, rows, from, to } = range;
    // 光标落在普通正文中时只移除段落标记，保留同一行其他位置的链接和行内样式。
    if (!value && !frame) {
      const plain = rows.replace(PARAGRAPH, '');
      return replace(range.start, range.end, plain, Math.max(range.start, from + plain.length - rows.length));
    }
    const unwrap = frame && (!value || value === frame.content || value === URL_PLACEHOLDER);
    const paragraphSelected = !frame && rows.replace(PARAGRAPH, '') === value;
    const start = unwrap ? frame.left : paragraphSelected ? range.start : from;
    const end = unwrap ? frame.right : to;
    const source = range.text.slice(start, end);
    const plain = source.split(NL).map(line => line.replace(PARAGRAPH, '')).join(NL)
      .replace(INLINE, (_, link, label, tag, name, marked, marker, text) => label ?? marked ?? text);
    replace(start, end, plain, start, start + plain.length);
  }

  function format(kind) {
    if (readOnly()) return;
    const range = selection();
    if (Object.hasOwn(formats, kind)) return inline(kind, range);
    if (Object.hasOwn(BLOCKS, kind) || kind === TABLE) return block(kind, range);
    switch (kind) {
      case 'word': return word(range, false);
      case 'deleteWord': return word(range, true);
      case 'deleteTableRow': return deleteTableRow(range);
      case 'scope': return scope(range);
      case 'jump': return select(range.from, range.to);
      case 'clear': return clearFormat(range);
      case 'line': return setSelection(range.start, range.end);
      case 'copy': return navigator.clipboard.writeText(range.value || range.rows).catch(() => toast('复制失败'));
      default: return paragraph(kind, range);
    }
  }

  const INCLUDE = 'include', ANCHOR = 'anchor', RULE = 'rule', MERMAID = 'mermaid', CLEAR = 'clear';
  const references = {
    link: ['插入链接', 'https://example.com'],
    anchor: ['页内跳转', '输入文档中的标题'],
    fileLink: ['插入文件链接', './文档.md 或本地文件路径'],
    image: ['插入图片', './图片.png 或图片网址'],
    include: ['嵌入 Markdown 文件', './片段.md']
  };
  const reference = $('referencePicker'), path = $('referencePath'), label = $('referenceLabel');
  $('referenceCancel').onclick = () => reference.close(CANCEL);
  path.oninput = () => path.setCustomValidity('');

  function insertBlock(text, kind) {
    const { doc, selection } = instance.view.state;
    const line = doc.lineAt(selection.main.to);
    const prefix = line.length ? NL + NL : line.from && doc.line(line.number - 1).length ? NL : '';
    const suffix = line.number < doc.lines && !doc.line(line.number + 1).length ? '' : NL;
    const at = line.to + prefix.length;
    const content = prefix + text + suffix;
    const after = line.to + content.length + (suffix ? 0 : NL.length);
    if (kind === TABLE) {
      const first = at + '| '.length;
      replace(line.to, line.to, content, first, first + '列 1'.length);
      if (!owner.sourceMode) instance.focusTable(at);
    } else if (kind === MERMAID) {
      replace(line.to, line.to, content, at + text.indexOf(NL) + NL.length, at + text.lastIndexOf(NL));
    } else replace(line.to, line.to, content, after);
  }

  function insertReference(kind) {
    const tab = owner;
    const { from, to, value } = selection();
    const embed = kind === INCLUDE;
    const [title, hint] = references[kind];
    $('referenceTitle').textContent = title;
    label.parentElement.hidden = embed;
    label.value = embed ? '' : value.replaceAll(NL, SPACE);
    path.value = '';
    path.placeholder = hint;
    path.setCustomValidity('');
    reference.returnValue = CANCEL;
    reference.onsubmit = event => {
      const address = path.value.trim();
      const invalid = !address || (embed && (!/\.(md|markdown|mdown|mkd|mkdn|mdx)$/i.test(address) || address.includes(']')));
      if (!invalid) return;
      event.preventDefault();
      path.setCustomValidity(embed ? '请输入本地 Markdown 文件路径' : '请输入地址或路径');
      path.reportValidity();
    };
    reference.onclose = () => {
      if (owner !== tab || readOnly()) return;
      focus();
      if (reference.returnValue !== INSERT) return;
      const address = path.value.trim().replaceAll('\\', '/');
      if (embed) return insertBlock('![[' + address + ']]', kind);
      const target = kind === ANCHOR ? '#' + address.replace(/^#/, '') : address;
      const escaped = target.replace(/[ ()<>]/g, encodePath);
      const title = label.value.trim() || (kind === LINK ? address : address.split('/').pop());
      const name = title.replace(/[[\]\\]/g, '\\$&');
      const text = (kind === IMAGE ? '!' : '') + '[' + name + '](' + escaped + ')';
      replace(from, to, text, from + text.length);
    };
    reference.showModal();
  }

  function encodePath(char) {
    return '%' + char.charCodeAt(0).toString(16).toUpperCase();
  }

  function formatCell(field, kind) {
    const { selectionStart: from, selectionEnd: to, value: rows } = field;
    const write = (start, end, text, left, right = left) => {
      field.setRangeText(text, start, end);
      field.setSelectionRange(left, right);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (kind === BREAK) return write(from, to, NL, from + NL.length);
    const range = { start: 0, rows, from, to, value: rows.slice(from, to) };
    if (Object.hasOwn(formats, kind)) {
      return inline(kind, range, write, (start, end) => field.setSelectionRange(start, end));
    }
    if (kind === CLEAR) {
      const frame = inlineRange(range);
      if (frame) write(frame.left, frame.right, frame.content, frame.left, frame.left + frame.content.length);
      return;
    }
    toast('请先在表格外选择插入位置');
  }

  function toolbarCommand(kind) {
    if (readOnly()) return;
    const field = pane.querySelector('.lm-cell-editor:focus');
    if (field) return formatCell(field, kind);
    if (Object.hasOwn(references, kind)) return insertReference(kind);
    if (kind === TABLE) return tablePicker();
    if (kind === RULE) return insertBlock('---', kind);
    if (kind === MERMAID) {
      const fence = TICK.repeat(3);
      return insertBlock([fence + MERMAID, 'graph LR', '    A[开始] --> B[结束]', fence].join(NL), kind);
    }
    if (kind === BREAK) {
      const { from, to } = instance.view.state.selection.main;
      const text = SPACE + SPACE + NL;
      return replace(from, to, text, from + text.length);
    }
    format(kind);
  }

  const closeFormats = setupFormatTools(toolbarCommand);
  const picker = $('tablePicker'), rowCount = $('tableRows'), columnCount = $('tableCols');
  const grid = $('tableGrid'), discardPrompt = $('discardPrompt');
  const GRID_ROWS = 6, GRID_COLS = 8, INSERT = 'insert';
  function highlightGrid() {
    for (const button of grid.children) {
      button.classList.toggle('marked', +button.dataset.rows <= rowCount.valueAsNumber &&
        +button.dataset.cols <= columnCount.valueAsNumber);
    }
  }
  function tablePicker() {
    if (readOnly()) return;
    const tab = owner;
    if (!grid.childElementCount) {
      for (let r = 1; r <= GRID_ROWS; r++) for (let c = 1; c <= GRID_COLS; c++) {
        const cell = el('button');
        cell.type = 'button';
        cell.dataset.rows = String(r);
        cell.dataset.cols = String(c);
        cell.title = r + ' 行 × ' + c + ' 列';
        cell.setAttribute('aria-label', cell.title);
        const choose = () => { rowCount.value = r; columnCount.value = c; highlightGrid(); };
        cell.onmouseenter = choose;
        cell.onclick = () => { choose(); picker.close(INSERT); };
        grid.append(cell);
      }
      $('tableCancel').onclick = () => picker.close(CANCEL);
      rowCount.oninput = columnCount.oninput = highlightGrid;
    }
    picker.returnValue = CANCEL;
    highlightGrid();
    picker.onclose = () => {
      if (owner !== tab || readOnly()) return;
      focus();
      if (picker.returnValue !== INSERT) return;
      const rows = rowCount.valueAsNumber, cols = columnCount.valueAsNumber;
      const table = Array.from({ length: rows }, (_, row) =>
        '| ' + Array.from({ length: cols }, (_, col) => row ? '' : '列 ' + (col + 1)).join(' | ') + ' |');
      table.splice(1, 0, '| ' + Array(cols).fill('---').join(' | ') + ' |');
      insertBlock(table.join(NL), TABLE);
    };
    picker.showModal();
  }
  function discardEdits() {
    if (readOnly() || !dirty(owner)) return;
    const tab = owner;
    $('discardMessage').textContent = '“' + tab.name + '”' + (tab.url
      ? ' 将恢复到最近一次保存的内容。磁盘文件不会被修改。'
      : ' 尚未保存。撤销后文档将恢复为空白。');
    discardPrompt.returnValue = CANCEL;
    discardPrompt.onclose = () => {
      if (owner !== tab || readOnly()) return;
      focus();
      if (discardPrompt.returnValue !== DISCARD || !dirty(tab)) return;
      const { doc, selection } = instance.view.state;
      const original = baseline?.toString() ?? '';
      instance.replace(0, doc.length, original, Math.min(original.length, selection.main.head));
      toast('已撤销本次编辑，可按 Ctrl+Z 恢复');
    };
    discardPrompt.showModal();
  }
  $('insertTable').onclick = tablePicker;
  $('discardEdits').onclick = discardEdits;
  frame.addEventListener('keydown', e => {
    if (e.isComposing || e.defaultPrevented || e.target.closest('.lm-table')) return;
    const key = shortcutKey(e);
    const heading = /^ctrl\+([0-6])$/.exec(key);
    if (!heading && !Object.hasOwn(keys, key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) format(heading ? Number(heading[1]) : keys[key]);
  }, true);

  /** 保存时只提交目标标签的快照，成功返回后再清除未保存标记。
   * @param {object} tab 需要写出的标签
   * @param {boolean} asCopy 是否另存为
   * @returns {Promise<boolean>} 是否已成功保存
   */
  async function save(tab = active, asCopy = false) {
    if (!tab) return false;
    if (tab.saving) return tab.saving;
    if (tab.url && !dirty(tab) && !asCopy) return true;
    let text = tab.draft?.toString() ?? (tab.url && owner === tab ? instance.view.state.doc.toString() : '');
    if (tab.url && !dirty(tab) && owner !== tab) {
      if (tab !== active || !loaded) return false;
      // 预览页只保留渲染结果，另存时重新读取源文件，避免写入空白或其他标签的内容。
      const signal = controller.signal;
      try {
        const doc = await readDocument(tab.url, signal, true);
        if (signal.aborted || tab.saving) return false;
        text = doc.source.replace(/\r\n?/g, NL);
      } catch (error) {
        if (!signal.aborted) toast(error.message);
        return false;
      }
    }
    const copy = !tab.url || asCopy || tab.url === guide;
    tab.saving = host('save', tab.url, null, {
      text, encoding: tab.encoding, hash: tab.hash, asCopy: copy,
      suggestedName: tab.name, folder: tab.folder,
      openUrls: copy ? tabs.map(t => t.url).filter(Boolean) : undefined
    }).then(result => {
      if (!result) return false;
      tab.hash = result.hash;
      tab.draft = undefined;
      tab.savedDoc = undefined;
      if (owner === tab) baseline = instance.view.state.doc;
      if (copy) {
        tab.url = result.url;
        tab.folder = null;
        tab.key = keyOf(result.url);
        tab.name = nameOf(result.url);
        tab.encoding = 'UTF-8';
        tab.button.querySelector('.label').textContent = tab.name;
        ReaderHistory.remember(tab.url);
        if (tab === active) {
          $('encoding').textContent = tab.encoding;
          instance?.configure({ base: base(tab) });
          if (!tab.editing) activate(tab, '', true);
        }
        sidebar.fileSaved(tab.url);
      }
      syncChanges();
      toast('已保存 ' + tab.name);
      return true;
    }).catch(error => { toast(error.message); return false; }).finally(() => {
      tab.saving = null;
      update(tab);
      resumeEditing(tab);
    });
    update(tab);
    return tab.saving;
  }

  async function canClose(targets) {
    if (closing) return false;
    closing = true;
    instance?.configure({ readOnly: true });
    try {
      for (const tab of targets) {
        if (tab.saving) await tab.saving;
        if (!dirty(tab)) continue;
        $('unsavedFile').textContent = '“' + tab.name + '” 有未保存的修改。选择“不保存”将丢弃这些修改。';
        $('unsavedFile').title = tabTitle(tab);
        prompt.returnValue = CANCEL;
        const choice = await new Promise(resolve => {
          prompt.onclose = () => resolve(prompt.returnValue);
          prompt.showModal();
        });
        if (choice === DISCARD) continue;
        if (choice !== SAVE || !await save(tab)) return false;
      }
      return true;
    } finally {
      closing = false;
      instance?.configure({ readOnly: !!owner?.saving });
      resumeEditing(owner);
    }
  }

  return { load, enter, leave, update, toggle, dirty, syncChanges, canClose, save, select, clearMatch,
    sourceMode, preferences, focus,
    get visible() { return !!instance; },
    get value() { return instance?.view.state.doc.toString() ?? ''; },
    get readOnly() { return readOnly(); },
    get selectionStart() { return instance?.view.state.selection.main.from ?? 0; },
    get selectionEnd() { return instance?.view.state.selection.main.to ?? 0; },
    get scroller() { return instance?.view.scrollDOM; },
    get focused() { return !!instance?.view.hasFocus; },
    replaceRange: (from, to, value) => instance?.replace(from, to, value) ?? false,
    undo: redo => instance?.undo(redo),
    setTypewriter: on => instance?.configure({ typewriter: on })
  };
})();
