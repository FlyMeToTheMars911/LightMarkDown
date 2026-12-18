'use strict';

const LIGHT = 'light', DARK = 'dark';
const defaults = { size: 17, sideWidth: 242, theme: LIGHT, wrap: true, hidden: false, wide: false };
const prefs = { ...defaults, ...JSON.parse(localStorage.getItem('settings') || '{}') };
const page = $('page'), scroller = $('scroll'), strip = $('tabs'), popup = $('popup');
const tabs = [];
const recentlyClosed = [];
const MAX_RECENT = 15;
let active, guide, controller, loaded = false;
let untitledNumber = 0;

function newDocument() {
  const id = ++untitledNumber;
  const folder = sidebar.currentFolder || active?.folder ||
    (active?.url && active.url !== guide ? new URL('.', active.url).href : null);
  const tab = {
    key: 'untitled:' + id, url: null, name: '未命名 ' + id + '.md', folder,
    top: 0, left: 0, raw: false, editing: true, encoding: 'UTF-8'
  };
  if (!$('find').hidden) ReaderSearch.close();
  if (tabs[0]?.starter) tabs.shift().button.remove();
  tabs.push(tab);
  activate(tab);
}

function pathOptions(tab) {
  if (!tab.url) return [];
  return [
    ['copy', '复制完整路径', () => copyPath(tab)],
    ['folder', '在资源管理器中显示', () => host('reveal', tab.url)]
  ];
}

function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.style.setProperty('--sidebar', prefs.sideWidth + 'px');
  root.style.setProperty('--size', prefs.size + 'px');
  page.classList.toggle('wide', prefs.wide);
  page.classList.toggle('nowrap', !prefs.wrap);
  Editor.preferences();
  document.body.classList.toggle('collapsed', prefs.hidden);
  document.querySelector('[data-action="wrap"]').ariaPressed = String(prefs.wrap);
  $('theme').replaceChildren(icon(prefs.theme === DARK ? 'sun' : 'moon'));
  $('theme').title = prefs.theme === DARK ? '切换浅色模式' : '切换深色模式';
  localStorage.setItem('settings', JSON.stringify(prefs));
  sidebar.layout();
}

function setFont(size) {
  const min = 12, max = 36;
  prefs.size = Math.min(max, Math.max(min, size));
  applyPrefs();
  if ($('fontSize')) $('fontSize').textContent = prefs.size + ' px';
  else toast('字号  ' + prefs.size + ' px');
}

function createTabButton(tab) {
  const button = el('button', 'tab');
  button.setAttribute('role', 'tab');
  button.setAttribute('aria-selected', 'false');
  button.title = tabTitle(tab);
  const close = el('span', 'close');
  close.title = '关闭  Ctrl+W';
  close.append(icon('close'));
  button.append(icon('file'), el('span', 'label', tab.name), close);
  button.onclick = e => close.contains(e.target) ? closeTab(tab) : activate(tab);
  button.onauxclick = e => { const MIDDLE = 1; if (e.button === MIDDLE) closeTab(tab); };
  button.oncontextmenu = e => {
    e.preventDefault();
    menu([
      ...pinOptions(tab),
      ['close', '关闭标签', () => closeTab(tab)],
      ['files', '关闭其他标签', () => keepOnly(tab)],
      ...pathOptions(tab)
    ], button);
  };
  return button;
}

const cancelTabDrag = setupTabReorder(strip, tabs);

function renderTabs() {
  cancelTabDrag();
  for (const tab of tabs) {
    if (!tab.button) {
      tab.button = createTabButton(tab);
      strip.append(tab.button);
    }
  }
  strip.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', 'false');
  active?.button.setAttribute('aria-selected', 'true');
  $('allTabs').hidden = tabs.length < 2;
  revealTab();
}

