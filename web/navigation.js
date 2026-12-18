'use strict';

/**
 * 拖动时只预览位置，松开鼠标后同步标签数组与按钮顺序，保留当前编辑器。
 * @param {HTMLElement} strip 可横向滚动的标签栏
 * @param {object[]} tabs 已打开的文档
 * @returns {Function} 切换或增删标签时取消拖动
 */
function setupTabReorder(strip, tabs) {
  const MOUSE = 'mouse', LEFT = 0, MIN_TABS = 2, ESCAPE = 'Escape';
  const THRESHOLD = 5, EDGE = 32, SCROLL_STEP = 12;
  let drag, frame, draggedPointer;

  function finish(commit) {
    if (!drag) return;
    cancelAnimationFrame(frame);
    if (commit && frame) preview();
    frame = null;
    const { button, slots, from, to, scroll } = drag;
    drag = null;
    if (!slots) return;
    strip.classList.remove('reordering');
    button.classList.remove('dragging');
    button.style.translate = '';
    for (const slot of slots) slot.button.style.translate = '';
    if (!commit) {
      strip.scrollLeft = scroll;
      return;
    }
    if (from === to) return;
    const [tab] = tabs.splice(from, 1);
    tabs.splice(to, 0, tab);
    strip.insertBefore(button, slots[to]?.button ?? null);
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const cancel = () => finish(false);

  function begin() {
    draggedPointer = drag.id;
    popup.hidden = true;
    drag.bounds = strip.getBoundingClientRect();
    // 先扣除被拖动的标签，余下每个标签的中点就是相邻两个落点的分界。
    let left = 0;
    drag.slots = [];
    for (const [index, { button }] of tabs.entries()) {
      const width = button.getBoundingClientRect().width;
      if (button === drag.button) {
        drag.from = drag.to = index;
        drag.origin = left;
        drag.width = width;
      } else {
        drag.slots.push({ button, center: left + width / 2 });
        left += width;
      }
    }
    drag.limit = left;
    strip.classList.add('reordering');
    drag.button.classList.add('dragging');
  }

  function preview() {
    frame = null;
    const { button, slots, from, width, x, bounds, origin } = drag;
    const edge = Math.min(EDGE, bounds.width / 4);
    if (x < bounds.left + edge) strip.scrollLeft -= SCROLL_STEP;
    else if (x > bounds.right - edge) strip.scrollLeft += SCROLL_STEP;

    const delta = x - drag.startX + strip.scrollLeft - drag.scroll;
    const left = Math.max(0, Math.min(drag.limit, origin + delta));
    button.style.translate = (left - origin) + 'px';
    // 只移动本次越过的标签，反向拖回时恢复原位。
    while (drag.to > 0 && left < slots[drag.to - 1].center) {
      const index = --drag.to;
      slots[index].button.style.translate = index < from ? width + 'px' : '';
    }
    while (drag.to < slots.length && left > slots[drag.to].center) {
      const index = drag.to++;
      slots[index].button.style.translate = index >= from ? -width + 'px' : '';
    }
  }

  function schedulePreview() {
    if (drag?.slots && !frame) frame = requestAnimationFrame(preview);
  }

  strip.addEventListener('pointerdown', e => {
    draggedPointer = null;
    const button = e.target.closest('.tab');
    if (e.pointerType !== MOUSE || e.button !== LEFT || tabs.length < MIN_TABS) return;
    if (!button || e.target.closest('.close')) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    drag = { button, id: e.pointerId, startX: e.clientX, startY: e.clientY, scroll: strip.scrollLeft };
  });
  strip.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.slots) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < THRESHOLD) return;
      begin();
    }
    drag.x = e.clientX;
    schedulePreview();
  });
  // 自动滚动和滚轮操作都会触发 scroll，到达边界后自动停止。
  strip.addEventListener('scroll', schedulePreview);
  strip.addEventListener('pointerup', e => {
    if (drag?.id === e.pointerId) finish(true);
  });
  // 松手后浏览器仍可能派发 click，包括在拖动中按 Esc 的情况。
  strip.addEventListener('click', e => {
    if (e.pointerId === draggedPointer) e.stopPropagation();
  }, true);
  window.addEventListener('keydown', e => {
    if (drag && e.key === ESCAPE) {
      e.preventDefault();
      cancel();
    }
  }, true);
  strip.addEventListener('lostpointercapture', cancel);
  strip.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
  window.addEventListener('resize', cancel);
  return cancel;
}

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
