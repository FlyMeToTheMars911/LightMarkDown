(() => {
  'use strict';

  const FILE = 'file:';
  const LOCAL_ROOT = 'file:///';
  const IMAGE_ROOT = 'https://files.local/';
  const REMOTE = new Set(['http:', 'https:']);
  const MAIL = 'mailto:';
  const HASH = '#';
  const INCLUDE = /^!\[\[([^\]\r\n]+)\]\]$|^!include\s+"([^"]+)"$/i;
  const MARKDOWN = /\.(?:md|markdown|mdown|mkd|mkdn|mdx)$/i;
  const SPACE = ' ';
  const OPEN_PAREN = '(';
  const SPACED_PATH = /^[^()<>"'\r\n]+\.\w+(?:#[^()<>"'\r\n]*)?(?=\s*(?:\)|["']))/;
  const MAX_DEPTH = 8;
  const MAX_INCLUDES = 32;
  const MAX_INCLUDED_CHARS = 4 * 1024 * 1024;
  const MAX_HIGHLIGHT_CHARS = 64 * 1024;
  const MAX_DIAGRAM_CHARS = 50000;
  const MERMAID = 'mermaid';
  const DARK = 'dark';
  const COPY = '复制';
  const INLINE_TAG = /^<\/?(?:br|kbd|sub|sup|u|mark|ins|del)\s*\/?>/i;
  const ANGLE = '<';
  const TASK = /^\[([ xX])\](?:[ \t]+|$)/;
  const LIST_ITEM = 'list_item_open';
  const TEXT = 'text';
  const md = window.markdownit({ html: false, linkify: true });
  const escape = md.utils.escapeHtml;
  const validate = md.validateLink;
  md.validateLink = href => /^file:/i.test(href) || validate(href);

  // 兼容 Windows 直接复制的含空格文件名，不改写代码块、链接标题或引用定义。
  const { parseLinkDestination } = md.helpers;
  md.helpers = { ...md.helpers, parseLinkDestination(source, start, end) {
    const parsed = parseLinkDestination(source, start, end);
    if (!parsed.ok || source[start - 1] !== OPEN_PAREN || source[parsed.pos] !== SPACE) return parsed;
    const path = SPACED_PATH.exec(source.slice(start, end))?.[0];
    if (!path || start + path.length <= parsed.pos) return parsed;
    return { ok: true, str: md.utils.unescapeAll(path), pos: start + path.length };
  } };

  function resolvePath(path, base) {
    const normalized = path.replace(/%5c|\\/gi, '/');
    const url = new URL(/^[a-z]:\//i.test(normalized) ? LOCAL_ROOT + normalized : normalized, base);
    if (url.protocol === FILE && (url.host || !/^\/[a-z]:\//i.test(url.pathname))) {
      throw new Error('只支持本地磁盘路径');
    }
    return url;
  }

  function resolveLinks(fragment, base) {
    for (const element of fragment.querySelectorAll('a[href], img[src]')) {
      const image = element instanceof HTMLImageElement;
      const attr = image ? 'src' : 'href';
      const value = element.getAttribute(attr);
      element.removeAttribute(attr);
      if (!value) continue;
      if (!image && value.startsWith(HASH)) {
        element.setAttribute(attr, value);
        continue;
      }
      try {
        const url = resolvePath(value, base);
        if (image) {
          element.loading = 'lazy';
          element.decoding = 'async';
          element.referrerPolicy = 'no-referrer';
        }
        if (url.protocol === FILE) {
          element.setAttribute(attr, image ? IMAGE_ROOT + url.href.slice(LOCAL_ROOT.length) : url.href);
        } else if (REMOTE.has(url.protocol) || (!image && url.protocol === MAIL)) {
          element.setAttribute(attr, url.href);
        }
      } catch {
        // 无效地址保留文字，避免影响同一篇文档的其他链接。
      }
    }
  }

  md.inline.ruler.before('escape', 'safe_tag', (state, silent) => {
    if (state.src[state.pos] !== ANGLE) return false;
    const tag = INLINE_TAG.exec(state.src.slice(state.pos));
    if (!tag) return false;
    if (!silent) state.push('html_inline', '', 0).content = tag[0];
    state.pos += tag[0].length;
    return true;
  });

  md.core.ruler.after('inline', 'tasks', ({ tokens, Token }) => {
    for (let index = 0; index < tokens.length; index++) {
      const item = tokens[index];
      if (item.type !== LIST_ITEM) continue;
      const children = tokens[index + 2]?.children;
      const first = children?.[0];
      if (first?.type !== TEXT) continue;
      const match = TASK.exec(first.content);
      if (!match) continue;
      item.attrJoin('class', 'task-list-item');
      first.content = first.content.slice(match[0].length);
      const checkbox = new Token('html_inline', '', 0);
      checkbox.content = `<input type="checkbox" disabled${match[1].trim() ? ' checked' : ''}> `;
      children.unshift(checkbox);
    }
  });

  md.block.ruler.before('paragraph', 'file_include', (state, line, end, silent) => {
    const start = state.bMarks[line] + state.tShift[line];
    const match = INCLUDE.exec(state.src.slice(start, state.eMarks[line]).trimEnd());
    if (!match) return false;
    if (!silent) {
      state.push('file_include', '', 0).content = (match[1] || match[2]).trim();
      state.line = line + 1;
    }
    return true;
  }, { alt: ['paragraph'] });

  md.renderer.rules.file_include = (tokens, index, options, env) => {
    env.includes.push(tokens[index].content);
    return '<section class="included-file"></section>';
  };
  md.renderer.rules.table_open = () => '<div class="table-scroll"><table>';
  md.renderer.rules.table_close = () => '</table></div>';

  function codeBlock(code, language) {
    let markup = escape(code);
    if (language && code.length <= MAX_HIGHLIGHT_CHARS && window.hljs?.getLanguage(language)) {
      try {
        markup = window.hljs.highlight(code, { language, ignoreIllegals: true }).value;
      } catch {
        // 高亮异常时仍然展示转义后的源码。
      }
    }
    const pre = `<pre><button type="button" class="copy-code">${COPY}</button><code class="hljs">${markup}</code></pre>`;
    return language === MERMAID ? `<figure class="mermaid-block">${pre}</figure>` : pre;
  }

  md.renderer.rules.code_block = (tokens, index) => codeBlock(tokens[index].content);
  md.renderer.rules.fence = (tokens, index) => {
    const token = tokens[index];
    return codeBlock(token.content, token.info.trim().split(/\s+/, 1)[0].toLowerCase());
  };

  async function copyCode(event) {
    const button = event.target.closest('button.copy-code');
    if (!button) return;
    try {
      await navigator.clipboard.writeText(button.nextElementSibling.textContent);
      button.textContent = '已复制';
    } catch {
      button.textContent = '复制失败';
    }
    setTimeout(() => { button.textContent = COPY; }, 1400);
  }

  function warn(container, message) {
    const warning = document.createElement('div');
    warning.className = 'render-warning';
    warning.textContent = message;
    container.prepend(warning);
  }

  async function fragmentFor(source, base, context, ancestors) {
    const { signal, readInclude } = context;
    signal.throwIfAborted();
    const env = { includes: [] };
    const template = document.createElement('template');
    template.innerHTML = md.render(source, env);
    const fragment = template.content;
    resolveLinks(fragment, base);
    const slots = fragment.querySelectorAll('.included-file');
    for (const [index, path] of env.includes.entries()) {
      signal.throwIfAborted();
      const slot = slots[index];
      try {
        const url = resolvePath(path, base);
        url.hash = url.search = '';
        if (url.protocol !== FILE || !MARKDOWN.test(url.pathname)) throw new Error('仅支持本地 Markdown 文件');
        const key = decodeURIComponent(url.href).toLowerCase();
        if (ancestors.includes(key)) throw new Error('检测到循环引用');
        if (ancestors.length > MAX_DEPTH || ++context.count > MAX_INCLUDES) throw new Error('引用层数或数量超限');
        if (context.total >= MAX_INCLUDED_CHARS) throw new Error('引用内容过大');
        const content = await readInclude(url.href);
        context.total += content.length;
        if (context.total > MAX_INCLUDED_CHARS) throw new Error('引用内容过大');
        slot.append(await fragmentFor(content, url.href, context, [...ancestors, key]));
      } catch (error) {
        signal.throwIfAborted();
        warn(slot, `无法嵌入 ${path}（${error.message}）`);
      }
    }
    return fragment;
  }

  function setHeadingIds(fragment) {
    const ids = new Map();
    for (const heading of fragment.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      const base = heading.textContent.trim().toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s+/g, '-') || 'section';
      let suffix = ids.get(base) || 0;
      let id = base;
      while (ids.has(id)) id = `${base}-${++suffix}`;
      heading.dataset.anchor = id;
      ids.set(base, suffix);
      ids.set(id, 0);
    }
  }

  let library;
  let diagramId = 0;
  let queue = Promise.resolve();

  function loadMermaid() {
    if (!library) {
      library = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './vendor/mermaid.min.js';
        script.onload = () => resolve(window.mermaid);
        script.onerror = () => {
          library = null;
          script.remove();
          reject(new Error('无法加载本地 Mermaid 组件'));
        };
        document.head.append(script);
      });
    }
    return library;
  }

  async function draw(figure, { signal, theme, onLayout }) {
    if (signal.aborted || !figure.isConnected) return;
    const scratch = document.createElement('div');
    try {
      const source = figure.querySelector('code').textContent;
      if (source.length > MAX_DIAGRAM_CHARS) throw new Error('图表过大');
      const mermaid = await loadMermaid();
      signal.throwIfAborted();
      mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
        theme: theme === DARK ? DARK : 'default',
        flowchart: { htmlLabels: false, useMaxWidth: false },
        secure: ['securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'dompurifyConfig', 'themeCSS']
      });
      scratch.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden';
      document.body.append(scratch);
      const { svg } = await mermaid.render(`md-graph-${++diagramId}`, source, scratch);
      signal.throwIfAborted();
      // 由图片解码器展示静态 SVG，图内样式和事件不会进入阅读器 DOM。
      const image = new Image();
      image.alt = 'Mermaid 图表';
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await image.decode();
      if (!signal.aborted) figure.replaceChildren(image);
    } catch (error) {
      if (!signal.aborted) warn(figure, `Mermaid 渲染失败（${error.message}）`);
    } finally {
      scratch.remove();
    }
    if (!signal.aborted) onLayout?.();
  }

  let finishDiagrams = () => Promise.resolve();

  function observeDiagrams(article, options) {
    const figures = article.querySelectorAll('.mermaid-block');
    if (!figures.length) return;
    const pending = new Set(figures);
    const enqueue = figure => {
      if (!pending.delete(figure)) return;
      observer.unobserve(figure);
      queue = queue.then(() => draw(figure, options)).catch(console.error);
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) enqueue(entry.target);
      }
    }, { rootMargin: '500px 0px' });
    if (!options.live) finishDiagrams = () => {
      pending.forEach(enqueue);
      return queue;
    };
    options.signal.addEventListener('abort', () => {
      observer.disconnect();
      if (!options.live) finishDiagrams = () => Promise.resolve();
    }, { once: true });
    figures.forEach(figure => observer.observe(figure));
  }

  /**
   * 渲染当前文档，只在图表靠近可视区时加载 Mermaid。
   * @param {HTMLElement} article 阅读区
   * @param {string} source Markdown 源文
   * @param {string} fileUrl 当前文档的绝对文件 URL
   * @param {object} options 包含 readInclude、signal、onLayout 和 theme
   * @returns {Promise<void>} 正文和嵌入文档就绪后完成
   */
  async function render(article, source, fileUrl, options) {
    const { signal } = options;
    const context = { signal, readInclude: options.readInclude, count: 0, total: 0 };
    const fragment = await fragmentFor(source, fileUrl, context, [decodeURIComponent(fileUrl).toLowerCase()]);
    signal.throwIfAborted();
    setHeadingIds(fragment);
    article.replaceChildren(fragment);
    article.addEventListener('click', copyCode, { signal });
    observeDiagrams(article, options);
  }

  function sourceHeadings(text) {
    const HEADING = 'heading_open';
    const tokens = [], headings = [];
    md.block.parse(text, md, {}, tokens);
    let line = 0, offset = 0;
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (token.type !== HEADING || !token.map) continue;
      while (line < token.map[0]) {
        offset = text.indexOf('\n', offset) + 1;
        line++;
      }
      headings.push({ title: tokens[index + 1].content, level: Number(token.tag[1]), offset });
    }
    return headings;
  }

  window.ReaderRender = { render, sourceHeadings, preparePrint: () => finishDiagrams() };
})();