function revealTab() {
  active?.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

new ResizeObserver(revealTab).observe(strip);

function pinOptions(tab) {
  if (!tab.url || tab.url === guide) return [];
  const pinned = ReaderHistory.isPinned(tab.url);
  return [[pinned ? 'pinOff' : 'pin', pinned ? '取消固定' : '固定到最近列表顶部', () => {
    const fixed = ReaderHistory.toggle(tab.url);
    toast(fixed ? '已固定，可从工具栏的最近列表打开' : '已取消固定');
  }], null];
}

function openFiles(urls, hash = '') {
  let chosen;
  const lookup = new Map(tabs.map(tab => [tab.key, tab]));
  for (const url of urls) {
    const key = keyOf(url);
    chosen = lookup.get(key);
    if (!chosen) {
      chosen = { url, key, name: nameOf(url), top: 0, left: 0, raw: false };
      lookup.set(key, chosen);
      tabs.push(chosen);
    }
  }
  if (!chosen) return;
  if (chosen.url !== guide && tabs[0]?.starter && !urls.includes(guide)) tabs.shift().button.remove();
  activate(chosen, hash);
}

function accept({ files, folder, error, opened, newDocument: create }) {
  if (error) toast(error);
  const SINGLE = 1;
  if (files.length > SINGLE && opened) ReaderHistory.rememberBatch(opened.filter(url => url !== guide));
  if (files.length) openFiles(files);
  if (folder) sidebar.show('files', folder);
  if (create) newDocument();
}

async function closeTab(tab) {
  if (!tab || !await Editor.canClose([tab])) return;
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  if (tab.url) recentlyClosed.unshift(tab.url);
  recentlyClosed.length = Math.min(recentlyClosed.length, MAX_RECENT);
  tabs.splice(index, 1);
  tab.button.remove();
  Editor.syncChanges();
  if (active === tab) activate(tabs[index] || tabs.at(-1));
  else renderTabs();
}

async function keepOnly(tab) {
  const targets = tabs.filter(t => t !== tab);
  if (!await Editor.canClose(targets)) return;
  for (const target of targets) {
    target.button.remove();
    tabs.splice(tabs.indexOf(target), 1);
  }
  Editor.syncChanges();
  activate(tab || tabs.at(-1));
}

function switchTab(step) {
  if (active) activate(tabs[(tabs.indexOf(active) + step + tabs.length) % tabs.length]);
}

function jumpTo(hash) {
  try { sidebar.jump(decodeURIComponent(hash.slice(1))); }
  catch { toast('锚点格式无效'); }
}

function decorateGuide() {
  const heading = page.querySelector('h1');
  const summary = heading?.nextElementSibling;
  if (!summary) return;
  const cover = el('div', 'cover');
  heading.before(cover);
  cover.append(heading, summary);
}

/**
 * 切换时释放旧页面和搜索索引，仅未保存的标签保留草稿。
 * @param {object} tab 目标标签
 * @param {string} hash 目标章节
 * @param {boolean} reload 强制重读文件
 * @returns {Promise<void>} 当前页面渲染完成
 */
async function activate(tab, hash = '', reload = false) {
  popup.hidden = true;
  if (tab && tab === active && loaded && !reload && !((tab.raw || tab.editing) && hash)) {
    if (tab.url && tab.url !== guide) ReaderHistory.remember(tab.url);
    renderTabs();
    if (hash) jumpTo(hash);
    return;
  }
  if (active && loaded && !Editor.visible) {
    active.top = scroller.scrollTop;
    active.left = scroller.scrollLeft;
    active.readRatio = active.top / Math.max(1, scroller.scrollHeight - scroller.clientHeight);
  }
  Editor.leave();
  controller?.abort();
  controller = new AbortController();
  const signal = controller.signal;
  active = tab;
  loaded = false;
  ReaderSearch.clear();
  $('preview').close();
  renderTabs();
  page.replaceChildren();
  page.classList.remove('raw');
  sidebar.setOutline(page);
  sidebar.markFile();
  $('empty').hidden = !!tab;
  page.hidden = !tab;
  $('info').hidden = !tab;
  $('location').hidden = !tab;
  $('edit').disabled = true;
  $('save').hidden = true;
  scroller.hidden = false;
  $('length').textContent = $('encoding').textContent = '';
  if (!tab) { host('title', ''); ReaderSearch.close(); return; }
  if (hash) tab.raw = tab.editing = false;
  $('edit').replaceChildren(icon(tab.editing ? 'eye' : 'edit'), tab.editing ? '阅读' : '编辑');
  $('edit').title = tab.editing ? '返回阅读视图' : '实时编辑  Ctrl+E';
  Editor.update(tab);
  const wait = setTimeout(() => {
    if (!signal.aborted) page.append(el('p', 'hint', '正在打开文档…'));
  }, 180);
  try {
    const doc = !tab.url || Editor.dirty(tab) ? { source: tab.draft ?? '', encoding: tab.encoding } :
      await readDocument(tab.url, signal, tab.editing);
    const source = tab.editing ? doc.source : doc.source.toString();
    const { encoding } = doc;
    signal.throwIfAborted();
    if (tab.editing) {
      await Editor.load();
      signal.throwIfAborted();
      scroller.hidden = true;
      Editor.enter(tab, doc);
    } else if (tab.raw) {
      page.classList.add('raw');
      page.replaceChildren(el('pre', 'source', source));
    } else {
      await ReaderRender.render(page, source, tab.url || tab.folder || tab.key, {
        signal,
        theme: prefs.theme,
        readInclude: async url => (await readDocument(url, signal)).source,
        onLayout: () => { sidebar.layout(); ReaderSearch.refresh(); }
      });
      if (tab.url === guide) decorateGuide();
    }
    signal.throwIfAborted();
    if (!tab.editing && !source.trim()) page.replaceChildren(el('p', 'hint', '这是一个空文件'));
    $('encoding').textContent = encoding;
    $('length').textContent = source.length.toLocaleString('zh-CN') + ' 字符';
    if (tab.url && tab.url !== guide) ReaderHistory.remember(tab.url);
    if (!tab.editing) {
      sidebar.setOutline(page);
      const top = tab.previewRatio == null ? tab.top :
        tab.previewRatio * (scroller.scrollHeight - scroller.clientHeight);
      tab.previewRatio = undefined;
      scroller.scrollTo(tab.left, top);
      if (hash) jumpTo(hash);
      ReaderSearch.refresh();
      if ($('find').hidden) scroller.focus({ preventScroll: true });
    }
    loaded = true;
    $('edit').disabled = false;
  } catch (error) {
    if (signal.aborted) return;
    Editor.leave();
    scroller.hidden = false;
    $('edit').disabled = !tab.editing;
    const retry = el('button', 'primary', '重新加载');
    retry.onclick = () => activate(tab, '', true);
    page.replaceChildren(el('h2', '', '无法打开 ' + tab.name), el('p', '', error.message), retry);
  } finally {
    clearTimeout(wait);
  }
}

function showImage(src) {
  $('preview').querySelector('img').src = src;
  $('preview').showModal();
}

async function follow(link) {
  const FILE = 'file:';
  if (!link) return toast('无法打开链接，请检查路径和文档保存位置');
  if (link.startsWith('#')) return jumpTo(link);
  const url = new URL(link);
  if (url.protocol !== FILE) return host('external', url.href);
  const hash = url.hash;
  url.hash = url.search = '';
  if (isDirectory(url.href)) return sidebar.show('files', url.href);
  if (isMarkdown(url.href)) {
    active.starter = false;
    return openFiles([url.href], hash);
  }
  if (/\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)$/i.test(url.pathname)) return showImage(localUrl(url.href));
  const result = await host('attachment', url.href);
  if (result?.folder) sidebar.show('files', result.folder);
  if (result?.notice) toast(result.notice);
}

