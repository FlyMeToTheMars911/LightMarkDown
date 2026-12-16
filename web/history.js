(() => {
  'use strict';

  const RECENT = 'recent', PINNED = 'pinned';
  const LIMIT = 15;
  const LOCAL_FILE = /^file:\/\/\/[a-z]:\//i;
  const UP = 'ArrowUp', DOWN = 'ArrowDown', ESCAPE = 'Escape';
  const STRING = 'string';
  const changed = new Set();
  let syncing = false;

  function load(name, seen) {
    let entries;
    try { entries = JSON.parse(localStorage.getItem(name)); }
    catch { return []; }
    if (!Array.isArray(entries)) return [];
    const urls = [];
    for (const url of entries) {
      try {
        if (typeof url !== STRING || !LOCAL_FILE.test(url) || !isMarkdown(url)) continue;
        const key = keyOf(url);
        if (seen.has(key)) continue;
        seen.add(key);
        urls.push(url);
      } catch {
        // 跳过旧记录中编码错误的路径，不让它影响其他文件。
      }
    }
    return urls;
  }

  const seen = new Set();
  let pinned = load(PINNED, seen);
  let recent = load(RECENT, seen).slice(0, LIMIT);
  seen.clear();

  function save() {
    try {
      localStorage.setItem(PINNED, JSON.stringify(pinned));
      localStorage.setItem(RECENT, JSON.stringify(recent));
    } catch {
      toast('无法保存文件列表，本次打开期间仍可使用');
    }
    const popup = $('popup');
    const panel = popup.querySelector('.history-panel');
    if (panel && !popup.hidden) populate(panel);
  }

  /**
   * 串行更新 Windows 跳转列表。只接受同步开始后未被用户重新打开或固定的删除项。
   * @returns {Promise<void>} 当前一轮已完成或已由正在进行的同步接手
   */
  async function sync() {
    if (syncing) return;
    syncing = true;
    do {
      changed.clear();
      try {
        const removed = await host('history', null, null, { pinned, recent });
        if (!Array.isArray(removed) || !removed.length) continue;
        const keys = new Set(removed.map(keyOf));
        for (const key of changed) keys.delete(key);
        const keep = url => !keys.has(keyOf(url));
        const count = pinned.length + recent.length;
        pinned = pinned.filter(keep);
        recent = recent.filter(keep);
        if (count !== pinned.length + recent.length) save();
      } catch (error) {
        console.warn('更新任务栏文件列表失败', error);
      }
    } while (changed.size);
    syncing = false;
  }

  function commit(url) {
    changed.add(url && keyOf(url));
    save();
    sync();
  }

  function isPinned(url) {
    const key = keyOf(url);
    return pinned.some(item => keyOf(item) === key);
  }

  function remember(url) {
    if (isPinned(url) || (recent.length && keyOf(recent[0]) === keyOf(url))) return;
    const key = keyOf(url);
    recent = [url, ...recent.filter(item => keyOf(item) !== key)].slice(0, LIMIT);
    commit(url);
  }

  function rememberBatch(urls) {
    const ordered = new Map();
    for (const url of urls.slice().reverse()) {
      const key = keyOf(url);
      if (!isPinned(url) && !ordered.has(key)) ordered.set(key, url);
      if (ordered.size === LIMIT) break;
    }
    if (!ordered.size) return;
    recent = [...ordered.values(), ...recent.filter(url => !ordered.has(keyOf(url)))].slice(0, LIMIT);
    ordered.forEach((url, key) => changed.add(key));
    save();
    sync();
  }

  function toggle(url) {
    const key = keyOf(url);
    const pin = !isPinned(url);
    if (pin) {
      pinned = [url, ...pinned];
      recent = recent.filter(item => keyOf(item) !== key);
    } else {
      pinned = pinned.filter(item => keyOf(item) !== key);
      recent = [url, ...recent].slice(0, LIMIT);
    }
    commit(url);
    return pin;
  }

  function entry(url, fixed) {
    const row = el('div', 'history-item');
    const name = nameOf(url);
    const open = el('button', 'history-open');
    open.title = pathOf(url);
    open.append(icon('file'), el('span', 'label', name));
    open.onclick = () => {
      $('popup').hidden = true;
      openFiles([url]);
    };
    row.append(open);
    if (!fixed) {
      const remove = el('button', 'history-remove');
      remove.title = '从最近列表移除';
      remove.setAttribute('aria-label', remove.title + ' ' + name);
      remove.append(icon('close'));
      remove.onclick = () => {
        recent = recent.filter(item => item !== url);
        commit(url);
      };
      row.append(remove);
    }
    const pin = el('button', 'history-pin');
    pin.title = fixed ? '取消固定' : '固定到列表顶部';
    pin.setAttribute('aria-label', pin.title + ' ' + name);
    pin.setAttribute('aria-pressed', String(fixed));
    pin.append(icon('pin'));
    if (fixed) pin.append(icon('pinOff'));
    pin.onclick = () => toggle(url);
    row.append(pin);
    return row;
  }

  function group(urls, fixed) {
    const section = el('section');
    const title = fixed ? '已固定' : '最近';
    section.setAttribute('aria-label', title);
    const heading = el('div', 'history-heading', title);
    if (!fixed && urls.length) {
      const clear = el('button', 'history-clear', '清空最近');
      clear.onclick = () => { recent = []; commit(); };
      heading.append(clear);
    }
    section.append(heading);
    for (const url of urls) section.append(entry(url, fixed));
    if (!urls.length) section.append(el('p', 'history-empty', '暂无最近打开的文件'));
    return section;
  }

  function populate(panel) {
    const focused = panel.contains(document.activeElement);
    const index = [...panel.querySelectorAll('.history-item')].indexOf(document.activeElement?.closest('.history-item'));
    panel.replaceChildren();
    if (pinned.length) panel.append(group(pinned, true));
    panel.append(group(recent, false));
    if (focused) {
      const rows = panel.querySelectorAll('.history-open');
      (rows[index] || rows[0] || panel).focus({ preventScroll: true });
    }
  }

  function show(anchor) {
    const panel = el('div', 'history-panel');
    panel.tabIndex = -1;
    populate(panel);
    panel.onkeydown = event => {
      if (event.key === ESCAPE) anchor.focus({ preventScroll: true });
      if (event.key !== UP && event.key !== DOWN) return;
      event.preventDefault();
      const rows = [...panel.querySelectorAll('.history-item')];
      const position = rows.indexOf(event.target.closest('.history-item'));
      const index = event.key === DOWN ? position + 1 : Math.max(0, position - 1);
      rows[index]?.querySelector('.history-open').focus();
    };
    menu([panel], anchor);
    $('popup').scrollTop = 0;
    (panel.querySelector('.history-open') || panel).focus({ preventScroll: true });
  }

  window.ReaderHistory = { remember, rememberBatch, show, toggle, isPinned, sync,
    documents: () => [...pinned, ...recent] };
})();
