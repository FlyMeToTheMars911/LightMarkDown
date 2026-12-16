(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const panel = el('find');
  const query = el('query');
  const sensitive = el('case');
  const row = el('replaceRow');
  const replacement = el('replacement');
  const one = el('replaceOne'), all = el('replaceAll');
  const scroll = el('scroll');
  const count = el('matches');
  const MATCH = 'match';
  const CURRENT = 'current';
  const PRESSED = 'true';
  const SKIP = 'button, svg, .render-warning';
  const BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,th,td,pre,blockquote';
  const MAX_HIGHLIGHTS = 2000;
  const DEBOUNCE = 120;
  const NONE = -1;
  const ENTER = 'Enter', TAB = 'Tab';
  const UNDO = 'z', REDO = 'y';
  let timer, selected = NONE;
  let groups = [], total = 0;
  let undoInEditor = false;

  function clear(clearMatch = true) {
    clearTimeout(timer);
    if (panel.hidden && !groups.length) return;
    if (clearMatch) Editor.clearMatch();
    CSS.highlights.clear();
    groups = [];
    total = 0;
    selected = NONE;
    count.textContent = '';
    one.disabled = all.disabled = !query.value;
    // 切换标签时编辑器先释放原文档，替换操作只在显式开启的文档内有效。
    if (!Editor.visible && !row.hidden) {
      if (row.contains(document.activeElement)) query.focus();
      row.hidden = true;
      undoInEditor = false;
    }
  }

  // 按段落而非单个文本节点搜索，允许命中跨加粗、链接、代码高亮的短语。
  function indexPage() {
    const walker = document.createTreeWalker(el('page'), NodeFilter.SHOW_TEXT);
    let last, group;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (parent.closest(SKIP)) continue;
      const block = parent.closest(BLOCK);
      if (!block && !node.data.trim()) continue;
      if (!group || last !== block) {
        group = { text: '', parts: [] };
        groups.push(group);
        last = block;
      }
      group.parts.push({ node, start: group.text.length });
      group.text += node.data;
    }
  }

  function rangeAt(group, start) {
    const end = start + query.value.length;
    const range = new Range();
    const first = group.parts.findLast(p => p.start <= start);
    const last = group.parts.findLast(p => p.start < end);
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return range;
  }

  function move(step, reveal = true) {
    if (!total) return;
    selected = (selected + step + total) % total;
    let lo = 0, hi = groups.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (groups[mid].limit > selected) hi = mid;
      else lo = mid + 1;
    }
    const group = groups[lo];
    const start = group.hits.at(selected - group.limit);
    count.textContent = (selected + 1) + ' / ' + total;
    if (Editor.visible) {
      Editor.select(start, start + query.value.length, true, reveal);
      return;
    }
    const range = rangeAt(group, start);
    CSS.highlights.set(CURRENT, new Highlight(range));
    if (!reveal) return;
    const r = range.getBoundingClientRect(), area = scroll.getBoundingClientRect();
    const center = 0.4;
    scroll.scrollTop += r.top - area.top - area.height * center;
    const host = range.startContainer.parentElement.closest('pre,.table-scroll') || scroll;
    const box = host.getBoundingClientRect();
    if (r.left < box.left || r.right > box.right)
      host.scrollLeft += r.left - box.left - box.width * center;
  }

  function pattern() {
    const literal = query.value.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&');
    return new RegExp(literal, sensitive.ariaPressed === PRESSED ? 'gu' : 'giu');
  }

  function search(reveal = true, offset) {
    const previous = selected;
    clear();
    if (panel.hidden || !query.value) return;
    // 编辑器只挂载可见的部分，查找使用 Markdown 源文位置，跳转交给编辑器。
    if (Editor.visible) groups = [{ text: Editor.value }];
    else indexPage();
    const regex = pattern();
    const marks = Editor.visible ? null : new Highlight();
    for (const group of groups) {
      group.hits = [];
      for (const match of group.text.matchAll(regex)) {
        group.hits.push(match.index);
        if (++total <= MAX_HIGHLIGHTS && marks) marks.add(rangeAt(group, match.index));
      }
      group.limit = total;
    }
    groups = groups.filter(group => group.hits.length);
    if (!total) {
      count.textContent = '无结果';
      one.disabled = all.disabled = true;
      return;
    }
    if (marks) CSS.highlights.set(MATCH, marks);
    selected = reveal ? 0 : Math.max(0, Math.min(previous, total - 1));
    if (Editor.visible && offset != null)
      selected = Math.max(0, groups[0].hits.findIndex(start => start >= offset));
    move(0, reveal);
  }

  function close() {
    clear();
    panel.hidden = true;
    row.hidden = true;
    undoInEditor = false;
    if (Editor.visible) Editor.focus();
    else scroll.focus({ preventScroll: true });
  }

  function open(replacing = false, phrase) {
    const selection = window.getSelection();
    if (Editor.visible) {
      if (Editor.selectionStart !== Editor.selectionEnd)
        phrase ||= Editor.value.slice(Editor.selectionStart, Editor.selectionEnd);
    } else if (selection.anchorNode && el('page').contains(selection.anchorNode))
      phrase = selection.toString().trim();
    if (phrase) query.value = phrase;
    undoInEditor = false;
    row.hidden = !replacing || !Editor.visible || Editor.readOnly;
    panel.hidden = false;
    query.focus();
    query.select();
    search(true, replacing && phrase && Editor.visible ? Editor.selectionStart : undefined);
  }

  function next(reverse) {
    if (panel.hidden) return open();
    if (!total) return search();
    move(reverse ? -1 : 1);
  }

  // 全部替换只向编辑器提交一次操作。替换文本按字面量处理，保留 $& 等内容。
  function substitute(every) {
    if (panel.hidden || row.hidden || !Editor.visible || Editor.readOnly || !query.value) return;
    if (!total || groups[0].text !== Editor.value) search();
    if (!total) return;
    const { text, hits } = groups[0];
    const start = every ? hits[0] : hits[selected];
    const end = (every ? hits.at(-1) : hits[selected]) + query.value.length;
    const before = text.slice(start, end);
    const value = replacement.value;
    const after = every ? before.replace(pattern(), () => value) : value;
    const changed = before !== after;
    if (changed) {
      undoInEditor = Editor.replaceRange(start, end, after);
      if (!undoInEditor) { toast('未能替换，请重新选择。'); return; }
    }
    replacement.focus({ preventScroll: true });
    search(true, start + after.length);
    if (every) toast(changed ? '已替换 ' + hits.length + ' 处' : '替换内容相同，未改动文档');
  }

  panel.oninput = () => { undoInEditor = false; };
  query.oninput = () => {
    clear();
    timer = setTimeout(search, DEBOUNCE);
  };
  panel.onkeydown = e => {
    if (e.isComposing || e.altKey) return;
    const field = e.target, key = e.key.toLowerCase();
    if (undoInEditor && e.ctrlKey && (key === UNDO || key === REDO) && Editor.visible && !Editor.readOnly) {
      e.preventDefault();
      e.stopPropagation();
      Editor.undo(key === REDO || e.shiftKey);
      field.focus({ preventScroll: true });
      search(false);
      return;
    }
    if (field !== query && field !== replacement) return;
    if (e.key === TAB && !row.hidden && !e.ctrlKey && (field === query) !== e.shiftKey) {
      e.preventDefault();
      (field === query ? replacement : query).focus();
    }
    if (e.key !== ENTER) return;
    e.preventDefault();
    if (e.ctrlKey) document.execCommand('insertText', false, '\n');
    else if (field === query) next(e.shiftKey);
    else substitute(false);
  };
  sensitive.onclick = () => {
    sensitive.ariaPressed = String(sensitive.ariaPressed !== PRESSED);
    search();
    query.focus();
  };
  el('next').onclick = () => next(false);
  el('prev').onclick = () => next(true);
  el('endFind').onclick = close;
  one.onclick = () => substitute(false);
  all.onclick = () => substitute(true);

  window.ReaderSearch = { open, next, close, clear, replace: phrase => open(true, phrase), refresh: () => search(false) };
})();