page.onclick = e => {
  const anchor = e.target.closest('a[href]');
  if (anchor) {
    e.preventDefault();
    follow(anchor.getAttribute('href'));
  } else if (e.target instanceof HTMLImageElement && e.target.src) showImage(e.target.src);
};
$('preview').onclose = () => {
  const image = $('preview').querySelector('img');
  image.classList.remove('actual');
  image.removeAttribute('src');
};
$('preview').onclick = e => {
  if (e.target instanceof HTMLImageElement) e.target.classList.toggle('actual');
  else $('preview').close();
};
strip.onwheel = e => { strip.scrollLeft += e.deltaY; };
document.querySelector('main').addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setFont(prefs.size - Math.sign(e.deltaY));
}, { passive: false });

async function copyPath(tab) {
  try { await navigator.clipboard.writeText(pathOf(tab.url)); toast('已复制文件路径'); }
  catch { toast('未能访问剪贴板'); }
}

function menu(rows, anchor) {
  popup.replaceChildren();
  for (const row of rows) {
    if (!row) { popup.append(el('hr')); continue; }
    if (row instanceof HTMLElement) { popup.append(row); continue; }
    const [symbol, text, fn, key, title] = row;
    const option = el('button');
    option.append(icon(symbol), el('span', 'label', text));
    if (key) option.append(el('small', '', key));
    if (title) option.title = title;
    option.onclick = () => { popup.hidden = true; fn(); };
    popup.append(option);
  }
  popup.hidden = false;
  const box = anchor.getBoundingClientRect();
  const margin = 8;
  popup.style.left = Math.min(innerWidth - popup.offsetWidth - margin, Math.max(margin, box.right - popup.offsetWidth)) + 'px';
  popup.style.top = box.bottom + 5 + 'px';
}

