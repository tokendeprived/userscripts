// ==UserScript==
// @name         X – Selective Media Hider
// @namespace    local.x.selective-media
// @version      2.1.1
// @description  Compact photos and link previews for selected X accounts.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/tokendeprived/userscripts/main/x-compact-media.user.js
// @downloadURL  https://raw.githubusercontent.com/tokendeprived/userscripts/main/x-compact-media.user.js
// ==/UserScript==
(() => {
  'use strict';

  const KEY = 'x-compact-media-v2';
  const POST = 'article[data-testid="tweet"], [data-testid="tweet"], article';
  const QUOTE = '[data-testid="quoteTweet"], [data-testid="quoteTweetContainer"]';
  const TEXT = '[data-testid="tweetText"]';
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
  let menu, menuAnchor, pending = false;

  GM_addStyle(`
    .xcm-hidden { display: none !important; }
    .xcm-grid {
      display: grid !important; grid-template-columns: minmax(0, 1fr) auto !important;
      gap: 4px 10px !important; align-items: start !important;
    }
    .xcm-grid > * { grid-column: 1 / -1; }
    .xcm-grid > .xcm-text { grid-column: 1; min-width: 0; overflow-wrap: anywhere; }
    .xcm-thumbs { display: flex; flex-wrap: wrap; gap: 5px; margin-block: 6px; }
    .xcm-grid > .xcm-thumbs { grid-column: 2; flex-direction: column; margin: 0; }
    .xcm-thumbs a {
      display: block; width: min(var(--xcm-size), 35vw); border: 1px solid #53647180;
      border-radius: 8px; overflow: hidden; line-height: 0;
    }
    .xcm-thumbs img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; }
    .xcm-card {
      display: flex; align-items: center; gap: 10px; width: 100%; box-sizing: border-box;
      padding: 6px 10px 6px 6px; margin-block: 8px; border-radius: 10px; cursor: pointer;
      border: 1px solid color-mix(in srgb, currentColor 17%, transparent);
      background: color-mix(in srgb, currentColor 3%, transparent);
      color: inherit; text-decoration: none; text-align: left; font: inherit;
    }
    .xcm-card:hover, .xcm-card:focus-visible {
      background: color-mix(in srgb, currentColor 7%, transparent);
    }
    .xcm-card img {
      display: block; width: var(--xcm-card-size); height: var(--xcm-card-size);
      flex: none; border-radius: 5px; object-fit: cover;
    }
    .xcm-card-copy { display: grid; gap: 3px; min-width: 0; }
    .xcm-card-title {
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
      overflow: hidden; overflow-wrap: anywhere; font-size: 14px; line-height: 1.3; font-weight: 600;
    }
    .xcm-card-domain { font-size: 12px; line-height: 1.25; opacity: .7; overflow-wrap: anywhere; }

    .xcm-trigger {
      display: inline-flex; align-items: center; justify-content: center; gap: 14px;
      border: 0; background: transparent; color: inherit; border-radius: 999px;
      font: inherit; line-height: 1; cursor: pointer; -webkit-appearance: none;
    }
    .xcm-trigger:hover, .xcm-trigger[aria-expanded="true"] {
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
    #xcm-launch {
      min-height: 46px; align-self: flex-start; padding: 10px 12px;
      font: 400 19px / 1.25 system-ui, sans-serif; white-space: nowrap;
    }
    #xcm-launch .xcm-icon { font-size: 23px; }
    #xcm-launch.xcm-icon-only .xcm-trigger-label { display: none; }
    @media (max-width: 1264px) {
      #xcm-launch .xcm-trigger-label { display: none; }
      #xcm-launch { min-width: 46px; }
    }
    .xcm-post-trigger {
      width: 32px; height: 32px; padding: 0; flex: none; align-self: center;
      font-size: 17px; color: #71767b;
    }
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
      return new URL(anchor.getAttribute('href'), location.href).pathname;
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

  function config(handle) {
    return { photo: false, preview: false, size: 96, ...settings.accounts[handle] };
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

  function edit(handle, anchor) {
    const panel = popup(anchor, '@' + handle);
    const current = config(handle);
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
        edit(handle, anchor);
      }, 'xcm-panel-button xcm-primary'),
      button('Normal layout', () => {
        save(handle, { ...current, photo: false, preview: false });
        edit(handle, anchor);
      })
    );
    if (anchor === launch) actions.append(button('Accounts', () => manager(anchor)));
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
    input.setAttribute('aria-label', 'X username');
    const add = make('button', 'Set up', 'xcm-panel-button xcm-primary');
    add.type = 'submit';
    form.append(input, add);
    form.addEventListener('submit', event => {
      event.preventDefault();
      edit(input.value.replace(/^@/, '').toLowerCase(), anchor);
    });
    panel.append(form);
    const handles = Object.keys(settings.accounts).sort();
    if (!handles.length) {
      panel.append(make('p', 'Add an account here or use the media icon on a post.'));
    } else {
      const rows = make('div', '', 'xcm-accounts');
      for (const handle of handles) {
        const row = make('div', '', 'xcm-account-row');
        const remove = button('Remove', () => {
          save(handle, { photo: false, preview: false });
          manager(anchor);
        });
        remove.setAttribute('aria-label', 'Remove @' + handle);
        row.append(button('@' + handle, () => edit(handle, anchor)), remove);
        rows.append(row);
      }
      panel.append(rows);
    }
    show();
  }

  const launch = trigger('Media layouts', anchor => {
    if (menuAnchor === anchor) close(true);
    else manager(anchor);
  }, 'xcm-nav-trigger');
  launch.id = 'xcm-launch';
  launch.append(make('span', 'Media layouts', 'xcm-trigger-label'));

  function mountLauncher() {
    const exact = document.querySelector('[data-testid="AppTabBar_Grok_Link"]');
    const navigation = document.querySelector('header nav, nav[aria-label="Primary"]');
    const bar = navigation ?? document.querySelector('header[role="banner"], header');
    const grok = exact ?? [...(bar?.querySelectorAll('a[href]') ?? [])]
      .find(anchor => /^\/i\/grok(?:\/|$)/.test(path(anchor)));
    if (!grok) {
      // A recognized navigation item still provides access on layouts without Grok.
      const home = bar?.querySelector('[data-testid="AppTabBar_Home_Link"], a[href="/home"]');
      if (home && launch.previousElementSibling !== home) home.after(launch);
      else if (!home && launch.isConnected) launch.remove();
      return;
    }
    launch.classList.toggle('xcm-icon-only', !grok.textContent.trim());
    if (launch.previousElementSibling !== grok) grok.after(launch);
  }

  function previewCard(img, source, post) {
    const media = img.closest(CARD_MEDIA);
    const enclosingLink = img.closest('a[href], [role="link"]');
    const shortLink = enclosingLink?.matches('a[href*="t.co/"]') && !enclosingLink.closest(TEXT);
    const looksLikePreview = media || shortLink || /card_img/i.test(source) || img.alt === 'Card image';
    const root = img.closest(CARD) ?? (looksLikePreview ? enclosingLink : null);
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
      if (!belongsTo(img, post) || img.closest('.xcm-thumbs, .xcm-card, ' + VIDEO)) continue;
      const source = img.currentSrc || img.getAttribute('src');
      if (!source || /profile_images|emoji|profile_banners|tweet_video_thumb|ext_tw_video_thumb|amplify_video_thumb/i.test(source)) continue;
      const photoLink = img.closest('a[href*="/photo/"]');
      const photoContainer = img.closest('[data-testid="tweetPhoto"]');
      const ownPhoto = photoLink && path(photoLink).includes('/status/' + id + '/photo/');
      const card = img.closest(CARD + ', ' + CARD_MEDIA + ', a[href*="t.co/"]');
      if (options.photo && (ownPhoto || (!photoLink && photoContainer && !card))) {
        items.push({ img, source, href: ownPhoto ? photoLink.href : source, kind: 'photo', root: ownPhoto ? photoLink : photoContainer });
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
    for (const card of previous?.cards ?? []) card.remove();
    for (const node of previous?.hidden ?? []) node.classList.remove('xcm-hidden');
    previous?.grid?.classList.remove('xcm-grid');
    previous?.text?.classList.remove('xcm-text');
  }

  function placePostControl(post, control) {
    const grok = [...post.querySelectorAll('[data-testid*="grok" i], [aria-label*="grok" i], [title*="grok" i]')]
      .map(node => node.closest('button, [role="button"], a[href]'))
      .find(node => node && belongsTo(node, post));
    const overflow = [...post.querySelectorAll('[data-testid="caret"]')].find(node => belongsTo(node, post));
    if (grok && overflow) {
      // The two header controls can be wrapped independently by X.
      let branch = grok;
      while (branch.parentElement !== post && !branch.parentElement.contains(overflow)) branch = branch.parentElement;
      if (branch.parentElement !== post) {
        if (control.previousElementSibling !== branch) branch.after(control);
        return;
      }
    }
    if (overflow) {
      const wrapper = overflow.parentElement;
      const anchor = wrapper !== post && wrapper.children.length === 1 ? wrapper : overflow;
      if (anchor.previousElementSibling !== control) anchor.before(control);
    } else if (grok) {
      const wrapper = grok.parentElement;
      const anchor = wrapper.children.length === 1 && wrapper.parentElement?.matches('[role="group"]') ? wrapper : grok;
      if (control.previousElementSibling !== anchor) anchor.after(control);
    } else if (control.parentElement !== post) {
      post.append(control);
    }
  }

  function linkPreview(item, size) {
    const preview = item.href
      ? make('a', '', 'xcm-card')
      : button('', () => item.link.click(), 'xcm-card');
    if (item.href) {
      preview.href = item.href;
      preview.target = '_blank';
      preview.rel = 'noopener noreferrer';
      preview.addEventListener('click', event => event.stopPropagation());
    }
    preview.style.setProperty('--xcm-card-size', Math.round(Math.min(66, Math.max(44, size * .55))) + 'px');
    const image = make('img');
    image.src = item.source;
    image.alt = '';
    const copy = make('span', '', 'xcm-card-copy');
    copy.append(make('span', item.title, 'xcm-card-title'));
    if (item.domain) copy.append(make('span', item.domain, 'xcm-card-domain'));
    preview.append(image, copy);
    return preview;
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
      && (!previous.thumbs || post.contains(previous.thumbs))
      && previous.cards.every(card => post.contains(card))) return;

    restore(previous);
    const next = { handle, signature, control, text, items, hidden: [], cards: [] };
    state.set(post, next);
    if (!items.length) return;

    const size = Math.max(64, Math.min(140, Number(options.size) || 96));
    for (const item of items.filter(item => item.kind === 'preview')) {
      if (item.root.contains(text) || item.root.contains(control)) continue;
      const preview = linkPreview(item, size);
      item.root.before(preview);
      item.root.classList.add('xcm-hidden');
      next.cards.push(preview);
      next.hidden.push(item.root);
    }

    const photos = items.filter(item => item.kind === 'photo');
    if (!photos.length) return;
    const images = new Set(photos.map(item => item.img));
    const targets = [...new Set(photos.map(item => collapse(item, post, images)))].filter(node =>
      !node.contains(text) && !node.contains(control)
    );
    if (!targets.length) return;
    const thumbs = make('div', '', 'xcm-thumbs');
    thumbs.style.setProperty('--xcm-size', size + 'px');
    thumbs.addEventListener('click', event => event.stopPropagation());
    for (const item of photos) {
      if (!targets.some(target => target.contains(item.img))) continue;
      const link = make('a');
      link.href = item.href;
      link.title = 'Open full photo';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const image = make('img');
      image.src = item.source;
      image.alt = item.img.alt || 'Photo';
      link.append(image);
      thumbs.append(link);
    }

    if (text) {
      text.after(thumbs);
      const grid = text.parentElement;
      if (grid !== post && !grid.querySelector(AUTHOR + ', [role="group"]')) {
        grid.classList.add('xcm-grid');
        text.classList.add('xcm-text');
        next.grid = grid;
      }
    } else {
      targets[0].before(thumbs);
    }
    next.thumbs = thumbs;
    next.hidden.push(...targets);
    for (const node of targets) node.classList.add('xcm-hidden');
  }

  function scan() {
    pending = false;
    mountLauncher();
    for (const post of posts()) {
      try {
        process(post);
      } catch (error) {
        console.warn('[X compact media]', error);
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
    if (!event.target.closest?.('.xcm-menu, .xcm-trigger')) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') close(true);
  });
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, { passive: true });
  new MutationObserver(records => {
    if (records.some(record => {
      const element = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
      return !element?.closest('.xcm-menu, .xcm-trigger, .xcm-thumbs, .xcm-card');
    })) schedule();
  }).observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['src', 'srcset', 'href', 'data-testid', 'aria-label'],
  });
  setInterval(schedule, 1800);
  schedule();
})();
