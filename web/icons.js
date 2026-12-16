(() => {
  const strokes = {
    panel: 'M5 4H19Q21 4 21 6V18Q21 20 19 20H5Q3 20 3 18V6Q3 4 5 4ZM9 4V20',
    plus: 'M5 12H19M12 5V19',
    table: 'M4 3.5H20Q21 3.5 21 5V19Q21 20.5 20 20.5H4Q3 20.5 3 19V5Q3 3.5 4 3.5ZM3 9H21M3 15H21M9 9V20M15 9V20',
    revert: 'M9 5L4 10L9 15M4 10H14A6 6 0 0 1 14 22',
    filePlus: 'M5 4Q5 2.5 6.5 2.5H13L19 8.5V20Q19 21.5 17.5 21.5H6.5Q5 21.5 5 20ZM13 3V9H19M9 14H15M12 11V17',
    close: 'M6 6L18 18M6 18L18 6',
    right: 'M9 6L15 12L9 18',
    down: 'M6 9L12 15L18 9',
    up: 'M12 20V4M5 11L12 4L19 11',
    downArrow: 'M12 4V20M5 13L12 20L19 13',
    folder: 'M3 18V6Q3 4 5 4H10L13 7H19Q21 7 21 9V10M3 19L5.8 10H22L19 20H4Q3 20 3 19Z',
    folderPlus: 'M19 12V8H11L9 5H4Q2 5 2 7V17Q2 19 4 19H12M15 17H23M19 13V21',
    search: 'M17 10.5a6.8 6.8 0 1 1-13.6 0a6.8 6.8 0 1 1 13.6 0M15 15.5L21 21',
    wrap: 'M3 5H21M3 11H17A3.5 3.5 0 0 1 17 18H12M15 15L12 18L15 21M3 18H7',
    moon: 'M21 13A9 9 0 1 1 11 3A7.5 7.5 0 0 0 21 13Z',
    sun: 'M17 12a5 5 0 1 1-10 0a5 5 0 1 1 10 0M12 2V4M12 20V22M2 12H4M20 12H22M5 5L6.5 6.5M17.5 17.5L19 19M5 19L6.5 17.5M17.5 6.5L19 5',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    list: 'M3 5H5M9 5H21M3 12H5M9 12H21M3 19H5M9 19H21',
    files: 'M15 16V20Q15 21 14 21H4Q3 21 3 20V7Q3 6 4 6H7M9 3H16L21 8V16H9ZM16 3V8H21',
    file: 'M5 4Q5 2.5 6.5 2.5H13L19 8.5V20Q19 21.5 17.5 21.5H6.5Q5 21.5 5 20ZM13 3V9H19M9 13H15M9 17H14',
    reload: 'M20 5V10H15M20 10A8 8 0 1 0 19 16',
    book: 'M12 6Q8 3 2 5V19Q8 17 12 20Q16 17 22 19V5Q16 3 12 6V20',
    focus: 'M3 9V4H8M16 4H21V9M21 15V20H16M8 20H3V15',
    minimize: 'M8 4V9H3M16 4V9H21M21 15H16V20M3 15H8V20',
    print: 'M6 8V3H18V8M6 17H3V8H21V17H18M6 13H18V21H6ZM17 10.5H18',
    clock: 'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M12 7V12L15 14',
    pin: 'M15 3L21 9M16 4L10 8L7 7L4 10L14 20L17 17L16 14L20 8M9 15L3 21',
    pinOff: 'M15 3L21 9M16 4L12 7M20 8L16 14M7 7L4 10L14 20L17 17M9 15L3 21M3 3L21 21',
    edit: 'M4 20L5.3 15L16.5 3.8Q18 2.3 19.5 3.8L20.2 4.5Q21.7 6 20.2 7.5L9 18.7ZM14 6.3L17.7 10',
    save: 'M4 4H16L20 8V20H4ZM8 4V10H15V4M8 20V14H16V20',
    eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1 -6 0a3 3 0 1 1 6 0',
    link: 'M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7L11 6M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l2-2',
    quote: 'M5 17L9 8H4V13H7M15 17L19 8H14V13H17',
    check: 'M4 12L10 18L20 6',
    minus: 'M5 12H19',
    code: 'M7 7L2 12L7 17M17 7L22 12L17 17M14 4L10 20',
    copy: 'M8 8H20V21H8ZM5 16H3V3H14V5'
  };
  window.icon = name => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('icon', 'i-' + name);
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', strokes[name]);
    svg.append(path);
    return svg;
  };
  for (const button of document.querySelectorAll('[data-icon]')) {
    button.prepend(icon(button.dataset.icon));
    if (!button.textContent.trim()) button.setAttribute('aria-label', button.title);
  }
})();