function format(anchor) {
  const buttons = el('div', 'fontButtons');
  const smaller = el('button'), bigger = el('button'), reset = el('button');
  reset.id = 'fontSize';
  reset.textContent = prefs.size + ' px';
  reset.title = '恢复默认字号';
  smaller.append(icon('minus'));
  bigger.append(icon('plus'));
  smaller.title = '缩小字号  Ctrl+Shift+-';
  bigger.title = '放大字号  Ctrl+Shift+=';
  smaller.onclick = () => setFont(prefs.size - 1);
  bigger.onclick = () => setFont(prefs.size + 1);
  reset.onclick = () => setFont(defaults.size);
  buttons.append(el('span', '', '字号'), smaller, reset, bigger);
  menu([buttons, null,
    [prefs.wide ? 'check' : 'focus', '铺满阅读区', () => { prefs.wide = !prefs.wide; applyPrefs(); }],
    [prefs.wrap ? 'check' : 'wrap', '自动换行', actions.wrap, 'Alt+Z'],
    [prefs.theme === DARK ? 'sun' : 'moon', prefs.theme === DARK ? '浅色模式' : '深色模式', actions.theme]
  ], anchor);
}

function more(anchor) {
  const rows = [
    ['filePlus', '新建文件', newDocument, 'Ctrl+N'],
    ['search', '快速打开', actions.quick, 'Ctrl+P'],
    ['folderPlus', '打开文件夹', actions.folder, 'Ctrl+Shift+O'],
    ['clock', '最近打开与已固定', () => ReaderHistory.show(anchor), 'Ctrl+R'],
    ['book', '阅读指南', actions.guide]
  ];
  if (active) rows.push(null,
    ...pinOptions(active),
    [active.editing ? 'eye' : 'edit', active.editing ? '返回阅读' : '实时编辑', actions.edit, active.editing ? '' : 'Ctrl+E'],
    ['code', active.editing && active.sourceMode ? '返回实时编辑' : '编辑源码', actions.source, 'Ctrl+/'],
    ...(!active.url || active.editing || Editor.dirty(active) ? [['save', '保存', actions.save, 'Ctrl+S']] : []),
    ['copy', '另存为', actions.saveAs, 'Ctrl+Shift+S'],
    ...(active.url ? [['reload', '重新加载', actions.reload, 'F5']] : []),
    ['search', '查找替换', actions.replace, 'Ctrl+H'],
    ['code', active.raw ? '查看渲染结果' : '只读源文', actions.raw, active.editing ? '' : 'Ctrl+U'],
    ['focus', '专注模式', actions.focus, 'F8'],
    [document.body.classList.contains('typewriter') ? 'check' : 'edit', '打字机模式', actions.typewriter, 'F9'],
    ['focus', document.body.classList.contains('fullscreen') ? '退出全屏' : '全屏', actions.fullscreen, 'F11'],
    ['print', '打印 / 保存 PDF', actions.print, 'Ctrl+Shift+P'],
    null, ...pathOptions(active),
    ['close', '关闭全部标签', () => keepOnly()]);
  menu(rows, anchor);
}

const actions = {
  newFile: newDocument,
  edit: Editor.toggle,
  source: Editor.sourceMode,
  save: () => Editor.save(),
  saveAs: () => Editor.save(active, true),
  recent: anchor => ReaderHistory.show(anchor || $('recent')),
  quick: QuickOpen.show,
  pick: () => host('pick'),
  folder: () => host('folder'),
  reveal: () => active?.url ? host('reveal', active.url) : Editor.save(),
  print: async () => {
    if (!loaded) return;
    if (active.editing) await actions.raw();
    const signal = controller.signal;
    await ReaderRender.preparePrint();
    if (!signal.aborted) host('print');
  },
  raw: () => {
    if (!active) return;
    active.editing = false;
    active.raw = !active.raw;
    return activate(active, '', true);
  },
  reload: async () => {
    const tab = active;
    if (!tab?.url || !await Editor.canClose([tab])) return;
    tab.draft = undefined;
    tab.savedDoc = undefined;
    Editor.syncChanges();
    activate(tab, '', true);
  },
  guide: () => openFiles([guide]),
  closePreview: () => $('preview').close(),
  sidebar: () => { prefs.hidden = !prefs.hidden; applyPrefs(); },
  outline: () => sidebar.show('outline'),
  articles: sidebar.toggleList,
  files: () => sidebar.show('files'),
  rescan: sidebar.rescan,
  up: sidebar.up,
  wrap: () => { prefs.wrap = !prefs.wrap; applyPrefs(); },
  theme: () => {
    prefs.theme = prefs.theme === LIGHT ? DARK : LIGHT;
    applyPrefs();
    host('theme', prefs.theme);
    if (page.querySelector('.mermaid-block')) activate(active, '', true);
  },
  focus: () => { $('leaveFocus').hidden = !document.body.classList.toggle('focus'); },
  fullscreen: async () => {
    const on = await host('fullscreen');
    if (on != null) document.body.classList.toggle('fullscreen', on);
  },
  typewriter: async () => {
    if (!active) return;
    if (!Editor.visible) await Editor.toggle();
    if (Editor.visible) Typewriter.toggle();
  },
  top: () => (Editor.scroller || scroller).scrollTo(0, 0),
  find: () => active && ReaderSearch.open(),
  replace: async () => {
    const tab = active;
    if (!tab || !loaded) return;
    const selection = window.getSelection();
    const phrase = page.contains(selection.anchorNode) ? selection.toString() : '';
    if (!Editor.visible) await Editor.toggle();
    if (active === tab && Editor.visible) ReaderSearch.replace(phrase || undefined);
  },
  menu: more, format,
  allTabs: anchor => menu(tabs.map(t => [t === active ? 'check' : 'file', t.name, () => activate(t), null, tabTitle(t)]), anchor)
};
let lastAnchor;
document.addEventListener('click', e => {
  const button = e.target.closest('[data-action]');
  if (e.composedPath().includes(popup)) return;
  const toggle = !popup.hidden && lastAnchor === button;
  popup.hidden = true;
  if (!button || toggle) return;
  lastAnchor = button;
  actions[button.dataset.action]?.(button);
});
window.addEventListener('resize', () => { popup.hidden = true; });

