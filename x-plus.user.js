// ==UserScript==
// @name         X Plus
// @namespace    local.x.selective-media
// @version      3.0.0
// @description  Fixes and tweaks for X: compact media for chosen accounts, and country flag emoji on Windows.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      cdn.jsdelivr.net
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/tokendeprived/userscripts/main/x-plus.user.js
// @downloadURL  https://raw.githubusercontent.com/tokendeprived/userscripts/main/x-plus.user.js
// ==/UserScript==
(() => {
  'use strict';

  const KEY = 'x-compact-media-v2';
  const POST = 'article[data-testid="tweet"], [data-testid="tweet"], article';
  const QUOTE = '[data-testid="quoteTweet"], [data-testid="quoteTweetContainer"]';
  // X's newer web frontend drops data-testid, so each selector has a structural fallback.
  const TEXT = '[data-testid="tweetText"], div[lang][dir="auto"]';
  const AUTHOR = '[data-testid="User-Name"]';
  const CARD = '[data-testid="card.wrapper"]';
  const CARD_MEDIA = '[data-testid^="card.layout"][data-testid$=".media"]';
  const VIDEO = '[data-testid="videoPlayer"], [data-testid="videoComponent"], video';
  const legacy = GM_getValue('x-selective-media-v1', { accounts: {} });
  const settings = GM_getValue(KEY, {
    accounts: Object.fromEntries(
      Object.entries(legacy?.accounts ?? {})
        .filter(([, value]) => value?.photo || value?.preview)
        .map(([handle, value]) => [
          handle.toLowerCase(), { photo: !!value.photo, preview: !!value.preview, size: 96 },
        ])
    ),
  }) ?? {};
  settings.accounts = Object.assign(Object.create(null), settings.accounts);
  const state = new WeakMap();
  const FLAG_FONT_URL = 'https://cdn.jsdelivr.net/npm/country-flag-emoji-polyfill@0.1.10/dist/TwemojiCountryFlags.woff2';
  const FLAG_FONT_KEY = 'x-plus-flag-font';
  let menu, menuAnchor, pending = false;

  GM_addStyle(`
    .xcm-hidden { display: none !important; }
    .xcm-layout {
      display: flex !important; flex-flow: row wrap !important;
      column-gap: 12px !important; align-items: flex-start !important;
    }
    .xcm-layout > * { flex: 0 1 100%; min-width: 0; }
    .xcm-layout > .xcm-text { flex: 1 1 260px; overflow-wrap: anywhere; }
    .xcm-thumbs { display: flex; flex-wrap: wrap; gap: 5px; margin-block: 6px; }
    .xcm-layout > .xcm-thumbs { flex: 0 0 auto; flex-direction: column; }
    .xcm-thumb {
      display: block; box-sizing: border-box; width: min(var(--xcm-size), 35vw);
      padding: 0; border: 1px solid #53647180; border-radius: 8px; overflow: hidden;
      background: transparent; line-height: 0; cursor: pointer;
    }
    .xcm-thumb img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; }
    .xcm-thumb:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }

    :where(.xcm-trigger) {
      display: inline-flex; align-items: center; justify-content: center; gap: 14px;
      border: 0; background: transparent; color: inherit; border-radius: 999px;
      font: inherit; line-height: 1; cursor: pointer; -webkit-appearance: none;
    }
    :where(.xcm-trigger:not(.xcm-mirror)):hover, :where(.xcm-trigger:not(.xcm-mirror))[aria-expanded="true"] {
      background: color-mix(in srgb, currentColor 9%, transparent);
    }
    .xcm-trigger:focus-visible { outline: 2px dashed currentColor; outline-offset: 2px; }
    .xcm-icon {
      position: relative; display: inline-block; flex: none; width: 1em; height: .8em;
      box-sizing: border-box; border: .105em solid currentColor; border-radius: .08em;
    }
    .xcm-icon::before {
      content: ""; position: absolute; inset: .13em auto .13em 42%;
      border-left: .105em solid currentColor;
    }
    .xcm-icon::after {
      content: ""; position: absolute; width: .14em; height: .14em;
      top: .13em; right: .12em; background: currentColor;
    }
    #xcm-launch.xcm-mirror { text-decoration: none; }
    #xcm-launch.xcm-mirror .xcm-trigger-label { display: none; }
    #xcm-launch.xcm-float {
      position: fixed; left: 12px; bottom: 12px; z-index: 2147483646;
      background: color-mix(in srgb, currentColor 12%, #000); color: #e7e9ea;
    }
    #xcm-launch:not(.xcm-mirror) {
      min-height: 46px; align-self: flex-start; padding: 10px 12px;
      font: 400 19px / 1.25 system-ui, sans-serif; white-space: nowrap;
    }
    #xcm-launch:not(.xcm-mirror) .xcm-icon { font-size: 23px; }
    #xcm-launch.xcm-icon-only .xcm-trigger-label, #xcm-launch.xcm-float .xcm-trigger-label { display: none; }
    @media (max-width: 1264px) {
      #xcm-launch .xcm-trigger-label { display: none; }
      #xcm-launch:not(.xcm-mirror) { min-width: 46px; }
    }
    .xcm-post-trigger {
      width: 32px; height: 32px; padding: 0; flex: none; align-self: center;
      /* Like X's own header buttons, take no layout height so the name row keeps its size. */
      margin-block: -16px;
      font-size: 15px; color: #71767b;
    }
    .xcm-post-trigger.xcm-push { margin-left: auto; }
    .xcm-post-trigger.xcm-active .xcm-icon::after { background: #5eab84; }

    .xcm-menu {
      --paper: #fbf8f0; --paper-2: #efe9da; --ink: #141414; --soft: #5b584f;
      --sky: #9fd3f5; --butter: #f6d98c; --mint: #b5e3c3;
      position: fixed; z-index: 2147483647; width: min(320px, calc(100vw - 24px));
      max-height: calc(100vh - 24px); overflow-y: auto; box-sizing: border-box;
      background: var(--paper); color: var(--ink); border: 2px solid var(--ink);
      box-shadow: 5px 5px 0 #141414;
      font: 13px / 1.45 "Space Mono", ui-monospace, "Cascadia Mono", Menlo, monospace;
    }
    .xcm-menu *, .xcm-menu *::before, .xcm-menu *::after { box-sizing: border-box; }
    .xcm-menu:focus { outline: none; }
    .xcm-menu :focus-visible { outline: 2px dashed var(--ink); outline-offset: 2px; }
    .xcm-titlebar {
      display: flex; align-items: center; gap: 10px; justify-content: space-between;
      padding: 7px 10px; background: var(--sky); border-bottom: 2px solid var(--ink);
    }
    .xcm-titlebar strong { font-weight: 700; overflow-wrap: anywhere; }
    .xcm-panel { display: grid; gap: 12px; padding: 12px; }
    .xcm-panel p { margin: 0; color: var(--soft); }
    .xcm-panel label { display: flex; align-items: center; gap: 8px; }
    .xcm-panel input { accent-color: #166d66; }
    .xcm-panel input[type="checkbox"] { width: 16px; height: 16px; margin: 0; }
    .xcm-panel input[type="range"] { width: 100%; margin: 0; }
    .xcm-size output { margin-left: auto; white-space: nowrap; }
    .xcm-account-form, .xcm-actions, .xcm-account-row { display: flex; align-items: center; gap: 8px; }
    .xcm-account-form input {
      min-width: 0; flex: 1; height: 32px; border: 1px solid var(--ink);
      padding: 4px 6px; color: var(--ink); background: white; font: inherit;
    }
    .xcm-accounts { display: grid; gap: 7px; }
    .xcm-account-row { justify-content: space-between; }
    .xcm-account-row > .xcm-handle { flex: 1; justify-content: flex-start; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .xcm-account-row label { gap: 4px; font-size: 12px; white-space: nowrap; }
    .xcm-account-row input[type="checkbox"] { width: 14px; height: 14px; }
    .xcm-count { font-weight: 700; color: var(--ink) !important; }
    .xcm-paused { padding: 6px 8px; background: var(--butter); border: 1px solid var(--ink); }
    .xcm-actions { flex-wrap: wrap; }
    .xcm-panel-button {
      display: inline-flex; align-items: center; justify-content: center;
      min-height: 28px; margin: 0 2px 2px 0; padding: 4px 7px;
      border: 1px solid var(--ink); background: var(--paper-2); color: var(--ink);
      box-shadow: 2px 2px 0 var(--ink); font: inherit; cursor: pointer;
    }
    .xcm-primary { background: var(--mint); }
    .xcm-panel-button:hover { background: var(--butter); }
    .xcm-panel-button:active { box-shadow: none; transform: translate(2px, 2px); }
    .xcm-dismiss { min-height: 24px; min-width: 24px; padding: 0; background: var(--paper); }
  `);

  function make(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, onClick, className = 'xcm-panel-button') {
    const node = make('button', text, className);
    node.type = 'button';
    node.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      onClick(node);
    });
    return node;
  }

  function trigger(label, onClick, className) {
    const control = button('', onClick, 'xcm-trigger ' + className);
    const icon = make('span', '', 'xcm-icon');
    icon.setAttribute('aria-hidden', 'true');
    control.append(icon);
    control.title = label;
    control.setAttribute('aria-label', label);
    control.setAttribute('aria-haspopup', 'dialog');
    control.setAttribute('aria-controls', 'xcm-menu');
    control.setAttribute('aria-expanded', 'false');
    return control;
  }

  function path(anchor) {
    try {
      return new URL(anchor.getAttribute('href'), document.baseURI).pathname;
    } catch {
      return '';
    }
  }

  function belongsTo(node, post) {
    const nearestPost = node.closest(POST);
    return (!nearestPost || nearestPost === post) && !node.closest(QUOTE);
  }

  function identity(post) {
    const header = [...post.querySelectorAll(AUTHOR)].find(node => belongsTo(node, post));
    const links = [...(header ?? post).querySelectorAll('a[href]'), ...post.querySelectorAll('a[href]')];
    for (const anchor of links) {
      if (!belongsTo(anchor, post)) continue;
      const match = path(anchor).match(/^\/([a-z0-9_]{1,15})\/status\/(\d+)\/?$/i);
      if (match) return { handle: match[1].toLowerCase(), id: match[2] };
    }
    return null;
  }

  function posts() {
    const visiblePosts = new Set([...document.querySelectorAll(POST)].filter(post => !post.parentElement?.closest(POST)));
    for (const cell of document.querySelectorAll('[data-testid="cellInnerDiv"]')) {
      if (!cell.closest(POST) && !cell.querySelector(POST)) visiblePosts.add(cell);
    }
    return visiblePosts;
  }

  function stored(handle) {
    return { photo: false, preview: false, size: 96, ...settings.accounts[handle] };
  }

  function config(handle) {
    const value = stored(handle);
    return settings.paused ? { ...value, photo: false, preview: false } : value;
  }

  function save(handle, value) {
    if (value.photo || value.preview) settings.accounts[handle] = value;
    else delete settings.accounts[handle];
    GM_setValue(KEY, settings);
    schedule();
  }

  function close(restoreFocus = false) {
    if (!menu) return;
    menu.remove();
    menuAnchor.setAttribute('aria-expanded', 'false');
    if (restoreFocus && menuAnchor.isConnected) menuAnchor.focus();
    menu = menuAnchor = null;
  }

  function popup(anchor, title) {
    close();
    menuAnchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    menu = make('div', '', 'xcm-menu');
    menu.id = 'xcm-menu';
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-labelledby', 'xcm-title');
    menu.tabIndex = -1;
    menu.addEventListener('click', event => event.stopPropagation());
    const bar = make('div', '', 'xcm-titlebar');
    const heading = make('strong', title);
    heading.id = 'xcm-title';
    const dismiss = button('×', () => close(true), 'xcm-panel-button xcm-dismiss');
    dismiss.setAttribute('aria-label', 'Close media layouts');
    bar.append(heading, dismiss);
    const panel = make('div', '', 'xcm-panel');
    menu.append(bar, panel);
    document.body.append(menu);
    return panel;
  }

  function position() {
    if (!menu) return;
    if (!menuAnchor.isConnected) {
      close();
      return;
    }
    const rect = menuAnchor.getBoundingClientRect();
    const gutter = 10, gap = 8;
    const side = rect.right + gap + menu.offsetWidth + gutter <= innerWidth;
    const left = side ? rect.right + gap : rect.left;
    const top = side || rect.bottom + gap + menu.offsetHeight > innerHeight - gutter
      ? (side ? rect.top : rect.top - gap - menu.offsetHeight)
      : rect.bottom + gap;
    menu.style.left = Math.max(gutter, Math.min(left, innerWidth - menu.offsetWidth - gutter)) + 'px';
    menu.style.top = Math.max(gutter, Math.min(top, innerHeight - menu.offsetHeight - gutter)) + 'px';
  }

  function show() {
    position();
    menu?.focus({ preventScroll: true });
  }

  function edit(handle, anchor, fromManager = false) {
    const panel = popup(anchor, '@' + handle);
    const current = stored(handle);
    if (settings.paused) panel.append(make('p', 'All layouts are paused. Resume them from Accounts.', 'xcm-paused'));
    for (const [key, label] of [['photo', 'Compact photos'], ['preview', 'Compact link previews']]) {
      const row = make('label');
      const input = make('input');
      input.type = 'checkbox';
      input.checked = current[key];
      input.onchange = () => {
        current[key] = input.checked;
        save(handle, current);
      };
      row.append(input, document.createTextNode(label));
      panel.append(row);
    }
    const sliderLabel = make('label', 'Thumbnail size', 'xcm-size');
    sliderLabel.htmlFor = 'xcm-size-input';
    const value = make('output', current.size + ' px');
    value.htmlFor = 'xcm-size-input';
    sliderLabel.append(value);
    const size = make('input');
    size.id = 'xcm-size-input';
    size.type = 'range';
    size.min = 64;
    size.max = 140;
    size.step = 4;
    size.value = current.size;
    size.oninput = () => {
      current.size = Number(size.value);
      value.textContent = current.size + ' px';
      save(handle, current);
    };
    const actions = make('div', '', 'xcm-actions');
    actions.append(
      button('Both', () => {
        save(handle, { ...current, photo: true, preview: true });
        edit(handle, anchor, fromManager);
      }, 'xcm-panel-button xcm-primary'),
      button('Normal layout', () => {
        save(handle, { ...current, photo: false, preview: false });
        edit(handle, anchor, fromManager);
      })
    );
    if (fromManager || anchor === launch) actions.append(button('All accounts', () => manager(anchor)));
    panel.append(sliderLabel, size, actions);
    show();
  }

  function manager(anchor) {
    const panel = popup(anchor, 'Media layouts');
    const form = make('form', '', 'xcm-account-form');
    const input = make('input');
    input.required = true;
    input.pattern = '@?[A-Za-z0-9_]{1,15}';
    input.placeholder = '@username';
    input.setAttribute('aria-label', 'X username to add');
    const add = make('button', 'Add', 'xcm-panel-button xcm-primary');
    add.type = 'submit';
    form.append(input, add);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const handle = input.value.trim().replace(/^@/, '').toLowerCase();
      // New accounts start with both layouts on; the editor that opens can narrow it.
      if (!settings.accounts[handle]) save(handle, { ...stored(handle), photo: true, preview: true });
      edit(handle, anchor, true);
    });
    panel.append(form);

    const pause = make('label');
    const pauseInput = make('input');
    pauseInput.type = 'checkbox';
    pauseInput.checked = !!settings.paused;
    pauseInput.onchange = () => {
      settings.paused = pauseInput.checked;
      GM_setValue(KEY, settings);
      schedule();
    };
    pause.append(pauseInput, document.createTextNode('Pause all layouts'));
    panel.append(pause);

    const flags = make('label');
    const flagsInput = make('input');
    flagsInput.type = 'checkbox';
    flagsInput.checked = settings.flags !== false;
    flagsInput.onchange = () => {
      settings.flags = flagsInput.checked;
      GM_setValue(KEY, settings);
      fixFlags();
    };
    flags.append(flagsInput, document.createTextNode('Show country flag emoji'));
    panel.append(flags);

    const handles = Object.keys(settings.accounts).sort();
    if (!handles.length) {
      panel.append(make('p', 'No accounts yet. Add one above or use the media icon on a post.'));
    } else {
      panel.append(make('p', handles.length + (handles.length === 1 ? ' account' : ' accounts'), 'xcm-count'));
      const rows = make('div', '', 'xcm-accounts');
      for (const handle of handles) {
        const row = make('div', '', 'xcm-account-row');
        const current = stored(handle);
        const name = button('@' + handle, () => edit(handle, anchor, true), 'xcm-panel-button xcm-handle');
        name.title = 'Edit @' + handle;
        const toggles = [['photo', 'Photos'], ['preview', 'Links']].map(([key, label]) => {
          const toggle = make('label');
          const box = make('input');
          box.type = 'checkbox';
          box.checked = current[key];
          box.setAttribute('aria-label', label + ' for @' + handle);
          box.onchange = () => {
            current[key] = box.checked;
            save(handle, current);
          };
          toggle.append(box, document.createTextNode(label));
          return toggle;
        });
        const remove = button('×', () => {
          save(handle, { photo: false, preview: false });
          manager(anchor);
        }, 'xcm-panel-button xcm-dismiss');
        remove.title = 'Remove @' + handle;
        remove.setAttribute('aria-label', 'Remove @' + handle);
        row.append(name, ...toggles, remove);
        rows.append(row);
      }
      panel.append(rows);
    }
    show();
  }

  function toggleManager(anchor) {
    if (menuAnchor === anchor) close(true);
    else manager(anchor);
  }

  const ownLaunch = trigger('Media layouts', toggleManager, 'xcm-nav-trigger');
  ownLaunch.id = 'xcm-launch';
  ownLaunch.append(make('span', 'Media layouts', 'xcm-trigger-label'));
  let launch = ownLaunch, launchRoot = ownLaunch, mirrored = null;

  function navTarget(node) {
    let url;
    try {
      url = new URL(node.getAttribute('href') ?? '', document.baseURI);
    } catch {}
    const label = node.getAttribute('aria-label') || node.getAttribute('title') || '';
    if (/^\/(?:i\/)?grok(?:\/|$)/i.test(url?.pathname ?? '') || /(?:^|\.)grok\.com$/i.test(url?.hostname ?? '') || /^grok\b/i.test(label)) return 'grok';
    if (/^\/(?:i\/chat|messages)(?:\/|$)/i.test(url?.pathname ?? '') || /^(?:chat|messages)\b/i.test(label)) return 'chat';
    return null;
  }

  function findGrokLink() {
    const exact = document.querySelector('[data-testid="AppTabBar_Grok_Link"]');
    if (exact) return exact;
    // X's newer sidebar has no test ids; match Grok (or chat, as a fallback) by link or label,
    // ignore anything inside posts, and prefer the leftmost visible match: the sidebar rail.
    const found = { grok: [], chat: [] };
    for (const node of document.querySelectorAll('a[href], [role="link"][aria-label], button[aria-label]')) {
      if (node.closest('article, [role="dialog"], .xcm-menu, .xcm-mirror, #xcm-launch')) continue;
      const kind = navTarget(node);
      if (!kind) continue;
      const box = node.getBoundingClientRect();
      found[kind].push([box.width && box.height ? box.left : Infinity, node]);
    }
    const list = found.grok.length ? found.grok : found.chat;
    return list.sort((a, b) => a[0] - b[0])[0]?.[1];
  }

  function outerWrapper(node) {
    // Climb single-child wrappers so the copy lands as a sibling tile, not inside Grok's tile.
    let top = node;
    for (let depth = 0; depth < 3; depth++) {
      const parent = top.parentElement;
      if (!parent || parent.children.length !== 1 || parent.matches('nav, header, ul, ol, body')) break;
      top = parent;
    }
    return top;
  }

  function mirrorTile(grok) {
    // X's newer sidebar draws icon-only tiles, so copy Grok's tile and swap in this script's icon.
    const top = outerWrapper(grok);
    const tile = grok.cloneNode(true);
    for (const node of [tile, ...tile.querySelectorAll('*')]) {
      for (const { name } of [...node.attributes]) {
        if (name === 'id' || name === 'href' || name.startsWith('aria-') || name.startsWith('data-')) node.removeAttribute(name);
      }
    }
    const svg = grok.querySelector('svg');
    const icon = make('span', '', 'xcm-icon');
    icon.setAttribute('aria-hidden', 'true');
    if (svg) {
      const box = svg.getBoundingClientRect();
      icon.style.fontSize = Math.round(box.width || 24) + 'px';
      icon.style.color = getComputedStyle(svg).color;
      tile.querySelector('svg').replaceWith(icon);
    } else {
      tile.prepend(icon);
    }
    // An expanded sidebar shows "Grok" beside the icon; reuse that text slot for this label.
    const walker = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (walker.currentNode.textContent.trim()) texts.push(walker.currentNode);
    texts.forEach((node, index) => index ? node.remove() : node.textContent = 'Media layouts');
    tile.id = 'xcm-launch';
    tile.classList.add('xcm-mirror');
    tile.setAttribute('role', 'button');
    tile.tabIndex = 0;
    tile.title = 'Media layouts';
    tile.setAttribute('aria-label', 'Media layouts');
    tile.setAttribute('aria-haspopup', 'dialog');
    tile.setAttribute('aria-controls', 'xcm-menu');
    tile.setAttribute('aria-expanded', 'false');
    tile.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      toggleManager(tile);
    });
    tile.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      toggleManager(tile);
    });
    let root = tile;
    for (let node = grok; node !== top; node = node.parentElement) {
      const shell = node.parentElement.cloneNode(false);
      for (const { name } of [...shell.attributes]) {
        if (name === 'id' || name.startsWith('aria-') || name.startsWith('data-')) shell.removeAttribute(name);
      }
      shell.append(root);
      root = shell;
    }
    return { tile, root, top };
  }

  function mountLauncher() {
    const grok = findGrokLink();
    if (grok && !grok.matches('[data-testid]')) {
      if (mirrored?.grok !== grok || !mirrored.root.isConnected || mirrored.top.previousElementSibling !== mirrored.root) {
        if (menuAnchor === launch) close();
        mirrored?.root.remove();
        ownLaunch.remove();
        const copy = mirrorTile(grok);
        mirrored = { grok, ...copy };
        copy.top.before(copy.root);
        launch = copy.tile;
        launchRoot = copy.root;
      }
      return;
    }
    if (mirrored) {
      mirrored.root.remove();
      mirrored = null;
    }
    launch = launchRoot = ownLaunch;
    ownLaunch.classList.remove('xcm-float');
    if (grok) {
      ownLaunch.classList.toggle('xcm-icon-only', !grok.textContent.trim());
      if (ownLaunch.nextElementSibling !== grok) grok.before(ownLaunch);
      return;
    }
    // A recognized navigation item still provides access on layouts without Grok.
    const bar = document.querySelector('header nav, nav[aria-label="Primary"], header[role="banner"], header');
    const home = bar?.querySelector('[data-testid="AppTabBar_Home_Link"], a[href="/home"]');
    if (home) {
      if (ownLaunch.previousElementSibling !== home) home.after(ownLaunch);
      return;
    }
    // No sidebar found: keep a small floating button so the settings stay reachable.
    ownLaunch.classList.add('xcm-float');
    if (ownLaunch.parentElement !== document.body) document.body.append(ownLaunch);
  }

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('Media layouts: manage accounts', () => {
      mountLauncher();
      manager(launch);
    });
  }

  function photoFor(img, post) {
    const link = img.closest('a[href*="/photo/"]');
    if (link) return { link, root: link };
    // The newer frontend puts the photo link beside the image instead of around it.
    for (let node = img.parentElement, depth = 0; node && node !== post && depth < 5; node = node.parentElement, depth++) {
      const links = node.querySelectorAll('a[href*="/photo/"]');
      if (links.length > 1 || node.querySelectorAll('img').length > 1) break;
      if (links.length === 1) return { link: links[0], root: node };
    }
    return {};
  }

  function previewCard(img, source, post) {
    const media = img.closest(CARD_MEDIA);
    const enclosingLink = img.closest('a[href], [role="link"]');
    const shortLink = enclosingLink?.matches('a[href*="t.co/"]') && !enclosingLink.closest(TEXT);
    const looksLikePreview = media || shortLink || /card_img/i.test(source) || img.alt === 'Card image';
    let root = img.closest(CARD) ?? (looksLikePreview ? enclosingLink : null);
    // The newer frontend splits a card into sibling links (image + headline, then "From site").
    const group = root?.matches('a[href]') ? root.parentElement : null;
    if (group && group !== post && [...group.children].every(child => child.matches('a[href]') && child.getAttribute('href') === root.getAttribute('href'))) root = group;
    if (!root || root === post || !post.contains(root)) return null;
    if (root.querySelector(VIDEO + ', button, [role="button"], ' + TEXT + ', ' + QUOTE)) return null;
    const link = root.matches('a[href], [role="link"]') ? root
      : root.querySelector('a[href], [role="link"]');
    if (!link) return null;

    const leaves = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const lines = [];
    while (leaves.nextNode()) {
      const line = leaves.currentNode.textContent.trim();
      if (line) lines.push(line);
    }
    const domainIndex = lines.findIndex(line => /^from(?:\s+\S|$)/i.test(line));
    let domain = root.querySelector('[data-testid$=".domain"]')?.textContent.trim();
    if (!domain && domainIndex >= 0) {
      domain = lines[domainIndex].replace(/^from\s*/i, '') || lines[domainIndex + 1];
    }
    const href = link.matches('a[href]') && /^https?:\/\//i.test(link.href) ? link.href : '';
    if (!domain && href) {
      const host = new URL(href).hostname.replace(/^www\./i, '');
      if (host !== 't.co') domain = host;
    }
    const titleElement = root.querySelector('[data-testid="card.title"], [data-testid$=".title"]');
    const title = titleElement?.textContent.trim() || link.getAttribute('title')
      || lines.find((line, index) => index !== domainIndex && line !== domain) || 'Linked article';
    return { img, source, root, link, href, title, domain, kind: 'preview' };
  }

  function candidates(post, options, id) {
    if (!options.photo && !options.preview) return [];
    const items = [];
    const cards = new Set();
    for (const img of post.querySelectorAll('img')) {
      if (!belongsTo(img, post) || img.closest('.xcm-thumbs, ' + VIDEO)) continue;
      const source = img.currentSrc || img.getAttribute('src');
      if (!source || /profile_images|emoji|profile_banners|tweet_video_thumb|ext_tw_video_thumb|amplify_video_thumb/i.test(source)) continue;
      const { link: photoLink, root: photoRoot } = photoFor(img, post);
      const photoContainer = img.closest('[data-testid="tweetPhoto"]');
      const ownPhoto = photoLink && path(photoLink).includes('/status/' + id + '/photo/');
      const card = img.closest(CARD + ', ' + CARD_MEDIA + ', a[href*="t.co/"]');
      if (options.photo && (ownPhoto || (!photoLink && photoContainer && !card))) {
        items.push({ img, source, href: ownPhoto ? photoLink.href : source, kind: 'photo', root: ownPhoto ? photoRoot : photoContainer });
      } else if (options.preview) {
        const preview = previewCard(img, source, post);
        if (preview && !cards.has(preview.root)) {
          cards.add(preview.root);
          items.push(preview);
        }
      }
    }
    return items;
  }

  function collapse(item, post, images) {
    let node = item.root;
    const protectedContent = AUTHOR + ', ' + TEXT + ', ' + QUOTE + ', [role="group"], video';
    for (let depth = 0; depth < 8; depth++) {
      const parent = node.parentElement;
      if (!parent || parent === post || parent.matches(protectedContent) || parent.querySelector(protectedContent) || parent.textContent.trim()) break;
      if ([...parent.querySelectorAll('img')].some(img => !images.has(img))) break;
      if (parent.matches(CARD) || parent.querySelector(CARD)) break;
      node = parent;
    }
    return node;
  }

  function restore(previous) {
    previous?.thumbs?.remove();
    for (const node of previous?.hidden ?? []) node.classList.remove('xcm-hidden');
    previous?.layout?.classList.remove('xcm-layout');
    previous?.text?.classList.remove('xcm-text');
  }

  function shiftToCenter(element, measured, target) {
    // Shifts accumulate in a data attribute so repeated scans settle instead of drifting.
    const want = target?.getBoundingClientRect(), have = measured?.getBoundingClientRect();
    if (!want?.height || !have?.height) return;
    const current = Number(element.dataset.xcmShift) || 0;
    const shift = Math.round((current + (want.top + want.height / 2) - (have.top + have.height / 2)) * 4) / 4;
    if (Math.abs(shift - current) < .25) return;
    element.dataset.xcmShift = shift;
    element.style.translate = shift ? '0 ' + shift + 'px' : '';
  }

  function placePostControl(post, control) {
    const reference = insertPostControl(post, control);
    if (!reference) return;
    const referenceIcon = reference.querySelector('svg') ?? reference;
    // Line the media icon up with the drawn ⋯ / Grok icon beside it.
    shiftToCenter(control, control.querySelector('.xcm-icon'), referenceIcon);
  }

  function insertPostControl(post, control) {
    const grok = [...post.querySelectorAll('[data-testid*="grok" i], [aria-label*="grok" i], [title*="grok" i]')]
      .map(node => node.closest('button, [role="button"], a[href]'))
      .find(node => node && belongsTo(node, post));
    const overflow = [...post.querySelectorAll('[data-testid="caret"], button[aria-label="More"][aria-haspopup="menu"]')]
      .find(node => belongsTo(node, post));
    if (grok && overflow) {
      // The two header controls can be wrapped independently by X.
      let branch = grok;
      while (branch.parentElement !== post && !branch.parentElement.contains(overflow)) branch = branch.parentElement;
      if (branch.parentElement !== post) {
        if (control.previousElementSibling !== branch) branch.after(control);
        return overflow;
      }
    }
    control.classList.toggle('xcm-push', !!overflow && !grok);
    if (overflow) {
      const wrapper = overflow.parentElement;
      const anchor = wrapper !== post && wrapper.children.length === 1 ? wrapper : overflow;
      if (anchor.previousElementSibling !== control) anchor.before(control);
      return overflow;
    } else if (grok) {
      const wrapper = grok.parentElement;
      const anchor = wrapper.children.length === 1 && wrapper.parentElement?.matches('[role="group"]') ? wrapper : grok;
      if (control.previousElementSibling !== anchor) anchor.after(control);
      return grok;
    } else if (control.parentElement !== post) {
      post.append(control);
    }
    return null;
  }

  function thumbnail(item) {
    const isPreview = item.kind === 'preview';
    const className = isPreview ? 'xcm-thumb xcm-preview' : 'xcm-thumb';
    const thumb = item.href
      ? make('a', '', className)
      : button('', () => item.link.click(), className);
    if (item.href) {
      thumb.href = item.href;
      thumb.target = '_blank';
      thumb.rel = 'noopener noreferrer';
    }
    const label = isPreview
      ? [item.title, item.domain].filter(Boolean).join(' · ')
      : item.img.alt || 'Open full photo';
    thumb.title = label;
    thumb.setAttribute('aria-label', label);
    const image = make('img');
    image.src = item.source;
    image.alt = '';
    thumb.append(image);
    return thumb;
  }

  function process(post) {
    const info = identity(post);
    const previous = state.get(post);
    if (!info) {
      if (previous) {
        restore(previous);
        previous.control.remove();
        state.delete(post);
      }
      return;
    }
    const { handle, id } = info;
    const options = config(handle);
    const text = [...post.querySelectorAll(TEXT)].find(node => belongsTo(node, post));
    const items = candidates(post, options, id);
    const signature = JSON.stringify([handle, id, options, items.map(item => [item.kind, item.source, item.href, item.title, item.domain])]);
    const control = previous?.handle === handle ? previous.control : trigger(
      'Media layout for @' + handle,
      anchor => {
        if (menuAnchor === anchor) close(true);
        else edit(handle, anchor);
      },
      'xcm-post-trigger'
    );
    if (previous && previous.control !== control) previous.control.remove();
    placePostControl(post, control);
    control.classList.toggle('xcm-active', options.photo || options.preview);
    if (previous?.signature === signature && previous.text === text
      && items.every((item, index) => {
        const oldItem = previous.items[index];
        return item.img === oldItem.img && item.root === oldItem.root && item.link === oldItem.link;
      })
      && (!previous.thumbs || (post.contains(previous.thumbs)
        && (!text || previous.thumbs.previousElementSibling === text)))) return;

    restore(previous);
    const next = { handle, signature, control, text, items, hidden: [] };
    state.set(post, next);
    if (!items.length) return;

    const size = Math.max(64, Math.min(140, Number(options.size) || 96));
    const photos = new Set(items.filter(item => item.kind === 'photo').map(item => item.img));
    const targets = new Set();
    const thumbs = make('div', '', 'xcm-thumbs');
    thumbs.style.setProperty('--xcm-size', size + 'px');
    thumbs.addEventListener('click', event => event.stopPropagation());
    for (const item of items) {
      const target = item.kind === 'photo' ? collapse(item, post, photos) : item.root;
      if ((text && target.contains(text)) || target.contains(control)) continue;
      targets.add(target);
      thumbs.append(thumbnail(item));
    }
    if (!targets.size) return;

    if (text) {
      text.after(thumbs);
      const layout = text.parentElement;
      const { display, flexDirection } = getComputedStyle(layout);
      if (layout !== post && (display === 'block' || (display === 'flex' && flexDirection === 'column'))) {
        layout.classList.add('xcm-layout');
        text.classList.add('xcm-text');
        next.layout = layout;
      }
    } else {
      targets.values().next().value.before(thumbs);
    }
    next.thumbs = thumbs;
    next.hidden = targets;
    for (const node of targets) node.classList.add('xcm-hidden');
  }

  function scan() {
    pending = false;
    mountLauncher();
    for (const post of posts()) {
      try {
        process(post);
      } catch (error) {
        console.warn('[X Plus]', error);
      }
    }
    if (menu && !menuAnchor.isConnected) close();
  }

  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(scan);
  }

  document.addEventListener('click', event => {
    if (!event.target.closest?.('.xcm-menu, .xcm-trigger, .xcm-mirror')) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') close(true);
  });
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, { passive: true });
  new MutationObserver(records => {
    if (records.some(record => {
      const element = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
      return !element?.closest('.xcm-menu, .xcm-trigger, .xcm-mirror, .xcm-thumbs');
    })) schedule();
  }).observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['src', 'srcset', 'href', 'data-testid', 'aria-label'],
  });
  function nativeFlags() {
    // Windows draws flags as two grey letters; a colored pixel means the system font has real flags.
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return true;
    context.font = '28px sans-serif';
    context.textBaseline = 'top';
    context.fillText('\u{1F1FA}\u{1F1F8}', 0, 0);
    const pixels = context.getImageData(0, 0, 32, 32).data;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] && (pixels[index] !== pixels[index + 1] || pixels[index + 1] !== pixels[index + 2])) return true;
    }
    return false;
  }

  function applyFlagFont(data) {
    document.getElementById('xcm-flags')?.remove();
    const flagFace = 'src: url(data:font/woff2;base64,' + data + ') format("woff2"); font-weight: 100 900; font-display: swap;'
      + ' unicode-range: U+1F1E6-1F1FF, U+1F3F4, U+E0062-E007F;';
    // X's font list reaches these system fonts before any emoji font, and Segoe UI draws
    // flags as letters. Each family is redefined as its own local faces plus a flags-only face.
    const families = {
      'Segoe UI': [[300, 'Segoe UI Light'], [400, 'Segoe UI'], [600, 'Segoe UI Semibold'], [700, 'Segoe UI Bold'], [900, 'Segoe UI Black']],
      'Segoe UI Emoji': [['100 900', 'Segoe UI Emoji']],
      Arial: [[400, 'Arial'], [700, 'Arial Bold'], [900, 'Arial Black']],
      Helvetica: [['100 900', 'Helvetica']],
      Roboto: [['100 900', 'Roboto']],
    };
    const css = [];
    for (const [family, faces] of Object.entries(families)) {
      for (const [weight, local] of faces) {
        css.push(`@font-face { font-family: "${family}"; src: local("${local}"); font-weight: ${weight}; }`);
      }
      css.push(`@font-face { font-family: "${family}"; ${flagFace} }`);
    }
    const style = make('style');
    style.id = 'xcm-flags';
    style.textContent = css.join('\n');
    document.head.append(style);
  }

  function fixFlags() {
    if (settings.flags === false) {
      document.getElementById('xcm-flags')?.remove();
      return;
    }
    if (document.getElementById('xcm-flags') || nativeFlags()) return;
    const cached = GM_getValue(FLAG_FONT_KEY, null);
    if (cached?.url === FLAG_FONT_URL && cached.data) {
      applyFlagFont(cached.data);
      return;
    }
    // X only allows fonts from its own servers or data: URLs, so fetch once and keep the bytes.
    GM_xmlhttpRequest({
      method: 'GET',
      url: FLAG_FONT_URL,
      responseType: 'arraybuffer',
      onload: response => {
        if (response.status !== 200 || !response.response) return;
        const bytes = new Uint8Array(response.response);
        let binary = '';
        for (let index = 0; index < bytes.length; index += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
        }
        const data = btoa(binary);
        GM_setValue(FLAG_FONT_KEY, { url: FLAG_FONT_URL, data });
        if (settings.flags !== false) applyFlagFont(data);
      },
    });
  }

  try {
    fixFlags();
  } catch (error) {
    console.warn('[X Plus] flag fix', error);
  }
  setInterval(schedule, 1800);
  schedule();
})();
