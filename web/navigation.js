'use strict';

const QuickOpen = (() => {
  const dialog = $('quick'), query = $('filter'), list = $('choices');
  const MAX_ROWS = 60, DOWN = 'ArrowDown', UP = 'ArrowUp', ENTER = 'Enter';
  let files, selected, sequence = 0;

  function choose(index) {
    const count = list.querySelectorAll('button').length;
    if (!count) return;
    list.children[selected]?.classList.remove('current');
    selected = (index + count) % count;
    list.children[selected].classList.add('current');
    list.children[selected].scrollIntoView({ block: 'nearest' });
  }

  function refresh() {
    const words = query.value.trim().toLowerCase().split(/\s+/);
    list.replaceChildren();
    selected = 0;
    for (const item of files.values()) {
      if (!words.every(word => item.path.toLowerCase().includes(word))) continue;
      const button = el('button');
      button.title = item.path;
      const label = el('span', 'label');
      const detail = item.url ? item.path : '未保存的草稿';
      label.append(el('strong', '', item.name), el('small', '', detail));
      button.append(icon(item.url && ReaderHistory.isPinned(item.url) ? 'pin' : 'file'), label);
      button.onclick = () => {
        dialog.close();
        if (item.tab === active && active) {
          if (Editor.visible) Editor.focus();
          else scroller.focus({ preventScroll: true });
        } else if (item.tab && tabs.includes(item.tab)) activate(item.tab);
        else if (item.url) openFiles([item.url]);
      };
      list.append(button);
      if (list.childElementCount >= MAX_ROWS) break;
    }
    if (list.childElementCount) choose(0);
    else list.append(el('p', 'hint', '没有匹配的文件，可按 Ctrl+O 浏览其他目录'));
  }

  function add(urls) {
    for (const url of urls) {
      if (!isMarkdown(url)) continue;
      const key = keyOf(url);
      if (!files.has(key)) files.set(key, { url, name: nameOf(url), path: pathOf(url) });
    }
  }

  async function show() {
    const version = ++sequence;
    popup.hidden = true;
    query.value = '';
    files = new Map();
    for (const tab of tabs) {
      if (tab.url !== guide) files.set(tab.key, { tab, name: tab.name, url: tab.url, path: tabTitle(tab) });
    }
    add(ReaderHistory.documents());
    dialog.showModal();
    query.focus();
    refresh();
    const folder = sidebar.currentFolder || active?.folder ||
      (active?.url && active.url !== guide ? new URL('.', active.url).href : null);
    if (!folder) return;
    const paths = await host('list', folder);
    if (!dialog.open || version !== sequence || !paths) return;
    add(paths);
    refresh();
  }

  query.oninput = refresh;
  dialog.onclose = () => {
    if (dialog.open) return;
    list.replaceChildren();
    files = null;
  };
  dialog.onkeydown = e => {
    if (e.isComposing) return;
    const PICK = 'ctrl+o';
    if (e.key === DOWN || e.key === UP) choose(selected + (e.key === DOWN ? 1 : -1));
    else if (e.key === ENTER && e.target === query) list.querySelector('button.current')?.click();
    else if (shortcutKey(e) === PICK) { dialog.close(); host('pick'); }
    else return;
    e.preventDefault();
  };
  return { show };
})();

const Typewriter = {
  toggle() {
    const on = document.body.classList.toggle('typewriter');
    Editor.focus();
    Editor.setTypewriter(on);
    toast(on ? '已开启打字机模式' : '已关闭打字机模式');
  }
};
