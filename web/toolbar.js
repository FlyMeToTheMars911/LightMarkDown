'use strict';

/**
 * 在首次展开时建立格式面板。常用按钮和面板使用同一组排版命令。
 * @param {Function} run 执行当前编辑器的插入或排版命令
 * @returns {Function} 关闭面板，供切换文档时调用
 */
function setupFormatTools(run) {
  const bar = document.querySelector('.editTools');
  const trigger = $('allFormats'), panel = $('formatPanel');
  const ESCAPE = 'Escape', TAB = 'Tab', KEYBOARD = 0, MARGIN = 6;
  const groups = [
    ['段落与列表', [
      ['0', '正文', 'Ctrl+0'],
      ...Array.from('一二三四五六', (n, i) => [String(i + 1), n + '级标题', '#'.repeat(i + 1) + ' 标题']),
      ['quote', '引用', '> 引用'], ['list', '无序列表', '- 内容'], ['ordered', '有序列表', '1. 内容'],
      ['task', '任务清单', '- [ ] 待办'], ['rule', '分隔线', '---']
    ]],
    ['文字样式', [
      ['bold', '加粗', '**文字**'], ['italic', '斜体', '*文字*'], ['underline', '下划线', '<u>文字</u>'],
      ['strike', '删除线', '~~文字~~'], ['mark', '高亮', '<mark>文</mark>'],
      ['code', '行内代码', '\x60code\x60'], ['kbd', '按键', '<kbd>K</kbd>'],
      ['sup', '上标', '<sup>2</sup>'], ['sub', '下标', '<sub>2</sub>'],
      ['ins', '新增文字', '<ins>文</ins>'], ['del', '删除文字', '<del>文</del>'],
      ['clear', '清除格式', 'Ctrl+\\']
    ]],
    ['链接与插入', [
      ['link', '链接', '[文字](网址)'], ['anchor', '页内跳转', '[文字](#标题)'],
      ['fileLink', '文件链接', '[文档](文件.md)'], ['include', '嵌入文件', '![[文件.md]]'],
      ['image', '图片', '![图](图片.png)'], ['table', '表格', 'Ctrl+T'],
      ['codeBlock', '代码块', '\x60\x60\x60代码'], ['mermaid', '流程图', 'Mermaid'],
      ['break', '强制换行', '行尾两个空格'], ['math', '公式源码', '$$ 公式 $$']
    ]]
  ];

  function build() {
    for (const [name, entries] of groups) {
      const section = el('section');
      section.append(el('h3', '', name));
      for (const [kind, label, sample] of entries) {
        const button = el('button');
        button.dataset.format = kind;
        button.setAttribute('aria-label', label);
        button.title = bar.querySelector('[data-format="' + kind + '"]')?.title || label + '  ' + sample;
        button.append(el('span', '', label), el('code', '', sample));
        section.append(button);
      }
      panel.append(section);
    }
  }

  function close() {
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  }

  function toggle(event) {
    if (!panel.hidden) return close();
    if (!panel.childElementCount) build();
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    const right = trigger.getBoundingClientRect().right - bar.getBoundingClientRect().left;
    panel.style.left = Math.max(MARGIN, right - panel.offsetWidth) + 'px';
    panel.scrollTop = 0;
    if (event.detail === KEYBOARD) panel.querySelector('button').focus();
  }

  function choose(event) {
    const button = event.target.closest('button');
    if (!button) return;
    if (button === trigger) return toggle(event);
    close();
    const kind = button.dataset.format;
    if (kind) run(/^[0-6]$/.test(kind) ? Number(kind) : kind);
  }

  for (const container of [bar, panel]) {
    // 保持正文或单元格的选区，直到用户选定具体命令。
    container.addEventListener('mousedown', event => {
      if (event.target.closest('[data-format],#allFormats')) event.preventDefault();
    });
    container.addEventListener('click', choose);
  }
  const outside = event => {
    if (!panel.hidden && !panel.contains(event.target) && !trigger.contains(event.target)) close();
  };
  document.addEventListener('pointerdown', outside);
  document.addEventListener('focusin', outside);
  document.addEventListener('keydown', event => {
    if (panel.hidden) return;
    if (event.key === ESCAPE) {
      event.preventDefault();
      if (panel.contains(document.activeElement)) trigger.focus();
      close();
    } else if (!panel.contains(event.target) && event.key !== TAB) close();
  }, true);
  window.addEventListener('resize', close);
  return close;
}
