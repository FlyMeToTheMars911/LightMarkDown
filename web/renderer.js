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
  const CLOSE_PAREN = ')';
  const SPACED_PATH = /^(?:[^()<>"'\r\n]|\([^()<>"'\r\n]*\))+\.\w+(?:(?::|%3a)\d+){0,2}(?:-\d+)?(?:[?#][^()<>"'\r\n]*)?(?=\s*(?:\)|["']))/i;
  const CODE_LOCATION = /(\.[\w+-]+)(?:(?::|%3a)\d+){1,2}(?:-\d+)?$/i;
  const DRIVE = /^\/?([a-z])(?::|%3a)\//i;
  const WINDOWS_PATH = /^(?:\/?[a-z]:\\|\\\\|\.{1,2}\\)/i;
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

  // 中文标点和相邻文字之间常不留空格，允许双星号在这里开闭。配对仍由 Markdown 解析器完成。
  const STAR = '*', STRONG = '**', STAR_CODE = STAR.charCodeAt(0);
  const cjkPunctuation = /[、。！？：；，（）【】《》〈〉「」『』“”‘’…—]/;
  const cjkBoundary = (sign, letter) =>
    cjkPunctuation.test(sign) && /[\p{L}\p{N}]/u.test(letter) ||
    /\p{P}/u.test(sign) && /\p{Script=Han}/u.test(letter);
  const cjkStrong = (left, right) => left !== STAR && right !== STAR &&
    (cjkBoundary(left, right) || cjkBoundary(right, left));
  md.inline.ruler.before('emphasis', 'cjk_strong', (state, silent) => {
    const start = state.pos;
    if (silent || !state.src.startsWith(STRONG, start) || start + STRONG.length >= state.posMax ||
        !cjkStrong(state.src[start - 1] || '', state.src[start + STRONG.length])) return false;
    for (const marker of STRONG) {
      state.push(TEXT, '', 0).content = marker;
      state.delimiters.push({ marker: STAR_CODE, length: STRONG.length, token: state.tokens.length - 1,
        end: -1, open: true, close: true });
    }
    state.pos += STRONG.length;
    return true;
  });

  // 兼容 Windows 直接复制的含空格文件名，不改写代码块、链接标题或引用定义。
  const { parseLinkDestination } = md.helpers;
  md.helpers = { ...md.helpers, parseLinkDestination(source, start, end) {
    const parsed = parseLinkDestination(source, start, end);
    if (!parsed.ok || source[start - 1] !== OPEN_PAREN) return parsed;
    if (source[parsed.pos] === SPACE) {
      const path = SPACED_PATH.exec(source.slice(start, end))?.[0];
      if (path && start + path.length > parsed.pos) {
        parsed.str = md.utils.unescapeAll(path);
        parsed.pos = start + path.length;
      }
    }
    const raw = source.slice(start, parsed.pos);
    if (WINDOWS_PATH.test(raw)) parsed.str = raw.replaceAll('\\', '/');
    return parsed;
  } };

  /**
   * 使用阅读器的链接和标题解析规则补全编辑器遇到空格时截断的链接。
   * @param {string} suffix 从左括号开始的同一行文本
   * @returns {number} 包含右括号的总长度，未匹配时返回零
   */
  function linkEnd(suffix) {
    if (!suffix.startsWith(OPEN_PAREN)) return 0;
    const target = md.helpers.parseLinkDestination(suffix, OPEN_PAREN.length, suffix.length);
    if (!target.ok || !md.validateLink(md.normalizeLink(target.str))) return 0;
    let end = target.pos;
    while (/\s/.test(suffix[end])) end++;
    if (end > target.pos && suffix[end] !== CLOSE_PAREN) {
      const title = md.helpers.parseLinkTitle(suffix, end, suffix.length);
      if (!title.ok) return 0;
      end = title.pos;
      while (/\s/.test(suffix[end])) end++;
    }
    return suffix[end] === CLOSE_PAREN ? end + CLOSE_PAREN.length : 0;
  }

  function resolvePath(path, base) {
    if (/^(?:https?:|mailto:)/i.test(path)) return new URL(path);
    // Windows 常见的“附件 #1.java”中井号属于文件名，扩展名后的 #L12 等仍保留为锚点。
    path = path.replace(/( |%20)#(?=[^?#/\\]*\.\w+(?::\d+){0,2}(?:[?#]|$))/i, '$1%23');
    const suffix = path.search(/[?#]/);
    const end = suffix < 0 ? path.length : suffix;
    // 编辑器的 :行:列 定位信息不属于文件名。先移除，以免 Foo.java:23 被当作协议。
    const local = path.slice(0, end).replace(/%5c|\\/gi, '/').replace(CODE_LOCATION, '$1')
      .replace(DRIVE, LOCAL_ROOT + '$1:/').replace(/%(?![\da-f]{2})/gi, '%25');
    if (local.startsWith('//')) throw new Error('不支持网络共享路径');
    const url = new URL(local + path.slice(end), base);
    if (url.protocol === FILE) {
      const decoded = decodeURIComponent(url.pathname);
      if (url.host || !/^\/[a-z]:\/[^:<>?"|*\x00-\x1f]*$/i.test(decoded)) {
        throw new Error('仅支持本地磁盘路径，请检查盘符和文件名');
      }
    }
    return url;
  }

  /**
   * 阅读区及实时编辑区使用同一套链接规则。
   * @param {string} value Markdown 链接目标
   * @param {string} base 所在文档或目录的 URL
   * @returns {string|null} 可打开的本地路径、网页、邮件或页内锚点
   */
  function resolveHref(value, base) {
    const path = value?.trim();
    if (!path) return null;
    if (path.startsWith(HASH)) return path;
    try {
      const url = resolvePath(path, base);
      if (url.protocol === FILE || REMOTE.has(url.protocol) || url.protocol === MAIL) return url.href;
    } catch {
      // 未保存文档可能没有基准目录，保留链接文字。
    }
    return null;
  }

  function resolveLinks(fragment, base) {
    for (const element of fragment.querySelectorAll('a[href], img[src]')) {
      const image = element instanceof HTMLImageElement;
      const attr = image ? 'src' : 'href';
      const href = resolveHref(element.getAttribute(attr), base);
      element.removeAttribute(attr);
      if (!href) {
        element.title = '无法打开此链接，请检查路径和文档保存位置';
      } else if (!image) {
        element.setAttribute(attr, href);
      } else if (href.startsWith(LOCAL_ROOT) || /^https?:/i.test(href)) {
        element.loading = 'lazy';
        element.decoding = 'async';
        element.referrerPolicy = 'no-referrer';
        element.setAttribute(attr, href.startsWith(LOCAL_ROOT) ? IMAGE_ROOT + href.slice(LOCAL_ROOT.length) : href);
      }
    }
  }

  /**
   * 表格和编辑器中的链接复用阅读区的行内解析与目标校验。
   * @param {HTMLElement} cell 接收渲染内容的容器
   * @param {string} text Markdown 行内文本
   * @param {string} base 文档所在地址
   * @returns {void} 更新容器内容
   */
  function renderCell(cell, text, base) {
    cell.innerHTML = md.renderInline(text, { includes: [] });
    resolveLinks(cell, base);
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

  window.ReaderRender = { render, renderCell, resolveHref, linkEnd, cjkStrong, sourceHeadings, preparePrint: () => finishDiagrams() };
})();
