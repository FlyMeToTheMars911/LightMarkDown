'use strict';

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
const nameOf = url => decodeURIComponent(url.replace(/\/$/, '').split('/').pop());
const pathOf = url => decodeURIComponent(new URL(url).pathname.slice(1)).replaceAll('/', '\\');
const keyOf = url => pathOf(url).toLowerCase();
const tabTitle = tab => tab.url ? pathOf(tab.url) : tab.name;
const localUrl = url => url.replace(/^file:\/\/\//i, 'https://files.local/');
const isDirectory = url => url.endsWith('/');
const isMarkdown = url => /\.(?:md|markdown|mdown|mkd|mkdn|mdx|txt)$/i.test(url);
const physicalKeys = {
  Equal: '=', Minus: '-', NumpadAdd: '=', NumpadSubtract: '-', Backquote: '`',
  BracketLeft: '[', BracketRight: ']', Slash: '/', Backslash: '\\', Comma: ','
};
const shiftedKeys = {
  '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', ')': '0',
  '+': '=', '_': '-', '{': '[', '}': ']', '~': '`'
};

// Shift 会把数字或方括号变成标点，优先按 Windows 键盘上的实际键位匹配。
function shortcutKey(e) {
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
  const key = physicalKeys[e.code] || digit?.[1] || shiftedKeys[e.key] || e.key.toLowerCase();
  return (e.ctrlKey ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + (e.shiftKey ? 'shift+' : '') + key;
}
let toastTimer;
function toast(message) {
  const duration = 3200;
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, duration);
}

const host = (() => {
  const bridge = window.chrome.webview;
  const pending = new Map();
  let ticket = 0;
  bridge.addEventListener('message', ({ data }) => {
    if (data.opened) return window.dispatchEvent(new CustomEvent('openpaths', { detail: data.opened }));
    if (data.closing) return window.dispatchEvent(new Event('requestclose'));
    const receive = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) toast(data.error);
    receive?.(data.result);
  });
  return (method, value = null, files, extra) => new Promise(resolve => {
    const message = { id: ++ticket, method, value, ...extra };
    pending.set(message.id, resolve);
    if (files) bridge.postMessageWithAdditionalObjects(message, files);
    else bridge.postMessage(message);
  });
})();

async function readDocument(url, signal, editing = false) {
  const response = await fetch(localUrl(url), { signal, cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error('文件不存在或无权读取');
  const data = new Uint8Array(await response.arrayBuffer());
  const LE = 0xfffe, BE = 0xfeff;
  const bom = data[0] << 8 | data[1];
  let encoding = bom === LE ? 'UTF-16LE' : bom === BE ? 'UTF-16BE' : 'UTF-8';
  let source, hash;
  try {
    source = new TextDecoder(encoding, { fatal: true }).decode(data);
  } catch {
    encoding = 'GB18030';
    try { source = new TextDecoder(encoding, { fatal: true }).decode(data); }
    catch {
      if (editing) throw new Error('文件编码无法完整识别，已停止编辑以保护原文件。');
      source = new TextDecoder(encoding).decode(data);
    }
  }
  if (editing) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  }
  return { source, encoding, hash };
}
