'use strict';

const sidebar = (() => {
  const OUTLINE = 'outline', FILES = 'files';
  const outline = $(OUTLINE), tree = $('fileTree'), scroller = $('scroll');
  const headingSelector = 'h1,h2,h3,h4,h5,h6';
  const padding = 22;
  const ROW_HEIGHT = 34, BUFFER = 12, HIDDEN = -1;
  let root, pinned = false, flat = false, mode = OUTLINE;
  let items = [], rows = [], current, selected, jumpPosition, jumpHeight, frame;
  let editing = false, first = 0, last = 0;

  function branch(parent, label, kind, depth) {
    const row = el('button', 'row');
    const children = kind && el('div', 'children');
    const caret = el('span', 'caret');
    caret.append(icon('right'));
    row.style.setProperty('--level', depth);
    row.append(caret);
    if (kind) row.append(icon(kind));
    row.append(el('span', 'label', label));
    row.title = label;
    parent.append(row);
    if (children) parent.append(children);
    return { row, children, caret };
  }

  function fold(item, collapsed) {
    item.children.hidden = collapsed;
    item.row.setAttribute('aria-expanded', String(!collapsed));
  }

  /**
   * 只挂载可见标题及少量缓冲行，使用上下留白保持完整滚动高度。
   * @param {boolean} force 标题或折叠状态变更后强制重绘
   * @returns {void} 同步更新大纲窗口
   */
  function drawRows(force = false) {
    if (!rows.length) return;
    const top = Math.floor(outline.scrollTop / ROW_HEIGHT);
    const bottom = top + Math.ceil(outline.clientHeight / ROW_HEIGHT) + 1;
    if (!force && top >= first && (bottom <= last || last === rows.length)) return;
    first = Math.max(0, Math.min(top, rows.length) - BUFFER);
    last = Math.min(rows.length, bottom + BUFFER);
    const fragment = document.createDocumentFragment();
    function spacer(count) {
      const block = el('div');
      block.style.height = count * ROW_HEIGHT + 'px';
      fragment.append(block);
    }
    spacer(first);
    for (let i = first; i < last; i++) {
      const item = rows[i];
      const { row, caret } = branch(fragment, item.title || '无标题', null, item.depth);
      if (item.hasChildren) row.setAttribute('aria-expanded', String(!item.collapsed));
      row.classList.toggle('active', item === current);
      row.onclick = e => {
        if (item.hasChildren && caret.contains(e.target)) {
          item.collapsed = !item.collapsed;
          updateRows();
        } else jumpToHeading(item);
      };
    }
    spacer(rows.length - last);
    outline.replaceChildren(fragment);
  }

  function visibleAncestor(item) {
    while (item?.index === HIDDEN) item = item.parent;
    return item;
  }

  function updateRows() {
    rows = [];
    for (const item of items) {
      const parent = item.parent;
      if (parent && (parent.collapsed || parent.index === HIDDEN)) item.index = HIDDEN;
      else { item.index = rows.length; rows.push(item); }
    }
    current = visibleAncestor(selected);
    if (rows.length) drawRows(true);
    else outline.replaceChildren(el('p', 'hint', '文档中暂无标题'));
  }

  function setOutline(page, source) {
    if (source && editing && source.length === items.length &&
        source.every((h, i) => h.level === items[i].level)) {
      let redraw = false;
      source.forEach((h, i) => {
        const item = items[i];
        if (item.title !== h.title && item.index >= first && item.index < last) redraw = true;
        item.heading = h;
        item.title = h.title;
      });
      if (redraw) drawRows(true);
      layout();
      return;
    }
    if (!editing || !source) outline.scrollTop = 0;
    editing = !!source;
    selected = current = null;
    jumpPosition = null;
    items = [];
    const stack = [];
    for (const heading of source || page.querySelectorAll(headingSelector)) {
      const level = source ? heading.level : Number(heading.tagName[1]);
      while (stack.length && stack.at(-1).level >= level) stack.pop();
      const parent = stack.at(-1);
      const title = source ? heading.title : heading.textContent.trim();
      const item = { heading, title, level, depth: stack.length, parent, collapsed: false };
      if (parent) parent.hasChildren = true;
      stack.push(item);
      items.push(item);
    }
    updateRows();
    layout();
  }

  function jump(id) {
    const key = id.toLowerCase().replace(/\s+/g, '-');
    const hit = items.find(i => i.heading.dataset?.anchor === key || i.title === id);
    if (!hit) { toast('未找到标题「' + id + '」'); return; }
    jumpToHeading(hit);
  }

  function jumpToHeading(hit) {
    if (editing) return Editor.select(hit.heading.offset);
    scroller.scrollTop = Math.max(0, hit.heading.offsetTop - padding);
    jumpPosition = scroller.scrollTop;
    jumpHeight = scroller.scrollHeight;
    scroller.focus({ preventScroll: true });
    select(hit);
  }

  function revealCurrent() {
    if (!current || mode !== OUTLINE || !outline.clientHeight) return;
    const top = current.index * ROW_HEIGHT;
    if (top < outline.scrollTop) outline.scrollTop = top;
    else if (top + ROW_HEIGHT > outline.scrollTop + outline.clientHeight)
      outline.scrollTop = top + ROW_HEIGHT - outline.clientHeight;
    drawRows();
  }

  function select(item) {
    selected = item;
    item = visibleAncestor(item);
    if (!item || item === current) return;
    outline.querySelector('.active')?.classList.remove('active');
    current = item;
    revealCurrent();
    if (current.index >= first && current.index < last)
      outline.children[current.index - first + 1].classList.add('active');
  }

  function layout() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const area = Editor.visible ? Editor.scroller : scroller;
      if (!area) return;
      const distance = area.scrollHeight - area.clientHeight;
      const ratio = distance > 0 ? area.scrollTop / distance : 0;
      const percentage = Math.round(ratio * 100) + '%';
      $('progress').style.setProperty('--progress', percentage);
      $('progress').lastElementChild.textContent = percentage;
      if (!items.length || editing !== Editor.visible) return;
      // 多个标题同时位于文末时，保留点选的标题，直到读者主动滚动。
      if (jumpPosition !== null && jumpHeight !== scroller.scrollHeight) {
        // 延迟加载的图片或图表可能改变文档高度、进而改变浏览器允许的最大滚动位置。
        scroller.scrollTop = Math.max(0, selected.heading.offsetTop - padding);
        jumpPosition = scroller.scrollTop;
        jumpHeight = scroller.scrollHeight;
      }
      if (jumpPosition === scroller.scrollTop) return;
      jumpPosition = null;
      const edge = editing ? Editor.selectionStart : scroller.scrollTop + padding + 4;
      let lo = 0, hi = items.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const heading = items[mid].heading;
        if ((editing ? heading.offset : heading.offsetTop) <= edge) lo = mid + 1;
        else hi = mid;
      }
      const end = 1;
      select(!editing && ratio >= end ? items.at(-1) : items[Math.max(0, lo - 1)]);
    });
  }

  function markFile() {
    if (active?.url && root && !pinned && !active.key.startsWith(keyOf(root))) {
      const dir = new URL('.', active.url).href;
      if (mode === FILES) scan(dir);
      else root = null;
    }
    for (const row of tree.querySelectorAll('[data-path]')) {
      row.classList.toggle('active', row.dataset.path === active?.key);
    }
  }

  async function list(url, parent, depth) {
    parent.dataset.folder = keyOf(url);
    parent.dataset.depth = depth;
    const pending = el('p', 'hint', '正在读取…');
    parent.replaceChildren(pending);
    let files = await host('list', url);
    if (!pending.isConnected) return;
    if (flat) files = files?.filter(path => !isDirectory(path));
    if (!files?.length) {
      pending.textContent = files ? '没有可阅读的文件' : '无法打开目录';
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const path of files) {
      const folder = isDirectory(path);
      const item = branch(fragment, nameOf(path), folder ? 'folder' : 'file', depth);
      if (folder) {
        fold(item, true);
        item.row.onclick = () => {
          fold(item, !item.children.hidden);
          if (!item.children.childElementCount) list(path, item.children, depth + 1);
        };
      } else {
        item.row.dataset.path = keyOf(path);
        item.row.onclick = () => openFiles([path]);
      }
    }
    parent.replaceChildren(fragment);
    markFile();
  }

  function fileSaved(url) {
    const folder = new URL('.', url).href;
    const target = [tree, ...tree.querySelectorAll('[data-folder]')]
      .find(node => node.dataset.folder === keyOf(folder));
    if (target && root) list(folder, target, Number(target.dataset.depth));
    else markFile();
  }

  function scan(url) {
    root = url;
    $('folderName').textContent = nameOf(root);
    $('folderName').title = pathOf(root);
    $('directory').firstElementChild.disabled = new URL('../', root).href === root;
    list(root, tree, 0);
  }

  function show(which, folder, listOnly = false) {
    const change = which === FILES && flat !== listOnly;
    if (which === FILES) {
      flat = listOnly;
      $('flatList').ariaPressed = String(flat);
      $('flatList').title = flat ? '文件树  Ctrl+Shift+3' : '文档列表  Ctrl+Shift+2';
    }
    mode = which;
    prefs.hidden = false;
    applyPrefs();
    for (const key of [OUTLINE, FILES]) {
      $(key).hidden = key !== mode;
      $(key + 'Tab').classList.toggle('selected', key === mode);
    }
    if (folder) pinned = true;
    if (mode === FILES && (folder || !root || change))
      scan(folder || root || active?.folder || new URL('.', active?.url || guide).href);
    if (mode === OUTLINE) revealCurrent();
  }

  scroller.addEventListener('scroll', () => layout(false), { passive: true });
  outline.addEventListener('scroll', () => drawRows(), { passive: true });
  new ResizeObserver(() => { if (outline.clientHeight) revealCurrent(); }).observe(outline);
  const observer = new ResizeObserver(() => layout());
  observer.observe(scroller);
  observer.observe($('page'));
  const grip = $('splitter');
  grip.onpointerdown = e => grip.setPointerCapture(e.pointerId);
  grip.onpointermove = e => {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    prefs.sideWidth = Math.min(460, Math.max(192, e.clientX));
    document.documentElement.style.setProperty('--sidebar', prefs.sideWidth + 'px');
  };
  grip.onlostpointercapture = () => applyPrefs();
  grip.ondblclick = () => { prefs.sideWidth = defaults.sideWidth; applyPrefs(); };
  $('outlineTab').classList.add('selected');
  return { show, setOutline, setSourceOutline: headings => setOutline(null, headings),
    get currentFolder() { return mode === FILES && !prefs.hidden ? root : null; },
    toggleList: () => show(FILES, null, !flat),
    fileSaved,
    jump, layout, markFile, rescan: () => scan(root), up: () => scan(new URL('../', root).href) };
})();