const shortcuts = {
  'ctrl+n': newDocument, 'ctrl+shift+n': newDocument,
  'ctrl+e': actions.edit, 'ctrl+s': actions.save, 'ctrl+shift+s': actions.saveAs,
  'ctrl+r': actions.recent, 'ctrl+p': actions.quick, 'ctrl+shift+p': actions.print,
  'ctrl+,': () => format(document.querySelector('.aa')), 'ctrl+h': actions.replace,
  'ctrl+/': actions.source, 'ctrl+shift+l': actions.sidebar,
  'ctrl+shift+1': actions.outline, 'ctrl+shift+2': () => sidebar.show('files', null, true),
  'ctrl+shift+3': actions.files,
  'ctrl+o': actions.pick, 'ctrl+shift+o': actions.folder, 'ctrl+b': actions.sidebar,
  'ctrl+f': actions.find, 'ctrl+w': () => closeTab(active),
  'ctrl+tab': () => switchTab(1), 'ctrl+shift+tab': () => switchTab(-1),
  'ctrl+shift+t': () => { if (recentlyClosed.length) openFiles([recentlyClosed.shift()]); },
  'ctrl+u': actions.raw, 'alt+z': actions.wrap,
  'ctrl+=': () => setFont(prefs.size + 1), 'ctrl+-': () => setFont(prefs.size - 1),
  'ctrl+0': () => setFont(defaults.size),
  'ctrl+shift+=': () => setFont(prefs.size + 1), 'ctrl+shift+-': () => setFont(prefs.size - 1),
  'ctrl+shift+0': () => setFont(defaults.size),
  f8: actions.focus, f9: actions.typewriter, f11: actions.fullscreen,
  f5: actions.reload, f3: () => ReaderSearch.next(false), 'shift+f3': () => ReaderSearch.next(true),
  escape: () => {
    if (!popup.hidden) popup.hidden = true;
    else if (!$('find').hidden) ReaderSearch.close();
    else if (!$('leaveFocus').hidden) actions.focus();
    else if (document.body.classList.contains('fullscreen')) actions.fullscreen();
  }
};
document.addEventListener('keydown', e => {
  if (e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  const key = shortcutKey(e);
  if (!Object.hasOwn(shortcuts, key)) return;
  e.preventDefault();
  shortcuts[key]();
});

document.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  $('drop').hidden = false;
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').hidden = true; });
document.addEventListener('drop', e => {
  e.preventDefault();
  $('drop').hidden = true;
  const files = Array.from(e.dataTransfer.files);
  if (files.length) host('drop', null, files);
});
window.addEventListener('openpaths', e => accept(e.detail));
window.addEventListener('requestclose', async () => {
  if (await Editor.canClose([...tabs])) host('exit');
});
applyPrefs();
host('theme', prefs.theme);
host('ready').then(data => {
  guide = data.guide;
  ReaderHistory.sync();
  if (!data.opened.files.length && !data.opened.newDocument && !tabs.length) {
    openFiles([guide]);
    active.starter = true;
  }
  accept(data.opened);
});
