// ==UserScript==
// @name         X Plus
// @namespace    local.x.selective-media
// @version      4.0.24
// @description  Fixes and tweaks for X: compact media for chosen accounts, profile All tab, and country flag emoji on Windows.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      cdn.jsdelivr.net
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/tokendeprived/userscripts/main/x-plus.user.js
// @downloadURL  https://raw.githubusercontent.com/tokendeprived/userscripts/main/x-plus.user.js
// ==/UserScript==
(() => {
  'use strict';

  // @@READER_START@@
  function profileRoute(pathname) {
    return pathname.match(/^\/([A-Za-z0-9_]{1,15})(?:\/(with_replies|reposts|media|likes|highlights|articles))?\/?$/);
  }

  let foundTimelineBundle;
  function nativeTimelineBundle(pageWindow) {
    // This is the X build used in the live proof of concept. Unknown builds keep the regular rows.
    // Remember it once seen: the browser's resource log can fill up or be cleared later.
    foundTimelineBundle ??= pageWindow.performance?.getEntriesByType?.('resource')
      ?.find(entry => entry.name === 'https://abs.twimg.com/x-web/x-web/assets/BPn6P7s6.js')?.name;
    return foundTimelineBundle;
  }

  function repostContext(article) {
    // X's newer layout: a repost icon and "<name> reposted" link above the post itself.
    const icon = article?.querySelector(':scope > div svg[data-icon^="icon-repost"]');
    if (icon) return icon;
    const label = article?.querySelector('[data-testid="socialContext"]');
    return label && (label.querySelector('svg') || label.parentElement?.querySelector('svg')
      || label.parentElement?.parentElement?.querySelector('svg'));
  }

  const linkCard = '[data-testid="card.wrapper"], [data-testid^="card.layout"], [data-testid="cardPreview"]';

  function renderedCardImage(article) {
    return article?.querySelector('img[src*="pbs.twimg.com/card_img/"]')
      || [...(article?.querySelectorAll(linkCard) ?? [])].find(card => card.querySelector('img[src^="https://"]'));
  }

  function startNativeTimelineRows(pageWindow) {
    const doc = pageWindow.document;
    const mounts = new Map();
    const runtimes = new Map();
    const queries = new Map();
    const fetching = new Set();
    let retained = [];
    let imports, profile;

    function findQuery(profile, feed) {
      // The list's Relay fragment owner carries X's own timeline query; the same query with a
      // cursor is what X runs for its next page.
      const operation = feed === 'reposts' ? 'UserRepostsTimeline' : 'UserOriginalsTimeline';
      const list = doc.getElementById((feed === 'reposts' ? 'urt:reposts:' : 'urt:profile:') + profile)?.querySelector('ul');
      const field = list && Object.keys(list).find(key => key.startsWith('__reactFiber$'));
      let fiber = field && list[field];
      for (let depth = 0; fiber && depth < 60; fiber = fiber.return, depth++) {
        const owner = fiber.memoizedProps?.timeline?.__fragmentOwner;
        if (owner?.node?.params?.name !== operation || !owner.node.fragment || !owner.node.operation) continue;
        for (let parent = fiber; parent; parent = parent.return) {
          const value = parent.memoizedProps?.value;
          const environment = value?.environment ?? value;
          if (typeof environment?.getStore === 'function' && typeof environment.execute === 'function') {
            return { node: owner.node, variables: owner.variables, environment };
          }
        }
        return null;
      }
      return null;
    }

    function fetchPage(request) {
      const origin = pageWindow.location.origin;
      const reply = status => pageWindow.postMessage({ type: 'xplus:inline-fetch-status', session: request.session,
        profile: request.profile, feed: request.feed, cursor: request.cursor ?? null, status }, origin);
      const query = queries.get(request.feed);
      if (!query) return reply('no-query');
      const key = request.profile + ':' + request.feed + ':' + (request.cursor ?? '');
      if (fetching.has(key)) return;
      fetching.add(key);
      try {
        const handle = profileRoute(pageWindow.location.pathname)?.[1];
        const variables = { ...query.variables, cursor: request.cursor ?? null,
          screenName: handle?.toLowerCase() === request.profile ? handle : request.profile };
        const sorted = Object.fromEntries(Object.keys(variables).sort().map(name => [name, variables[name]]));
        const node = query.node;
        const owner = { identifier: (node.params.cacheID ?? node.params.id ?? node.params.text) + JSON.stringify(sorted),
          node, variables: sorted, cacheConfig: { force: true } };
        const operation = {
          fragment: { dataID: 'client:root', isWithinUnmatchedTypeRefinement: false, kind: 'SingularReaderSelector',
            node: node.fragment, variables: sorted, owner },
          request: owner,
          root: { dataID: 'client:root', node: node.operation, variables: sorted },
        };
        // Kept while the profile is open, so the rows stay in X's store for rendering.
        retained.push(query.environment.retain(operation));
        query.environment.execute({ operation }).subscribe({
          complete: () => reply('done'),
          error: () => { fetching.delete(key); reply('error'); },
        });
        reply('started');
      } catch {
        fetching.delete(key);
        reply('error');
      }
    }

    pageWindow.addEventListener('message', event => {
      const request = event.data;
      if (event.source !== pageWindow || event.origin !== pageWindow.location.origin || request?.type !== 'xplus:inline-fetch'
        || !/^[a-z0-9_]{1,15}$/.test(request.profile ?? '') || !['posts', 'reposts'].includes(request.feed)
        || (request.cursor != null && typeof request.cursor !== 'string')) return;
      fetchPage(request);
    });

    function findRuntime(profile, feed) {
      if (!/^[a-z0-9_]{1,15}$/.test(profile)) return null;
      const list = feed === 'reposts' ? 'urt:reposts:' : 'urt:profile:';
      const sample = doc.getElementById(list + profile)?.querySelector('article');
      if (!sample) return null;
      const field = Object.keys(sample).find(key => key.startsWith('__reactFiber$'));
      let fiber = field && sample[field];
      while (fiber && !fiber.memoizedProps?.item?.content?.tweet) fiber = fiber.return;
      if (!fiber) return null;
      const providers = [];
      let environment;
      for (let parent = fiber.return; parent; parent = parent.return) {
        const value = parent.memoizedProps?.value;
        const candidate = value?.environment ?? value;
        if (!environment && typeof candidate?.getStore === 'function') environment = candidate;
        if (parent.tag === 10 && parent.type) providers.push([parent.type, value]);
      }
      return environment && { props: fiber.memoizedProps, component: fiber.type, providers, environment };
    }

    function findItem(native, slot, ids) {
      const { xpaNativeEvent: event, xpaNativeProfile: profile } = slot.dataset;
      if (!/^\d+$/.test(event) || !/^[a-z0-9_]{1,15}$/.test(profile)) return null;
      const source = native.environment.getStore().getSource();
      const ofProfile = key => key.toLowerCase().includes('"screenname":"' + profile + '"');
      let id = ids.find(key => key.endsWith(':tweet-' + event + ':content') && ofProfile(key));
      let content, info;
      if (id) {
        const record = source.get(id);
        content = source.get(record?.content?.__ref);
        info = source.get(record?.client_event_info?.__ref);
      } else {
        // Thread posts live in a module: "...-tweet-<id>:item" with the TimelineTweet at ":item:content".
        const inner = ids.find(key => key.endsWith('-tweet-' + event + ':item:content') && ofProfile(key));
        if (!inner) return null;
        id = inner.slice(0, -':content'.length);
        content = source.get(inner);
        info = source.get(id + ':client_event_info');
      }
      if (content?.__typename !== 'TimelineTweet') return null;
      const seed = native.props.item;
      const rebase = value => {
        if (typeof value === 'string') return value.startsWith(seed.__id) ? id + value.slice(seed.__id.length) : value;
        if (Array.isArray(value)) return value.map(rebase);
        if (!value || typeof value !== 'object') return value;
        return Object.fromEntries(Object.entries(value).map(([key, item]) =>
          [key, key === '__fragmentOwner' ? item : rebase(item)]));
      };
      const item = rebase(seed);
      item.content.__id = content.__id;
      item.content.tweet.__id = content.__id;
      item.content.tweet.display_type = content.display_type;
      item.client_event_info = info && item.client_event_info ? { ...item.client_event_info, __id: info.__id,
        component: info.component, element: info.element } : null;
      return item;
    }

    function debug(event, slot, detail) {
      // Kept small and in the page for diagnosing live rows: window.__xplusDebug.
      const log = pageWindow.__xplusDebug ??= [];
      if (log.length < 200) log.push({ event, row: slot?.parentElement?.dataset?.xpaRow, detail, at: Date.now() });
    }

    function poll() {
      for (const [slot, mount] of mounts) {
        if (!slot.isConnected) {
          mount.root?.unmount();
          mounts.delete(slot);
        } else if (!mount.ready && !mount.error && !slot.getClientRects().length) {
          // Kept aside while a post is open: give it its time once it is shown again.
          mount.until = Math.max(mount.until, Date.now() + 10000);
        } else if (mount.root !== null && (mount.error || Date.now() > mount.until && !mount.ready)) {
          debug(mount.error ? 'render error' : 'never drawn', slot, mount.error);
          slot.parentElement.classList.remove('xpa-native-ready');
          slot.setAttribute('aria-hidden', 'true');
          mount.root?.unmount();
          mount.root = null;
          delete slot.dataset.xpaNativeMounting;
          slot.parentElement.classList.add('xpa-native-skip');
        } else if (mount.root && !mount.ready && slot.querySelector('article [role="group"]')) {
          mount.drawnAt ??= Date.now();
          const article = slot.querySelector('article');
          const complete = (!slot.hasAttribute('data-xpa-expects-avatar') || article.querySelector('img[src*="/profile_images/"], img[src*="/default_profile_images/"]'))
            && (!slot.hasAttribute('data-xpa-expects-media') || article.querySelector('img[src*="pbs.twimg.com/media/"]'))
            && (!slot.hasAttribute('data-xpa-expects-card') || renderedCardImage(article))
            && (slot.dataset.xpaNativeFeed !== 'reposts' || repostContext(article));
          if (complete || Date.now() - mount.drawnAt > 2500) {
            if (!complete) debug('shown without every image/line', slot);
            mount.ready = true;
            slot.parentElement.classList.add('xpa-native-ready');
            slot.removeAttribute('aria-hidden');
          }
        }
      }
      const route = profileRoute(pageWindow.location.pathname);
      const key = route?.[1]?.toLowerCase();
      // A post opened from All keeps the profile's rows and data: Back shows them again as they were.
      if (key && profile !== key) {
        runtimes.clear();
        queries.clear();
        for (const hold of retained) hold?.dispose?.();
        retained = [];
        fetching.clear();
        profile = key;
      }
      if (!key || !doc.getElementById('xpa-profile')) return;
      const url = nativeTimelineBundle(pageWindow);
      if (!url) return;
      const feed = route[2] === 'reposts' ? 'reposts' : !route[2] ? 'posts' : null;
      if (feed && !runtimes.has(feed)) {
        const runtime = findRuntime(profile, feed);
        if (runtime) runtimes.set(feed, runtime);
      }
      if (feed && !queries.has(feed)) {
        const query = findQuery(profile, feed);
        if (query) {
          queries.set(feed, query);
          pageWindow.postMessage({ type: 'xplus:inline-query', feed }, pageWindow.location.origin);
        }
      }
      // All shows rows strictly in order, so draw them in order from the first one not drawn yet,
      // wherever it is on the page (after Back it can be far below the screen). Rows below a
      // loading row are laid out at zero height, so several load at once; a cap keeps a long
      // list from starting dozens of X renders together.
      const slots = [...doc.querySelectorAll('#xpa-profile [data-xpa-native-event]')]
        .filter(slot => !mounts.has(slot) && !slot.parentElement.classList.contains('xpa-native-skip')
          && slot.parentElement.getClientRects().length);
      if (!slots.length) return;
      let loading = [...mounts.values()].filter(mount => mount.root !== null && !mount.ready).length;
      const idsByFeed = new Map();
      for (const slot of slots) {
        if (loading >= 12) break;
        const name = slot.dataset.xpaNativeFeed;
        const available = runtimes.get(name) ?? runtimes.get('posts') ?? runtimes.get('reposts');
        if (!available || slot.dataset.xpaNativeProfile !== profile) continue;
        if (!idsByFeed.has(name)) {
          const operation = name === 'reposts' ? 'UserRepostsTimeline' : 'UserOriginalsTimeline';
          idsByFeed.set(name, available.environment.getStore().getSource().getRecordIDs()
            .filter(id => id.startsWith('client:urt:server:TimelineTimelineEntry:' + operation)
              || id.startsWith('client:urt:server:TimelineModuleItem:' + operation)));
        }
        const item = findItem(available, slot, idsByFeed.get(name));
        if (!item) {
          if (!slot.dataset.xpaNativeFirstTry) debug('no X record', slot);
          slot.dataset.xpaNativeFirstTry ??= String(Date.now());
          if (Date.now() - Number(slot.dataset.xpaNativeFirstTry) > 6000) slot.parentElement.classList.add('xpa-native-skip');
          continue;
        }
        const mount = { until: Date.now() + 10000 };
        loading++;
        mounts.set(slot, mount);
        slot.dataset.xpaNativeMounting = '1';
        imports ??= import(url).then(module => ({ react: module.ip(), dom: module.uf() }));
        imports.then(({ react, dom }) => {
          if (!slot.isConnected || mount.root === null) return;
          mount.root = dom.createRoot(slot, { onUncaughtError: error => { mount.error = String(error?.message ?? error).slice(0, 200); } });
          let tree = react.createElement(available.component, { ...available.props, item });
          tree = react.createElement(react.Suspense, { fallback: null }, tree);
          for (const [context, value] of available.providers) tree = react.createElement(context, { value }, tree);
          mount.root.render(tree);
        }).catch(error => { mount.error = 'import: ' + String(error?.message ?? error).slice(0, 200); });
      }
    }

    pageWindow.setInterval(() => {
      try { poll(); } catch { /* A change inside X keeps the regular rows available. */ }
    }, 350);
  }

  function readRelayFeed(doc, feed, screenName, seenCursors) {
    const operation = feed === 'posts' ? 'UserOriginalsTimeline' : 'UserRepostsTimeline';
    const start = doc?.querySelector?.('[id^="urt:profile:"], [id^="urt:reposts:"]')
      || doc?.querySelector?.('article:not(#xpa-profile article), main') || doc?.body;
    if (!start) return [];
    const fiberKey = Object.keys(start).find(k => k.startsWith('__reactFiber'));
    if (!fiberKey) return [];
    let source = null;
    for (let fiber = start[fiberKey]; fiber; fiber = fiber.return) {
      const env = fiber.memoizedProps?.value?.environment ?? fiber.memoizedProps?.environment;
      if (env && typeof env.getStore === 'function') {
        source = env.getStore().getSource();
        break;
      }
    }
    if (!source) return [];

    const deref = value => {
      if (!value) return null;
      if (typeof value === 'string') return source.get(value) ?? null;
      if (typeof value === 'object' && typeof value.__ref === 'string') return source.get(value.__ref) ?? null;
      return value;
    };
    const derefList = value => Array.isArray(value?.__refs)
      ? value.__refs.map(id => source.get(id)).filter(Boolean)
      : Array.isArray(value) ? value.map(deref).filter(Boolean) : [];
    const unwrapTweet = ref => {
      const node = deref(ref);
      return node?.tweet ? deref(node.tweet) : node;
    };

    function verifiedKind(author) {
      const ver = deref(author?.verification);
      const type = ver?.verified_type ?? deref(author?.legacy)?.verified_type;
      if (type === 'Business') return 'business';
      if (type === 'Government') return 'government';
      if (ver?.is_blue_verified || author?.is_blue_verified) return 'blue';
      return null;
    }

    function extractMedia(tweet, legacy) {
      const photos = [];
      for (const item of derefList(tweet.media_entities2)) {
        const info = deref(item?.media_info);
        const url = info?.original_img_url ?? deref(info?.preview_image)?.url ?? item?.media_url_https;
        if (typeof url === 'string') {
          const kind = info?.__typename ?? item?.type ?? '';
          photos.push({ url, isVideo: /video|gif/i.test(kind) });
        }
      }
      if (!photos.length) {
        for (const item of derefList(deref(legacy?.extended_entities)?.media)) {
          if (typeof item?.media_url_https === 'string') {
            photos.push({ url: item.media_url_https, isVideo: item.type === 'video' || item.type === 'animated_gif' });
          }
        }
      }
      return photos.slice(0, 4);
    }

    function extractCard(tweet) {
      const cardLegacy = deref(deref(tweet.card)?.legacy);
      if (!cardLegacy) return null;
      const bindings = derefList(cardLegacy.binding_values);
      if (!bindings.length) return null;
      const str = key => {
        const match = bindings.find(b => b?.key === key);
        const val = deref(match?.value)?.string_value;
        return typeof val === 'string' && val.trim() ? val.trim() : '';
      };
      let image;
      for (const key of ['photo_image_full_size_large', 'summary_photo_image_large', 'thumbnail_image_large', 'summary_photo_image', 'thumbnail_image', 'photo_image_full_size', 'player_image']) {
        const match = bindings.find(b => b?.key === key);
        const url = deref(deref(match?.value)?.image_value)?.url;
        if (typeof url === 'string') { image = url; break; }
      }
      const url = str('card_url') || cardLegacy.url || '';
      const title = str('title');
      let domain = str('vanity_url') || str('domain');
      if (!domain && /^https?:\/\//i.test(url)) {
        try {
          const host = new URL(url).hostname.replace(/^www\./i, '');
          if (host !== 't.co') domain = host;
        } catch {}
      }
      if (!image && !title) return null;
      return { url, title, domain, image };
    }

    function extractUrls(tweet, legacy) {
      const out = [];
      const list = derefList(tweet.url_entities);
      const fallback = derefList(deref(legacy?.entities)?.urls);
      for (const u of list.length ? list : fallback) {
        const shortUrl = u?.url;
        const expanded = u?.expanded_url ?? u?.url;
        const display = u?.display_url ?? expanded;
        if (typeof shortUrl === 'string') out.push({ url: shortUrl, display: display || shortUrl, expanded: expanded || shortUrl });
      }
      return out;
    }

    function extractQuote(tweet) {
      const quoted = unwrapTweet(deref(tweet.quoted_tweet_results ?? tweet.quoted_status_result)?.result);
      if (!quoted) return null;
      const qDetails = deref(quoted.details);
      const qLegacy = deref(quoted.legacy);
      const qAuthor = deref(deref(deref(quoted.core)?.user_results)?.result);
      const qAuthorCore = deref(qAuthor?.core);
      const qAuthorLegacy = deref(qAuthor?.legacy);
      const handle = qAuthorCore?.screen_name ?? qAuthorLegacy?.screen_name;
      const postId = quoted.rest_id ?? qLegacy?.id_str;
      if (!/^[A-Za-z0-9_]{1,15}$/.test(handle ?? '') || !/^\d+$/.test(postId ?? '')) return null;
      const time = Number(qDetails?.created_at_ms ?? Date.parse(qLegacy?.created_at));
      const note = deref(deref(deref(quoted.note_tweet)?.note_tweet_results)?.result);
      const qPhotos = extractMedia(quoted, qLegacy);
      return {
        postId,
        handle,
        name: qAuthorCore?.name ?? qAuthorLegacy?.name ?? handle,
        avatar: deref(qAuthor?.avatar)?.image_url || qAuthorLegacy?.profile_image_url_https,
        squareAvatar: qAuthor?.profile_image_shape === 'Square',
        verified: verifiedKind(qAuthor),
        time: Number.isSafeInteger(time) && time > 0 ? time : null,
        text: note?.text ?? qDetails?.full_text ?? qLegacy?.full_text ?? '',
        media: qPhotos[0]?.url,
      };
    }

    const ids = typeof source.getRecordIDs === 'function'
      ? source.getRecordIDs()
      : Object.keys(source.toJSON?.() || {});
    const prefix = 'urt:server:TimelineTimeline:' + operation + '{';
    const pages = [];

    for (const id of ids) {
      if (!id.startsWith(prefix)) continue;
      const openBrace = id.indexOf('{');
      const closeBrace = id.lastIndexOf('}');
      if (openBrace < 0 || closeBrace < 0) continue;
      let vars;
      try {
        vars = JSON.parse(id.slice(openBrace, closeBrace + 1));
      } catch {
        continue;
      }
      if (vars.sortByMostLiked || (vars.screenName ?? '').toLowerCase() !== screenName.toLowerCase()) continue;
      const cursor = vars.cursor || null;
      const cursorKey = cursor ?? '__initial__';
      if (seenCursors?.has(cursorKey)) continue;

      const timeline = source.get(id);
      const instructions = derefList(timeline?.instructions);
      if (!instructions.length) continue;

      let bottom = null;
      let done = false;
      let oldest = null;
      const entries = [];

      for (const instruction of instructions) {
        const kind = instruction.__typename ?? instruction.type;
        if (kind === 'TimelineTerminateTimeline' && /bottom/i.test(instruction.direction)) done = true;
        const batch = kind === 'TimelineAddEntries' ? derefList(instruction.entries)
          : kind === 'TimelineReplaceEntry' ? [deref(instruction.entry)].filter(Boolean) : [];
        for (const entry of batch) {
          const entryId = entry.entry_id ?? entry.entryId ?? '';
          const content = deref(entry.content);
          if (!content) continue;
          if (/^bottom$/i.test(content.cursor_type ?? content.cursorType)) bottom = content.value ?? null;
          const itemContent = deref(content.content ?? content.itemContent);
          if (!itemContent || /^promoted-/i.test(entryId) || itemContent.promotedMetadata || itemContent.promoted_metadata) continue;
          const tweetResults = deref(itemContent.tweet_results);
          const result = unwrapTweet(tweetResults?.result);
          if (!result) continue;
          const details = deref(result.details);
          const legacy = deref(result.legacy);
          const time = Number(details?.created_at_ms ?? Date.parse(legacy?.created_at));
          const eventId = result.rest_id ?? entryId.match(/^tweet-(\d+)$/)?.[1];
          if (typeof eventId !== 'string' || !/^\d+$/.test(eventId) || !Number.isSafeInteger(time) || time <= 0) continue;
          oldest = oldest === null ? time : Math.min(oldest, time);

          const retweeted = feed === 'reposts'
            ? deref(legacy?.retweeted_status_results ?? result.retweeted_status_results)
            : null;
          const original = feed === 'reposts' ? unwrapTweet(retweeted?.result) : result;
          if (!original) continue;
          const origDetails = deref(original.details);
          const origLegacy = deref(original.legacy);
          const origCore = deref(original.core);
          const userResults = deref(origCore?.user_results);
          const author = deref(userResults?.result);
          const authorCore = deref(author?.core);
          const authorLegacy = deref(author?.legacy);
          const handle = authorCore?.screen_name ?? authorLegacy?.screen_name;
          const name = authorCore?.name ?? authorLegacy?.name;
          const postId = original.rest_id ?? origLegacy?.id_str;
          if (!/^[A-Za-z0-9_]{1,15}$/.test(handle ?? '') || !/^\d+$/.test(postId ?? '')) continue;

          const postTimeRaw = Number(origDetails?.created_at_ms ?? Date.parse(origLegacy?.created_at));
          const postTime = Number.isSafeInteger(postTimeRaw) && postTimeRaw > 0 ? postTimeRaw : time;
          const noteTweet = deref(deref(deref(original.note_tweet)?.note_tweet_results)?.result);
          const text = noteTweet?.text ?? origDetails?.full_text ?? origLegacy?.full_text ?? '';
          const displayRange = noteTweet?.text ? null : (origDetails?.display_text_range ?? origLegacy?.display_text_range ?? null);
          const avatar = deref(author?.avatar)?.image_url || authorLegacy?.profile_image_url_https;
          const actor = deref(deref(deref(result.core)?.user_results)?.result);
          const repostedBy = deref(actor?.core)?.name ?? deref(actor?.legacy)?.name;
          const photos = extractMedia(original, origLegacy);
          const card = photos.length ? null : extractCard(original);
          const media = photos[0]?.url ?? card?.image;
          const urls = extractUrls(original, origLegacy);
          const quote = extractQuote(original);
          const counts = deref(original.counts) ?? origLegacy ?? {};
          const viewsRaw = Number(deref(original.views)?.count);
          entries.push({
            eventId, time, postTime, postId, handle, name: name ?? handle,
            avatar, repostedBy, squareAvatar: author?.profile_image_shape === 'Square', verified: verifiedKind(author),
            text, displayRange, urls, photos, card, quote, media,
            counts: [counts.reply_count, counts.retweet_count, counts.favorite_count, Number.isFinite(viewsRaw) ? viewsRaw : null],
          });
        }
      }

      seenCursors?.add(cursorKey);
      pages.push({ cursor, knownCursor: true, entries, oldest, bottom, done });
    }
    return pages;
  }

  function unpack(result) {
    return result?.tweet ?? result;
  }

  function verifiedKind(author) {
    const type = author?.verification?.verified_type ?? author?.legacy?.verified_type;
    if (type === 'Business') return 'business';
    if (type === 'Government') return 'government';
    if (author?.verification?.is_blue_verified || author?.is_blue_verified) return 'blue';
    return null;
  }

  function extractCard(original) {
    const values = original?.card?.legacy?.binding_values;
    if (!Array.isArray(values)) return null;
    const str = key => {
      const val = values.find(entry => entry?.key === key)?.value?.string_value;
      return typeof val === 'string' && val.trim() ? val.trim() : '';
    };
    let image;
    for (const key of ['photo_image_full_size_large', 'summary_photo_image_large', 'thumbnail_image_large', 'summary_photo_image', 'thumbnail_image', 'photo_image_full_size', 'player_image']) {
      const match = values.find(entry => entry?.key === key && typeof entry?.value?.image_value?.url === 'string');
      if (match) { image = match.value.image_value.url; break; }
    }
    const url = str('card_url') || original?.card?.legacy?.url || '';
    const title = str('title');
    let domain = str('vanity_url') || str('domain');
    if (!domain && /^https?:\/\//i.test(url)) {
      try {
        const host = new URL(url).hostname.replace(/^www\./i, '');
        if (host !== 't.co') domain = host;
      } catch {}
    }
    if (!image && !title) return null;
    return { url, title, domain, image };
  }

  function extractPhotos(original) {
    const photos = [];
    for (const item of original.media_entities2 ?? []) {
      const url = item?.media_info?.original_img_url ?? item?.media_info?.preview_image?.url ?? item?.media_url_https;
      if (typeof url === 'string') {
        photos.push({ url, isVideo: /video|gif/i.test(item?.media_info?.__typename ?? item?.type ?? '') });
      }
    }
    if (!photos.length) {
      for (const item of original.legacy?.extended_entities?.media ?? []) {
        if (typeof item?.media_url_https === 'string') {
          photos.push({ url: item.media_url_https, isVideo: item.type === 'video' || item.type === 'animated_gif' });
        }
      }
    }
    return photos.slice(0, 4);
  }

  function extractQuote(original) {
    const quoted = unpack((original.quoted_tweet_results ?? original.quoted_status_result)?.result);
    if (!quoted) return null;
    const author = quoted.core?.user_results?.result;
    const handle = author?.core?.screen_name ?? author?.legacy?.screen_name;
    const postId = quoted.rest_id ?? quoted.legacy?.id_str;
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle ?? '') || !/^\d+$/.test(postId ?? '')) return null;
    const time = Number(quoted.details?.created_at_ms ?? Date.parse(quoted.legacy?.created_at));
    const qPhotos = extractPhotos(quoted);
    return {
      postId, handle,
      name: author?.core?.name ?? author?.legacy?.name ?? handle,
      avatar: author?.avatar?.image_url || author?.legacy?.profile_image_url_https,
      squareAvatar: author?.profile_image_shape === 'Square',
      verified: verifiedKind(author),
      time: Number.isSafeInteger(time) && time > 0 ? time : null,
      text: quoted.note_tweet?.note_tweet_results?.result?.text ?? quoted.details?.full_text ?? quoted.legacy?.full_text ?? '',
      media: qPhotos[0]?.url,
    };
  }

  function tweetItemData(entryId, itemContent, feed) {
    if (/^promoted-/i.test(entryId) || itemContent?.promotedMetadata || itemContent?.promoted_metadata) return null;
    const result = unpack(itemContent?.tweet_results?.result);
    if (!result) return null;
    const time = Number(result.details?.created_at_ms ?? Date.parse(result.legacy?.created_at));
    const eventId = result.rest_id ?? result.legacy?.id_str ?? entryId.match(/^tweet-(\d+)$/)?.[1];
    const rtResult = result.legacy?.retweeted_status_results?.result
      ?? result.legacy?.retweeted_status_result?.result
      ?? result.retweeted_status_results?.result
      ?? result.retweeted_status_result?.result;
    const validId = typeof eventId === 'string' && /^\d+$/.test(eventId);
    // Even an unavailable original can extend the scanned time range.
    if (!validId || !Number.isSafeInteger(time) || time <= 0) return null;
    // On classic X, if UserTweets ever includes a retweet, let the reposts feed own it.
    if (feed === 'posts' && rtResult) return { time };
    const original = feed === 'reposts' ? unpack(rtResult) : result;
    const author = original?.core?.user_results?.result;
    const handle = author?.core?.screen_name ?? author?.legacy?.screen_name;
    const name = author?.core?.name ?? author?.legacy?.name;
    const postId = original?.rest_id ?? original?.legacy?.id_str;
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle ?? '') || !/^\d+$/.test(postId ?? '')) return { time };
    const postTimeRaw = Number(original.details?.created_at_ms ?? Date.parse(original.legacy?.created_at));
    const postTime = Number.isSafeInteger(postTimeRaw) && postTimeRaw > 0 ? postTimeRaw : time;
    const photos = extractPhotos(original);
    const card = photos.length ? null : extractCard(original);
    const media = photos[0]?.url ?? card?.image;
    const noteText = original.note_tweet?.note_tweet_results?.result?.text;
    const urls = (original.url_entities ?? original.legacy?.entities?.urls ?? [])
      .filter(u => typeof u?.url === 'string')
      .map(u => ({ url: u.url, display: u.display_url || u.expanded_url || u.url, expanded: u.expanded_url || u.url }));
    const counts = original.counts ?? original.legacy ?? {};
    const viewsRaw = Number(original.views?.count);
    return {
      eventId, time, postTime, postId, handle, name: name ?? handle,
      avatar: author.avatar?.image_url || author.legacy?.profile_image_url_https,
      repostedBy: feed === 'reposts' ? (result.core?.user_results?.result?.core?.name ?? result.core?.user_results?.result?.legacy?.name) : undefined,
      squareAvatar: author?.profile_image_shape === 'Square',
      verified: verifiedKind(author),
      text: noteText ?? original.details?.full_text ?? original.legacy?.full_text ?? '',
      displayRange: noteText ? null : (original.details?.display_text_range ?? original.legacy?.display_text_range ?? null),
      urls, photos, card, quote: extractQuote(original), media,
      counts: [counts.reply_count, counts.retweet_count, counts.favorite_count, Number.isFinite(viewsRaw) ? viewsRaw : null],
    };
  }

  function entryItems(entry, feed) {
    const entryId = entry.entry_id ?? entry.entryId ?? '';
    const direct = entry.content?.content ?? entry.content?.itemContent;
    if (direct) {
      const item = tweetItemData(entryId, direct, feed);
      return item ? [item] : [];
    }
    if (Array.isArray(entry.content?.items)) {
      const out = [];
      for (const sub of entry.content.items) {
        const subId = sub?.entryId ?? sub?.entry_id ?? entryId;
        const item = tweetItemData(subId, sub?.item?.itemContent ?? sub?.item?.content, feed);
        if (item) out.push(item);
      }
      return out;
    }
    return [];
  }

  function findInstructions(payload, feed) {
    const timelineKey = feed === 'posts' ? 'profile_user_originals_timeline' : 'profile_user_reposts_timeline';
    const data = payload?.data;
    if (!data || typeof data !== 'object') return null;
    const direct = data.user_result_by_screen_name?.result?.[timelineKey]?.timeline?.instructions
      ?? data.user?.result?.[timelineKey]?.timeline?.instructions
      ?? data.user?.result?.timeline_v2?.timeline?.instructions
      ?? data.user?.result?.timeline?.timeline?.instructions;
    if (Array.isArray(direct)) return direct;
    const stack = [data.user_result_by_screen_name?.result, data.user?.result, data];
    const visited = new Set();
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node.instructions) && node.instructions.some(i =>
        /Timeline(?:AddEntries|ReplaceEntry|TerminateTimeline|ClearCache)/i.test(i?.__typename ?? i?.type ?? ''))) {
        return node.instructions;
      }
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object' && !Array.isArray(val)) stack.push(val);
      }
    }
    return null;
  }

  function readPage(payload, feed) {
    const instructions = findInstructions(payload, feed);
    if (!Array.isArray(instructions)) return null;
    let bottom = null;
    let done = false;
    let oldest = null;
    const entries = [];
    for (const instruction of instructions) {
      const kind = instruction.__typename ?? instruction.type;
      if (kind === 'TimelineTerminateTimeline' && /bottom/i.test(instruction.direction)) done = true;
      const batch = kind === 'TimelineAddEntries' ? instruction.entries
        : kind === 'TimelineReplaceEntry' ? [instruction.entry] : [];
      for (const entry of batch ?? []) {
        if (!entry) continue;
        if (/^bottom$/i.test(entry.content?.cursor_type ?? entry.content?.cursorType)) bottom = entry.content.value ?? null;
        for (const item of entryItems(entry, feed)) {
          oldest = oldest === null ? item.time : Math.min(oldest, item.time);
          if (item.postId) entries.push(item);
        }
      }
    }
    return { entries, oldest, bottom, done };
  }

  function runProfileReader(pageWindow) {
    const topLevel = pageWindow === pageWindow.parent;
    const route = profileRoute(pageWindow.location.pathname);
    const frameFeed = topLevel ? null : new URLSearchParams(pageWindow.location.search).get('xplus-feed')
      || (typeof pageWindow.name === 'string' && pageWindow.name.startsWith('xplus-feed:') ? pageWindow.name.slice(11) : null);
    if (!topLevel) {
      if (!route || (route[2] && route[2] !== 'reposts') || frameFeed !== (route[2] ? 'reposts' : 'posts')) return true;
      try {
        if (pageWindow.parent.location.origin !== pageWindow.location.origin) return true;
      } catch {
        return true;
      }
    }

    const seenCursors = new Set();
    const seenOps = new Set();
    const captured = new Map();
    let capturedHandle, inlineSession;

    function sendDiag() {
      try {
        pageWindow.parent.postMessage({ type: 'xplus:profile-diag', feed: frameFeed, ops: [...seenOps] }, pageWindow.location.origin);
      } catch {}
    }

    function requestInfo(address) {
      try {
        const url = new URL(address, pageWindow.location.href);
        if (!/^https:\/\/(?:api\.)?(?:x|twitter)\.com$/.test(url.origin)) return null;
        const opMatch = url.pathname.match(/\/graphql\/[^/]+\/([^/?#]+)$/);
        if (!opMatch) return null;
        const op = opMatch[1];
        if (!topLevel && !seenOps.has(op) && seenOps.size < 20) {
          seenOps.add(op);
          sendDiag();
        }
        const requestedProfile = (topLevel ? profileRoute(pageWindow.location.pathname) : route)?.[1]?.toLowerCase();
        if (!requestedProfile) return null;
        const variables = JSON.parse(url.searchParams.get('variables') || '{}');
        if (variables.sortByMostLiked) return null;
        if (variables.screenName && variables.screenName.toLowerCase() !== requestedProfile) return null;
        // Classic X web app (/i/api/graphql/<id>/UserTweets, UserReposts*, etc., keyed by userId)
        const excluded = /Replies|Media|Likes|Highlights|Articles|Home|Search|Notification|Conversation|TweetDetail|WhoToFollow|UserBy|Viewer|Badge|Sports|Video|Bookmark|List|Sidebar|Explore|Trend|Subscribe|SuperFollow|ProfileSpotlights/i;
        if (excluded.test(op)) return null;
        const repost = /Repost|Retweet/i.test(op) && /User|Profile|Timeline/i.test(op);
        const feed = repost ? 'reposts' : /^(?:UserTweets|UserOriginals|UserPosts|ProfilePosts)/i.test(op) ? 'posts' : null;
        if (!feed || (!topLevel && feed !== frameFeed)) return null;
        return { feed, profile: requestedProfile, cursor: variables.cursor || null,
          knownCursor: url.searchParams.has('variables'), nativeSession: inlineSession?.token };
      } catch {
        return null;
      }
    }

    function emitFrame(page) {
      const key = page.knownCursor ? (page.cursor ?? '__initial__') : null;
      if (key && seenCursors.has(key)) return;
      if (key) seenCursors.add(key);
      pageWindow.parent.postMessage({ type: 'xplus:profile-page', feed: frameFeed, ...page }, pageWindow.location.origin);
    }

    function report(request, payload) {
      if (!request) return;
      const page = readPage(payload, request.feed);
      if (!page) return;
      if (!topLevel) {
        emitFrame({ ...request, ...page });
        return;
      }
      const currentHandle = profileRoute(pageWindow.location.pathname)?.[1]?.toLowerCase();
      if (request.profile !== currentHandle) return;
      const user = payload?.data?.user?.result ?? payload?.data?.user_result_by_screen_name?.result;
      const handle = user?.core?.screen_name ?? user?.legacy?.screen_name;
      if (handle && handle.toLowerCase() !== currentHandle) return;
      if (capturedHandle !== currentHandle) {
        captured.clear();
        capturedHandle = currentHandle;
      }
      captured.set(request.feed + ':' + (request.cursor ?? ''), { ...request, ...page });
      if (captured.size > 80) {
        for (const [key, record] of captured) {
          if (record.cursor) { captured.delete(key); break; }
        }
      }
    }

    function pollRelay() {
      try {
        for (const page of readRelayFeed(pageWindow.document, frameFeed, route[1])) emitFrame(page);
      } catch {}
    }

    function publishInline(event) {
      const request = event.data;
      const origin = pageWindow.location.origin;
      if (event.source !== pageWindow || event.origin !== origin || request?.type !== 'xplus:read-inline'
        || !/^[a-f0-9-]{36}$/.test(request.session ?? '')) return;
      const handle = profileRoute(pageWindow.location.pathname)?.[1]?.toLowerCase();
      if (!handle || handle !== request.profile) return;
      if (inlineSession?.token !== request.session || inlineSession.profile !== handle) {
        inlineSession = { token: request.session, profile: handle, sent: new Map() };
      }
      const pages = new Map(capturedHandle === handle ? captured : []);
      for (const feed of ['posts', 'reposts']) {
        try {
          for (const page of readRelayFeed(pageWindow.document, feed, handle)) {
            const key = feed + ':' + (page.cursor ?? '');
            if (!pages.has(key)) pages.set(key, { feed, ...page });
          }
        } catch {}
      }
      for (const [key, page] of pages) {
        const revision = JSON.stringify([page.bottom, page.oldest, page.done, page.entries.length]);
        if (inlineSession.sent.get(key) === revision) continue;
        inlineSession.sent.set(key, revision);
        pageWindow.postMessage({ ...page, type: 'xplus:inline-page', session: request.session, profile: handle }, origin);
      }
    }

    const nativeFetch = pageWindow.fetch;
    if (typeof nativeFetch === 'function') {
      pageWindow.fetch = function (...args) {
        const argUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? args[0]?.href);
        const request = argUrl ? requestInfo(argUrl) : null;
        const pending = nativeFetch.apply(this, args);
        pending.then(response => {
          if (request && response?.ok) {
            response.clone().json().then(payload => report(request, payload)).catch(() => {});
          }
        }).catch(() => {});
        return pending;
      };
    }

    const xhrRequests = new WeakMap();
    const xhrOpen = pageWindow.XMLHttpRequest?.prototype?.open;
    if (typeof xhrOpen === 'function') {
      pageWindow.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        const result = xhrOpen.call(this, method, url, ...rest);
        const address = typeof url === 'string' ? url : url?.href;
        xhrRequests.set(this, address ? requestInfo(address) : null);
        return result;
      };
    }
    const send = pageWindow.XMLHttpRequest?.prototype?.send;
    if (typeof send === 'function') {
      pageWindow.XMLHttpRequest.prototype.send = function (...args) {
        const request = xhrRequests.get(this);
        if (request) this.addEventListener('load', () => {
          try {
            if (this.status >= 200 && this.status < 300) {
              const payload = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
              report(request, payload);
            }
          } catch {
            // A failed or non-JSON response stays with X's own page.
          }
        }, { once: true });
        return send.apply(this, args);
      };
    }

    if (topLevel) {
      pageWindow.addEventListener('message', publishInline);
      startNativeTimelineRows(pageWindow);
      return false;
    }
    sendDiag();
    // X's streaming SSR hydrates page 1 directly into Relay without a client fetch.
    pageWindow.addEventListener('DOMContentLoaded', pollRelay, { once: true });
    pageWindow.addEventListener('load', pollRelay, { once: true });
    pageWindow.setInterval(pollRelay, 350);
    return true;
  }
  // @@READER_END@@

  const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (typeof xplusExtensionBuild === 'undefined' && runProfileReader(pageWindow)) return;

  function start() {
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
    /* The thumbnail floats into the post's top-right corner: the name row and text sit beside it
       (so the header buttons end left of it) and longer text flows underneath. */
    .xcm-layout { display: flow-root !important; }
    .xcm-layout > .xcm-text { overflow-wrap: anywhere; }
    .xcm-thumbs { display: flex; flex-wrap: wrap; gap: 5px; margin-block: 6px; }
    .xcm-layout > .xcm-thumbs { float: right; flex-direction: column; margin: 2px 0 4px 12px; }
    .xcm-layout > .xcm-bar { margin-top: 10px !important; }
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
    :where(.xcm-trigger):hover, :where(.xcm-trigger)[aria-expanded="true"] {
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
    #xcm-launch, .xcm-menu { color-scheme: light dark; }
    #xcm-launch[data-xcm-theme="light"], .xcm-menu[data-xcm-theme="light"] { color-scheme: light; }
    #xcm-launch[data-xcm-theme="dark"], .xcm-menu[data-xcm-theme="dark"] { color-scheme: dark; }
    #xcm-launch {
      --xcm-dock-surface: var(--xcm-launch-background, light-dark(#fff, #151515));
      --xcm-dock-ink: var(--xcm-launch-color, light-dark(#0f1419, #e7e9ea));
      position: fixed; right: var(--xcm-launch-right, 16px);
      bottom: var(--xcm-launch-bottom, calc(76px + env(safe-area-inset-bottom, 0px)));
      width: var(--xcm-launch-width, 56px); height: var(--xcm-launch-height, 56px);
      box-sizing: border-box; padding: 0; z-index: 2147483646;
      color: var(--xcm-dock-ink); background: var(--xcm-dock-surface);
      border: 1px solid var(--xcm-launch-border, light-dark(#d7dce0, #383838));
      border-radius: var(--xcm-launch-radius, 16px);
      transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;
    }
    #xcm-launch:hover, #xcm-launch[aria-expanded="true"] {
      background: color-mix(in srgb, var(--xcm-dock-surface), currentColor 8%);
    }
    #xcm-launch[aria-expanded="true"] { border-color: light-dark(#126d63, #73d8c0); }
    #xcm-launch:active { transform: scale(.94); }
    #xcm-launch:focus-visible { outline: 2px solid light-dark(#126d63, #73d8c0); }
    #xcm-launch .xcm-icon { font-size: 23px; }
    #xcm-launch .xcm-icon::after { background: light-dark(#126d63, #73d8c0); }
    .xcm-post-trigger {
      width: 32px; height: 32px; padding: 0; flex: none; align-self: center;
      /* Like X's own header buttons, take no layout height so the name row keeps its size. */
      margin-block: -16px;
      font-size: 15px; color: #71767b;
    }
    .xcm-post-trigger.xcm-push { margin-left: auto; }
    .xcm-post-trigger.xcm-active .xcm-icon::after { background: #5eab84; }

    .xcm-menu {
      --paper: light-dark(#fbfaf7, #171b1d);
      --paper-2: light-dark(#f0f2ef, #23292c);
      --ink: light-dark(#17201f, #eef2f0);
      --soft: light-dark(#505d59, #b2bfba);
      --line: light-dark(#d6deda, #394844);
      --accent: light-dark(#126d63, #73d8c0);
      --accent-bg: light-dark(#dceee8, #24423a);
      position: fixed; z-index: 2147483647; width: min(360px, calc(100vw - 20px));
      max-height: calc(100dvh - 20px); overflow: hidden; box-sizing: border-box;
      display: flex; flex-direction: column; background: var(--paper); color: var(--ink);
      border: 1px solid var(--line); border-radius: 14px;
      box-shadow: 0 10px 32px #0003;
      font: 13px / 1.4 system-ui, sans-serif;
    }
    .xcm-menu-opening { animation: xcm-menu-in 140ms ease-out both; }
    @keyframes xcm-menu-in {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @media (prefers-reduced-motion: reduce) {
      #xcm-launch { transition: none; }
      #xcm-launch:active { transform: none; }
      .xcm-menu-opening { animation: none; }
    }
    .xcm-menu *, .xcm-menu *::before, .xcm-menu *::after { box-sizing: border-box; }
    .xcm-menu:focus { outline: none; }
    .xcm-menu :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .xcm-titlebar {
      display: flex; align-items: center; gap: 10px; justify-content: space-between;
      flex: none; padding: 10px 14px; border-bottom: 1px solid var(--line);
    }
    .xcm-titlebar strong { font-size: 15px; overflow-wrap: anywhere; }
    .xcm-panel { display: flex; flex-direction: column; gap: 10px; padding: 14px; min-height: 0; overflow: auto; }
    .xcm-panel p { margin: 0; color: var(--soft); }
    .xcm-panel label { display: flex; align-items: center; gap: 8px; }
    .xcm-panel input { accent-color: var(--accent); }
    .xcm-panel input[type="checkbox"] { width: 16px; height: 16px; margin: 0; }
    .xcm-panel input[type="range"] { width: 100%; margin: 0; }
    .xcm-size output { margin-left: auto; white-space: nowrap; }
    .xcm-account-form, .xcm-actions, .xcm-account-row { display: flex; align-items: center; gap: 8px; }
    .xcm-account-form input {
      min-width: 0; flex: 1; height: 34px; border: 1px solid var(--line); border-radius: 8px;
      padding: 5px 9px; color: var(--ink); background: var(--paper-2); font: inherit;
    }
    .xcm-accounts {
      display: grid; align-content: start;
      block-size: clamp(7rem, 27dvh, 14rem); min-block-size: 5rem; overflow-y: auto;
      overscroll-behavior-y: contain; scrollbar-gutter: stable;
      border: 1px solid var(--line); border-radius: 10px; background: var(--paper-2);
    }
    .xcm-accounts > p { padding: 12px; }
    .xcm-account-row { justify-content: space-between; padding: 6px; }
    .xcm-account-row + .xcm-account-row { border-top: 1px solid var(--line); }
    .xcm-account-row > .xcm-handle { flex: 1; display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; text-align: left; white-space: nowrap; }
    .xcm-account-row label { gap: 4px; font-size: 12px; white-space: nowrap; }
    .xcm-account-row input[type="checkbox"] { width: 14px; height: 14px; }
    .xcm-count { font-weight: 650; color: var(--ink) !important; }
    .xcm-paused { padding: 6px 8px; background: var(--accent-bg); border-radius: 8px; }
    .xcm-actions { flex-wrap: wrap; }
    .xcm-panel-button {
      display: inline-flex; align-items: center; justify-content: center;
      min-height: 30px; padding: 4px 8px; border: 1px solid transparent; border-radius: 7px;
      background: var(--paper-2); color: var(--ink); font: inherit; cursor: pointer;
    }
    .xcm-primary { background: var(--accent-bg); color: var(--accent); font-weight: 650; }
    .xcm-panel-button:hover { background: color-mix(in srgb, var(--paper-2), currentColor 10%); }
    .xcm-panel-button:active { background: color-mix(in srgb, var(--paper-2), currentColor 16%); }
    .xcm-dismiss { min-height: 26px; min-width: 26px; padding: 0; font-size: 17px; }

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
    const visiblePosts = new Set([...document.querySelectorAll(POST)].filter(post => !post.closest('.xpa-inline-loader') && !post.parentElement?.closest(POST)));
    for (const cell of document.querySelectorAll('[data-testid="cellInnerDiv"]')) {
      if (!cell.closest('.xpa-inline-loader') && !cell.closest(POST) && !cell.querySelector(POST)) visiblePosts.add(cell);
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
    const opening = !menu;
    close();
    menuAnchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    menu = make('div', '', opening ? 'xcm-menu xcm-menu-opening' : 'xcm-menu');
    menu.dataset.xcmTheme = launch.dataset.xcmTheme || '';
    menu.id = 'xcm-menu';
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-labelledby', 'xcm-title');
    menu.tabIndex = -1;
    menu.addEventListener('click', event => event.stopPropagation());
    const bar = make('div', '', 'xcm-titlebar');
    const heading = make('strong', title);
    heading.id = 'xcm-title';
    const dismiss = button('×', () => close(true), 'xcm-panel-button xcm-dismiss');
    dismiss.setAttribute('aria-label', 'Close X Plus');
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
    const alongsideDock = menuAnchor === launch && rect.left >= menu.offsetWidth + gap + gutter;
    const right = rect.right + gap + menu.offsetWidth + gutter <= innerWidth;
    const above = rect.bottom + gap + menu.offsetHeight > innerHeight - gutter;
    const left = alongsideDock ? rect.left - gap - menu.offsetWidth : (right ? rect.right + gap : rect.left);
    const top = alongsideDock ? rect.bottom - menu.offsetHeight : (right ? rect.top
      : above ? rect.top - gap - menu.offsetHeight : rect.bottom + gap);
    menu.style.left = Math.max(gutter, Math.min(left, innerWidth - menu.offsetWidth - gutter)) + 'px';
    menu.style.top = Math.max(gutter, Math.min(top, innerHeight - menu.offsetHeight - gutter)) + 'px';
  }

  function show() {
    position();
    menu?.focus({ preventScroll: true });
  }

  function edit(handle, anchor, fromManager = false, listScrollTop = menu?.querySelector('.xcm-accounts')?.scrollTop ?? 0) {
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
        edit(handle, anchor, fromManager, listScrollTop);
      }, 'xcm-panel-button xcm-primary'),
      button('Normal layout', () => {
        save(handle, { ...current, photo: false, preview: false });
        edit(handle, anchor, fromManager, listScrollTop);
      })
    );
    if (fromManager || anchor === launch) actions.append(button('All accounts', () => manager(anchor, listScrollTop)));
    panel.append(sliderLabel, size, actions);
    show();
  }

  function manager(anchor, listScrollTop = 0) {
    const panel = popup(anchor, 'X Plus');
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
    flags.append(flagsInput, document.createTextNode('Fix flags and missing symbols'));
    panel.append(flags);

    const suggestions = make('label');
    const suggestionsInput = make('input');
    suggestionsInput.type = 'checkbox';
    suggestionsInput.checked = settings.hideSuggestions === true;
    suggestionsInput.onchange = () => {
      settings.hideSuggestions = suggestionsInput.checked;
      GM_setValue(KEY, settings);
      schedule();
    };
    suggestions.append(suggestionsInput, document.createTextNode('Hide "You might like" and "Who to follow"'));
    panel.append(suggestions);

    if (profileAll) {
      const allTab = make('label');
      const allTabInput = make('input');
      allTabInput.type = 'checkbox';
      allTabInput.checked = settings.defaultProfileAll === true;
      allTabInput.onchange = () => {
        settings.defaultProfileAll = allTabInput.checked;
        GM_setValue(KEY, settings);
        schedule();
      };
      allTab.append(allTabInput, document.createTextNode('Open profiles on All tab'));
      panel.append(allTab);
    }

    const handles = Object.keys(settings.accounts).sort();
    const count = make('p', handles.length + (handles.length === 1 ? ' account' : ' accounts'), 'xcm-count');
    count.id = 'xcm-account-count';
    const rows = make('div', '', 'xcm-accounts');
    rows.tabIndex = 0;
    rows.setAttribute('role', 'region');
    rows.setAttribute('aria-labelledby', count.id);
    if (!handles.length) {
      rows.append(make('p', 'No accounts yet. Add one above or use the media icon on a post.'));
    } else {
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
          const nextHandle = (row.nextElementSibling || row.previousElementSibling)?.querySelector('.xcm-handle').textContent;
          manager(anchor, rows.scrollTop);
          const list = menu.querySelector('.xcm-accounts');
          const next = [...list.querySelectorAll('.xcm-handle')].find(control => control.textContent === nextHandle);
          (next || list).focus({ preventScroll: true });
        }, 'xcm-panel-button xcm-dismiss');
        remove.title = 'Remove @' + handle;
        remove.setAttribute('aria-label', 'Remove @' + handle);
        row.append(name, ...toggles, remove);
        rows.append(row);
      }
    }
    panel.append(count, rows);
    rows.scrollTop = listScrollTop;
    show();
  }

  function toggleManager(anchor) {
    if (menuAnchor === anchor) close(true);
    else manager(anchor);
  }

  const launch = trigger('X Plus', toggleManager, 'xcm-floating-trigger');
  launch.id = 'xcm-launch';

  function floatingControls() {
    const controls = [];
    for (const node of document.querySelectorAll('button, [role="button"], a[href], [role="link"]')) {
      if (node.closest('article, nav, [role="dialog"], .xcm-menu, #xcm-launch')) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 32 || rect.height < 32 || rect.width > 100 || rect.height > 100
          || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1
          || innerWidth - rect.right > 80 || innerHeight - rect.bottom > 220) continue;
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden' || style.opacity === '0') continue;
      let container = node;
      while (container && getComputedStyle(container).position !== 'fixed') container = container.parentElement;
      if (!container) continue;

      const names = [node.getAttribute('aria-label'), node.getAttribute('title'),
        node.getAttribute('data-testid'), node.getAttribute('href'),
        container.getAttribute('data-testid')].join(' ');
      const kind = /grok/i.test(names) ? 'grok' : /chat|messages|dmdrawer/i.test(names) ? 'chat' : '';
      if (kind || node.querySelector('svg')) controls.push({ kind, rect, style });
    }
    return controls;
  }

  function surfaceTheme(style) {
    const scheme = style.colorScheme;
    if (scheme === 'light' || scheme === 'dark') return scheme;
    const background = style.backgroundColor.match(/^rgba?\(([^)]+)\)$/);
    if (!background) return '';
    const [r, g, b, alpha = 1] = background[1].split(',').map(Number);
    if (!alpha) return '';
    return (r * .2126 + g * .7152 + b * .0722 < 128) ? 'dark' : 'light';
  }

  function syncTheme(dockStyle) {
    const theme = surfaceTheme(getComputedStyle(document.body))
      || surfaceTheme(getComputedStyle(document.documentElement))
      || (dockStyle ? surfaceTheme(dockStyle) : '');
    if (launch.dataset.xcmTheme !== theme) launch.dataset.xcmTheme = theme;
    if (menu && menu.dataset.xcmTheme !== theme) menu.dataset.xcmTheme = theme;
  }

  function mountLauncher() {
    if (!launch.isConnected) document.body.append(launch);
    const controls = floatingControls();
    const aligned = (a, b) => Math.abs(a.right - b.right) < 8;
    const above = (upper, lower) => aligned(upper.rect, lower.rect)
      && upper.rect.bottom <= lower.rect.top && lower.rect.top - upper.rect.bottom <= 24;
    const namedGrok = controls.find(control => control.kind === 'grok');
    const chat = controls.find(control => control.kind === 'chat') || controls.find(control =>
      !control.kind && (namedGrok ? above(namedGrok, control) : controls.some(upper =>
        !upper.kind && Math.abs(upper.rect.width - control.rect.width) < 8 && above(upper, control))));
    const grok = namedGrok || (chat && controls.find(control => !control.kind && above(control, chat)));
    const anchor = grok || chat;
    syncTheme(anchor?.style);
    if (!anchor) {
      launch.removeAttribute('style');
      return;
    }

    const { rect, style } = anchor;
    const chatGap = grok && chat && aligned(rect, chat.rect) ? chat.rect.top - rect.bottom : 0;
    const gap = chatGap > 0 && chatGap <= 24 ? chatGap : 12;
    launch.style.setProperty('--xcm-launch-right', Math.max(0, innerWidth - rect.right) + 'px');
    launch.style.setProperty('--xcm-launch-bottom', (innerHeight - rect.top + gap) + 'px');
    launch.style.setProperty('--xcm-launch-width', rect.width + 'px');
    launch.style.setProperty('--xcm-launch-height', rect.height + 'px');
    launch.style.setProperty('--xcm-launch-color', style.color);
    launch.style.setProperty('--xcm-launch-radius', style.borderRadius);
    launch.style.setProperty('--xcm-launch-background',
      style.backgroundColor === 'rgba(0, 0, 0, 0)' ? '' : style.backgroundColor);
    launch.style.setProperty('--xcm-launch-border', style.borderTopStyle === 'solid' ? style.borderTopColor : '');
  }

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('X Plus settings', () => {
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
    const cardHref = root?.matches('a[href]')
      ? root.getAttribute('href')
      : root?.querySelector('a[href]')?.getAttribute('href');
    const isAttribution = node => {
      if (!node || node.querySelector('img, video, ' + TEXT + ', ' + AUTHOR + ', ' + QUOTE + ', [role="group"]')) return false;
      const value = node.textContent.trim();
      return /^from\s+\S/i.test(value) && value.length < 80;
    };
    // Both classic and newer X often split a card and its "From site" attribution across sibling nodes.
    const parent = root?.parentElement;
    if (parent && parent !== post
      && !parent.matches(TEXT + ', ' + AUTHOR + ', ' + QUOTE + ', [role="group"]')
      && !parent.querySelector(TEXT + ', ' + AUTHOR + ', ' + QUOTE + ', [role="group"], ' + VIDEO)) {
      const siblings = [...parent.children];
      if (siblings.length > 1 && siblings.every(child =>
        child === root
        || isAttribution(child)
        || (cardHref && child.matches('a[href]') && child.getAttribute('href') === cardHref)
      )) {
        root = parent;
      }
    }
    if (!root || root === post || !post.contains(root)) return null;
    if (root.querySelector(VIDEO + ', button, [role="button"], ' + TEXT + ', ' + QUOTE)) return null;
    const extras = [];
    for (const candidate of [root.nextElementSibling, root.parentElement !== post && root.parentElement?.children.length === 1 ? root.parentElement.nextElementSibling : null]) {
      if (candidate && isAttribution(candidate) && !extras.includes(candidate)) extras.push(candidate);
    }
    const link = root.matches('a[href], [role="link"]') ? root
      : root.querySelector('a[href], [role="link"]');
    if (!link) return null;

    const leaves = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const lines = [];
    while (leaves.nextNode()) {
      const line = leaves.currentNode.textContent.trim();
      if (line) lines.push(line);
    }
    for (const extra of extras) {
      const line = extra.textContent.trim();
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
    return { img, source, root, extras, link, href, title, domain, kind: 'preview' };
  }

  function candidates(post, options, id) {
    if (!options.photo && !options.preview) return [];
    const photos = [];
    const previews = [];
    const cards = new Set();
    const photoLinks = new Set();
    for (const link of post.querySelectorAll('a[href*="/photo/"]')) {
      if (belongsTo(link, post) && path(link).includes('/status/' + id + '/photo/')) photoLinks.add(path(link));
    }
    for (const img of post.querySelectorAll('img')) {
      if (!belongsTo(img, post) || img.closest('.xcm-thumbs, ' + VIDEO)) continue;
      const source = img.currentSrc || img.getAttribute('src');
      if (!source || /profile_images|emoji|profile_banners|tweet_video_thumb|ext_tw_video_thumb|amplify_video_thumb/i.test(source)) continue;
      const { link: photoLink, root: photoRoot } = photoFor(img, post);
      const photoContainer = img.closest('[data-testid="tweetPhoto"]');
      const ownPhoto = photoLink && path(photoLink).includes('/status/' + id + '/photo/');
      const card = img.closest(CARD + ', ' + CARD_MEDIA + ', a[href*="t.co/"]');
      if (options.photo && (ownPhoto || (!photoLink && photoContainer && !card))) {
        photos.push({ img, source, href: ownPhoto ? photoLink.href : source, kind: 'photo', root: ownPhoto ? photoRoot : photoContainer });
      } else if (options.preview) {
        const preview = previewCard(img, source, post);
        if (preview && !cards.has(preview.root)) {
          cards.add(preview.root);
          previews.push(preview);
        }
      }
    }
    // Only compact single-photo posts; leave multi-photo grids intact so thumbnails don't stack vertically.
    return [...(photos.length === 1 && photoLinks.size <= 1 ? photos : []), ...previews];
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
    previous?.bar?.classList.remove('xcm-bar');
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

  function postBody(post, text) {
    // The smallest box holding both the text and the reply/repost/like bar, so the floated
    // thumbnail can sit beside all of it. Falls back to the text's own container.
    const bar = [...post.querySelectorAll('[role="group"]')].find(node => belongsTo(node, post));
    let body = text.parentElement;
    if (bar) {
      while (body && body !== post && !body.contains(bar)) body = body.parentElement;
      if (!body || body === post) body = text.parentElement;
    }
    return body;
  }

  function markBar(state) {
    // Beside a thumbnail, give the reply/repost/like bar the same fixed gap below the text on
    // every post (see .xcm-bar in the styles).
    const { layout, text } = state;
    if (!layout || !text?.isConnected) return;
    let bar = [...layout.querySelectorAll('[role="group"]')].find(node => !node.closest('.xcm-thumbs'));
    while (bar && bar.parentElement !== layout) bar = bar.parentElement;
    if (!bar || bar.contains(text)) return;
    state.bar = bar;
    bar.classList.add('xcm-bar');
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
    const { id } = info;
    const handle = post.closest('[data-xpa-profile]')?.dataset.xpaProfile ?? info.handle;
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
        && (!text || previous.thumbs.parentElement === postBody(post, text))))) {
      markBar(previous);
      return;
    }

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
      for (const extra of item.extras ?? []) {
        if (extra && (!text || !extra.contains(text)) && !extra.contains(control)) targets.add(extra);
      }
      thumbs.append(thumbnail(item));
    }
    if (!targets.size) return;

    if (text) {
      const layout = postBody(post, text);
      const { display, flexDirection } = getComputedStyle(layout);
      if (layout !== post && (display === 'block' || (display === 'flex' && flexDirection === 'column'))) {
        layout.prepend(thumbs); // first, so the name row, text and action bar all sit beside it
        layout.classList.add('xcm-layout');
        text.classList.add('xcm-text');
        next.layout = layout;
      } else {
        text.after(thumbs);
      }
    } else {
      targets.values().next().value.before(thumbs);
    }
    next.thumbs = thumbs;
    next.hidden = targets;
    for (const node of targets) node.classList.add('xcm-hidden');
    markBar(next);
  }

  // Suggestion boxes ("You might like", "Who to follow", "Suggested") hold two or more account
  // rows with Follow buttons and no posts. Headings are translated, so match that shape instead.
  const SUGGESTION_BOXES = 'li, aside section, [role="complementary"]';
  const isAccountButton = node => /@[A-Za-z0-9_]{1,15}$/.test(node.getAttribute('aria-label') || '');

  function hideSuggestions() {
    if (settings.hideSuggestions !== true) {
      for (const node of document.querySelectorAll('[data-xcm-suggest]')) {
        node.classList.remove('xcm-hidden');
        delete node.dataset.xcmSuggest;
      }
      return;
    }
    for (const button of document.querySelectorAll('button[aria-label*="@"]')) {
      if (!isAccountButton(button) || button.closest('article, .xcm-menu, [data-xcm-suggest]')) continue;
      for (let box = button.closest(SUGGESTION_BOXES); box; box = box.parentElement?.closest(SUGGESTION_BOXES)) {
        if (box.querySelector('article')) break;
        if ([...box.querySelectorAll('button[aria-label*="@"]')].filter(isAccountButton).length >= 2) {
          box.classList.add('xcm-hidden');
          box.dataset.xcmSuggest = '1';
          break;
        }
      }
    }
  }

  function installProfileAll(onNavigate) {
    const hash = '#xplus-all';
    const returnKey = 'xplus-all-return';
    const names = ['posts', 'reposts'];
    const renderedSources = new WeakMap();
    const rowItems = new WeakMap();
    let nav, tab, tabRoot, profile, view, dismissed, nativePosts, savedFeed, returningProfile, photoViewer, parked;

    GM_addStyle(`
      [role="tablist"] .xpa-tab { position:relative; display:flex !important; justify-content:center; align-items:center;
        min-block-size:44px; min-inline-size:44px; text-decoration:none; white-space:nowrap;
        visibility:visible !important; opacity:1 !important; }
      [role="tablist"] .xpa-tab:not(:has([data-tab-underline])) { color:var(--xpa-tab-ink, CanvasText) !important; }
      .xpa-tab-label { color:inherit !important; visibility:visible !important; opacity:1 !important; font-weight:600; }
      .xpa-tab::after { content:""; position:absolute; bottom:0; left:50%; width:min(56px, 80%);
        height:4px; border-radius:9999px; transform:translateX(-50%); }
      .xpa-tab[aria-selected="true"]:not(:has([data-tab-underline]))::after { background:#1d9bf0; }
      .xpa-tab[aria-selected="true"] .xpa-tab-label { font-weight:700; }
      [role="tablist"]:has(.xpa-tab[aria-selected="true"]) [role="tab"]:not(.xpa-tab) [data-tab-underline],
      [role="tablist"]:has(.xpa-tab[aria-selected="true"]) [role="tab"]:not(.xpa-tab) div:empty {
        visibility:hidden !important; opacity:0 !important;
      }
      [role="tablist"]:has(.xpa-tab[aria-selected="true"]) [role="tab"]:not(.xpa-tab) {
        opacity:.65 !important; color:var(--x-fg-secondary, inherit) !important; font-weight:500 !important;
      }
      [role="tablist"]:has(.xpa-tab[aria-selected="true"]) [role="tab"]:not(.xpa-tab) span {
        font-weight:500 !important;
      }
      [role="tablist"]:has(.xpa-tab[aria-selected="true"]) [role="tab"]:not(.xpa-tab) svg {
        opacity:0 !important;
      }
      .xpa-native-hidden { display:none !important; }
      .xpa-inline-loader { position:fixed !important; left:0 !important; right:auto !important; bottom:auto !important;
        top:var(--xpa-loader-top, 0px) !important; width:min(100vw,600px) !important; height:auto !important;
        max-height:calc(100dvh - var(--xpa-loader-top, 0px)) !important;
        overflow:clip !important; contain:paint; overflow-anchor:none; opacity:0 !important;
        pointer-events:none !important; z-index:-1 !important; }
      .xpa-loader { position:fixed; inset:0 auto auto 0; width:min(100vw,920px); height:100vh;
        opacity:0; pointer-events:none; border:0; z-index:-1; }
      .xpa-entries { list-style:none; margin:0; padding:0; width:100%; }
      .xpa-cloned { position:relative; width:100%; }
      .xpa-entries > li:has(> .xpa-native-mount) { position:relative; }
      .xpa-awaiting-native:not(.xpa-native-ready) { height:0; }
      .xpa-awaiting-native.xpa-native-skip { display:none; }
      .xpa-native-status { display:none; padding:16px; justify-content:center; }
      .xpa-entries:has(.xpa-awaiting-native:not(.xpa-native-ready):not(.xpa-native-skip)) + .xpa-native-status { display:flex; }
      .xpa-spinner { width:26px; height:26px; box-sizing:border-box; border-radius:50%;
        border:3px solid rgb(29 155 240 / .2); border-top-color:#1d9bf0; animation:xpa-spin .75s linear infinite; }
      @keyframes xpa-spin { to { transform:rotate(360deg); } }
      .xpa-status > .xpa-spinner { display:none; }
      .xpa-status.xpa-loading > .xpa-spinner { display:block; }
      .xpa-entries:has(.xpa-awaiting-native:not(.xpa-native-ready):not(.xpa-native-skip)) ~ .xpa-status > .xpa-spinner { display:none; }
      .xpa-native-mount[aria-hidden="true"] { position:absolute; inset:0 0 auto; opacity:0; pointer-events:none; }
      .xpa-native-ready { padding:0 !important; border:0 !important; }
      .xpa-native-ready > :not(.xpa-native-mount) { display:none !important; }
      .xpa-photo-viewer { position:fixed; inset:0; z-index:2147483647; display:grid; place-items:center;
        background:#000e; color:white; }
      .xpa-photo-viewer img { display:block; width:auto; height:auto; max-width:100vw; max-height:100vh; object-fit:contain; }
      .xpa-photo-close { position:absolute; inset:12px auto auto 12px; width:40px; height:40px; border:0;
        border-radius:50%; background:#272727; color:white; font-size:25px; cursor:pointer; }
      .xpa-status { display:grid; justify-items:center; gap:8px; padding:16px; text-align:center; }
      .xpa-more[hidden] { display:none !important; }
      .xpa-more:not([hidden]) { display:inline-flex !important; align-items:center; justify-content:center;
        min-block-size:40px; padding:6px 16px; border-radius:9999px; cursor:pointer; font:inherit; font-weight:600;
        border:1px solid #1555aa; background:#1555aa !important; color:#fff !important;
        visibility:visible !important; opacity:1 !important; }
      .xpa-more:not([hidden]):hover { background:#114685 !important; }
    `);

    function element(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    }

    function photoSource(address, size) {
      try {
        const url = new URL(address);
        if (url.origin !== 'https://pbs.twimg.com' || !url.pathname.startsWith('/media/')) return null;
        url.pathname = url.pathname.replace(/:(?:thumb|small|medium|large|orig|\d+x\d+)$/, '');
        const extension = url.pathname.match(/\.(jpg|jpeg|png|webp)$/i);
        if (extension) {
          url.pathname = url.pathname.slice(0, -extension[0].length);
          url.searchParams.set('format', extension[1].toLowerCase().replace('jpeg', 'jpg'));
        }
        url.searchParams.set('name', size);
        return url.href;
      } catch {
        return null;
      }
    }

    function image(address, className) {
      if (typeof address !== 'string') return null;
      try {
        const url = new URL(address);
        if (url.origin !== 'https://pbs.twimg.com') return null;
        const picture = element('img', className);
        picture.alt = '';
        picture.loading = 'lazy';
        picture.src = url.href;
        return picture;
      } catch {
        return null;
      }
    }

    function cloneNativePost(li, item, profileKey) {
      const imported = document.importNode(li, true);
      for (const property of ['position', 'top', 'right', 'bottom', 'left', 'inset', 'translate', 'transform']) {
        imported.style.removeProperty(property);
      }
      if (!imported.style.length) imported.removeAttribute('style');
      imported.removeAttribute('id');
      let clone = imported;
      if (imported.tagName !== 'LI') {
        clone = element('li', 'xpa-cloned');
        clone.append(imported);
      } else {
        clone.classList.add('xpa-cloned');
      }
      clone.dataset.xpaHref = '/' + item.handle + '/status/' + item.postId;
      clone.dataset.xpaProfile = profileKey;
      if (item.feed === 'reposts') {
        clone.dataset.xpaRepostedAt = new Date(item.time).toLocaleString();
      }
      for (const el of clone.querySelectorAll('script, noscript')) el.remove();
      for (const img of clone.querySelectorAll('img')) {
        if (img.style.opacity === '0') img.style.opacity = '';
        img.classList.remove('opacity-0');
        const article = img.closest('article');
        if (!article || img.closest(QUOTE)) continue;
        const source = img.getAttribute('src');
        if (/\/profile_images\//.test(source ?? '') || img.closest('[data-testid^="UserAvatar-Container"]')) {
          continue;
        } else if (photoFor(img, article).link || img.closest('[data-testid="tweetPhoto"]')) {
          const full = photoSource(source, 'large');
          if (full) {
            img.removeAttribute('srcset');
            if (img.parentElement?.tagName === 'PICTURE') {
              for (const source of img.parentElement.querySelectorAll('source')) source.remove();
            }
            img.src = full;
          }
        }
      }
      return clone;
    }

    function harvestDom(current, feedName, inlineTimeline) {
      const feed = current.feeds[feedName];
      if (!feed) return false;
      let changed = false;
      try {
        const doc = inlineTimeline ?? feed.frame?.contentDocument;
        if (!doc) return false;
        const rows = doc.querySelectorAll(inlineTimeline
          ? 'li, [data-testid="cellInnerDiv"]'
          : 'main li, [data-testid="primaryColumn"] [data-testid="cellInnerDiv"]');
        for (const li of rows) {
          const article = li.querySelector('article');
          if (!article) continue;
          const previous = inlineTimeline && (state.get(article) ?? state.get(li));
          if (previous) {
            restore(previous);
            previous.control.remove();
            state.delete(article);
            state.delete(li);
          }
          const overlay = li.querySelector('a[aria-hidden="true"][href*="/status/"]');
          const links = [...article.querySelectorAll('a[href*="/status/"]')];
          const timeLink = links.find(a => a.querySelector('time') && !a.closest(QUOTE));
          const link = overlay ?? timeLink ?? links.find(a => !a.closest(QUOTE));
          const match = link?.getAttribute('href')?.match(/\/status\/(\d+)/);
          if (!match) continue;
          const postId = match[1];
          const media = nativeMedia(li);
          const hasActions = !!article.querySelector('[role="group"] [data-testid="reply"], [role="group"] button');
          const complete = hasActions && (feedName !== 'reposts' || !!repostContext(article));
          const avatar = !!article.querySelector('img[src*="/profile_images/"], img[src*="/default_profile_images/"]');
          const card = !!renderedCardImage(article);
          const cached = feed.domCache.get(postId);
          const score = Number(complete) * 30 + Number(avatar) * 10 + Number(card) * 5 + media;
          if (cached && score <= cached.score) continue;
          const snapshot = li.cloneNode(true);
          const snapshotImages = snapshot.querySelectorAll('img');
          for (const [index, img] of [...li.querySelectorAll('img')].entries()) {
            if (img.currentSrc) snapshotImages[index].setAttribute('src', img.currentSrc);
          }
          feed.domCache.set(postId, { node: snapshot, media, complete, avatar, card, score });
          if (feed.domCache.size > 400) feed.domCache.delete(feed.domCache.keys().next().value);
          changed = true;
        }
      } catch {}
      return changed;
    }

    function nativeMedia(row) {
      return [...row.querySelectorAll('img')].filter(img => {
        const source = img.currentSrc || img.getAttribute('src') || '';
        return /^https:\/\//i.test(source) && !/profile_images|profile_banners|emoji/i.test(source);
      }).length;
    }

    function parseSsrPayload(payload, feedName) {
      const page = readPage(payload, feedName);
      return page && { ...page, cursor: null, knownCursor: true };
    }

    function extractSsrTimeline(html, feedName) {
      const timelineKey = feedName === 'posts' ? 'profile_user_originals_timeline' : 'profile_user_reposts_timeline';
      let searchFrom = 0;
      while (searchFrom < html.length) {
        const idx = html.indexOf(timelineKey, searchFrom);
        if (idx < 0) return null;
        searchFrom = idx + timelineKey.length;
        const startMarker = html.lastIndexOf('\\"data\\":{\\"user_result_by_screen_name\\"', idx);
        const quoteStart = startMarker > 0 ? html.lastIndexOf('"', startMarker) : -1;
        if (quoteStart < 0) continue;
        let i = quoteStart + 1;
        while (i < html.length) {
          if (html[i] === '\\') { i += 2; continue; }
          if (html[i] === '"') break;
          i++;
        }
        try {
          const payload = JSON.parse(JSON.parse(html.slice(quoteStart, i + 1)));
          const page = parseSsrPayload(payload, feedName);
          if (page) return page;
        } catch {}
      }
      return null;
    }

    function fetchSsrPage(current, feedName) {
      if (typeof window.fetch !== 'function') return;
      const pathUrl = '/' + current.handle + (feedName === 'reposts' ? '/reposts' : '');
      const feed = current.feeds[feedName];
      window.fetch(pathUrl, { credentials: 'include', headers: { Accept: 'text/html' } })
        .then(r => {
          if (!r?.ok) {
            if (feed) feed.ssrDiag = 'ssr-http-' + (r?.status ?? 'err');
            return '';
          }
          return r.text();
        })
        .then(html => {
          if (!html || view !== current || current.feeds[feedName]?.ready) return;
          const page = extractSsrTimeline(html, feedName);
          if (page) consumePage(current, feedName, { ...page, fromSsr: true });
          else if (feed) feed.ssrDiag = 'ssr-no-timeline';
        })
        .catch(err => {
          if (feed) feed.ssrDiag = 'ssr-' + (err?.name || 'err');
        });
    }

    function singleTabWrapper(node, list) {
      let current = node;
      while (
        current?.parentElement
        && current.parentElement !== list
        && current.parentElement.querySelectorAll('[role="tab"]').length === 1
      ) {
        current = current.parentElement;
      }
      return current;
    }

    function getProfile() {
      const route = profileRoute(location.pathname);
      if (!route) return null;
      const base = '/' + route[1].toLowerCase() + '/';
      for (const list of document.querySelectorAll('main [role="tablist"]')) {
        const links = [...list.querySelectorAll('a[role="tab"][href]')];
        const hasRepostsTab = links.some(link => link.pathname.toLowerCase() === base + 'reposts')
          || (route[2] === 'reposts' && links.some(link => link.pathname.toLowerCase() === base + 'with_replies'));
        if (!hasRepostsTab) continue;
        const firstTab = [...list.querySelectorAll('[role="tab"]')].find(node => node !== tab && !node.classList.contains('xpa-tab'));
        const first = singleTabWrapper(firstTab, list);
        const container = list.closest('[data-testid="primaryColumn"]') ?? list.closest('main');
        const timeline = [...(container?.querySelectorAll('[id^="urt:"]') ?? [])]
            .find(el => !el.closest('#xpa-profile'))?.closest('section:not(#xpa-profile)')
          ?? [...(container?.querySelectorAll('article') ?? [])]
            .find(el => !el.closest('#xpa-profile'))?.closest('section:not(#xpa-profile)')
          ?? [...(container?.querySelectorAll('section:not(#xpa-profile)') ?? [])].find(s => !s.contains(list));
        if (first) return { handle: route[1], key: route[1].toLowerCase(), subtab: route[2], list, first, timeline };
      }
      return null;
    }

    function restoreNative(node, active) {
      if (!node) return;
      node.classList.remove('xpa-native-tab');
      if (node.dataset.xpaHadActive === '1') {
        if (active) node.setAttribute('data-active', '');
        delete node.dataset.xpaHadActive;
      }
      if (node.dataset.xpaHadSelected === '1') {
        if (active) node.setAttribute('aria-selected', 'true');
        delete node.dataset.xpaHadSelected;
      }
    }

    function syncTabColor(first) {
      const native = first.matches('[role="tab"]') ? first : first.querySelector('[role="tab"]');
      if (!native) return;
      const labels = document.createTreeWalker(native, NodeFilter.SHOW_TEXT);
      while (labels.nextNode()) {
        const label = labels.currentNode;
        if (!label.textContent.trim()) continue;
        const color = getComputedStyle(label.parentElement).color;
        if (!color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)') continue;
        if (tab.style.getPropertyValue('--xpa-tab-ink') !== color) tab.style.setProperty('--xpa-tab-ink', color);
        break;
      }
    }

    function selection(active) {
      if (!nav || !tab) return;
      if (!active) {
        const path = location.pathname.toLowerCase().replace(/\/$/, '');
        const native = [...nav.querySelectorAll('[role="tab"]:not(.xpa-tab)')];
        const selected = profileRoute(path)?.[2]
          ? native.find(node => node.pathname?.toLowerCase().replace(/\/$/, '') === path)
          : native[0];
        for (const node of nav.querySelectorAll('.xpa-native-tab')) restoreNative(node, !selected || node === selected);
      } else {
        for (const native of nav.querySelectorAll('[role="tab"]:not(.xpa-tab)')) {
          if (native.getAttribute('aria-selected') === 'true' || native.hasAttribute('data-active')) {
            native.classList.add('xpa-native-tab');
            if (native.hasAttribute('data-active')) {
              native.dataset.xpaHadActive = '1';
              native.removeAttribute('data-active');
            }
            if (native.getAttribute('aria-selected') === 'true') {
              native.dataset.xpaHadSelected = '1';
              native.setAttribute('aria-selected', 'false');
            }
          }
        }
      }
      const value = String(active);
      if (tab.getAttribute('aria-selected') !== value) tab.setAttribute('aria-selected', value);
      if (active) tab.setAttribute('data-active', '');
      else tab.removeAttribute('data-active');
    }

    function dropParked() {
      if (!parked) return;
      parked.keeper?.disconnect();
      parked.timeline.classList.remove('xpa-native-hidden');
      unmaskInlineTimeline(parked);
      parked.panel.remove();
      parked = null;
    }

    function closeView(keep = false) {
      if (!view) return;
      const current = view;
      view = null;
      clearPhotoViewer();
      current.observer?.disconnect();
      window.removeEventListener('scroll', current.onScroll);
      clearInterval(current.timer);
      dropParked();
      for (const feed of Object.values(current.feeds)) feed.frame?.remove();
      if (keep && current.inline && !current.failed) {
        // Like X's own tabs, keep the drawn rows while a post is open, so Back puts them straight
        // back instead of drawing and scrolling the whole list again. Everything stays as it is
        // until X takes the profile off the page (no flash of X's own list), then the rows wait
        // aside, still drawn.
        parked = current;
        const keepAside = () => {
          if (parked !== current || current.panel.isConnected && current.panel.parentElement?.id !== 'xpa-parked'
            && current.timeline.isConnected) return;
          let holder = document.getElementById('xpa-parked');
          if (!holder) {
            holder = element('div');
            holder.id = 'xpa-parked';
            holder.hidden = true;
            holder.setAttribute('aria-hidden', 'true');
            holder.inert = true;
            document.body.append(holder);
          }
          if (current.panel.parentElement !== holder) holder.append(current.panel);
          current.keeper?.disconnect();
          current.keeper = null;
        };
        // Runs before the page side's next check, which would end rows taken off the page.
        current.keeper = new MutationObserver(keepAside);
        current.keeper.observe(document.documentElement, { childList: true, subtree: true });
        return;
      }
      current.timeline.classList.remove('xpa-native-hidden');
      unmaskInlineTimeline(current);
      current.panel.remove();
      selection(false);
    }

    function resume(current, native, snapshot) {
      view = current;
      current.keeper?.disconnect();
      current.keeper = null;
      current.restore = { snapshot, until: Date.now() + 30000 };
      if (current.timeline !== native.timeline) current.timeline.classList.remove('xpa-native-hidden');
      maskInlineTimeline(current, native.timeline);
      if (location.hash !== hash) moveHash(hash, true);
      current.timer = setInterval(() => tick(current), 280);
      window.addEventListener('scroll', current.onScroll, { passive: true });
      if (typeof IntersectionObserver === 'function') {
        current.observer = new IntersectionObserver(list => {
          if (list.some(entry => entry.isIntersecting) && shouldLoadMore(current)) loadMore(current);
        }, { rootMargin: '350px 0px' });
        current.observer.observe(current.footer);
      }
      selection(true);
      render(current);
      restorePosition(current);
      requestAnimationFrame(() => restorePosition(current));
      syncPhotoViewer();
    }

    function unmaskInlineTimeline(current) {
      if (!current.inline) return;
      current.timeline.classList.remove('xpa-inline-loader');
      current.timeline.style.removeProperty('--xpa-loader-top');
      if (current.nativeAriaHidden === null) current.timeline.removeAttribute('aria-hidden');
      else current.timeline.setAttribute('aria-hidden', current.nativeAriaHidden);
      current.timeline.inert = current.nativeInert;
    }

    function maskInlineTimeline(current, timeline) {
      if (current.timeline !== timeline) unmaskInlineTimeline(current);
      current.timeline = timeline;
      if (!timeline.classList.contains('xpa-inline-loader')) {
        current.nativeAriaHidden = timeline.getAttribute('aria-hidden');
        current.nativeInert = timeline.inert;
        timeline.classList.add('xpa-inline-loader');
        timeline.setAttribute('aria-hidden', 'true');
        timeline.inert = true;
      }
      if (current.panel.nextElementSibling !== timeline) timeline.before(current.panel);
    }

    function nativeFeedName() {
      const subtab = profileRoute(location.pathname)?.[2];
      return subtab === 'reposts' ? 'reposts' : subtab ? null : 'posts';
    }

    function advanceNativeList(top, height, viewport, waiting, resweep) {
      const bottom = Math.max(0, height - viewport);
      if (bottom <= 4 || viewport <= 0) return top;
      // Waiting for a page: show X the list end at once. Sweeping a long list row by row took
      // longer than the page timeout, and live rendering no longer needs every row drawn here.
      if (waiting) return bottom;
      // Leave an overlap so the virtualizer mounts the rows between pagination points.
      if (top < bottom - 4) return Math.min(bottom, top + Math.max(1, Math.floor(viewport / 2)));
      if (resweep) return 0;
      return top;
    }

    function missingNativeRow(current, name) {
      return current.visible.some(([key, item]) => item.feed === name
        && current.cards.get(key)?.matches('.xpa-awaiting-native:not(.xpa-native-ready):not(.xpa-native-skip)'));
    }

    function placeInlineTimeline(timeline, offset) {
      // The list row at `offset` sits at the top of the screen; X's window-based virtualizer then
      // renders that part, and fetches the next page once the list end reaches the screen bottom.
      const top = Math.round(-offset) + 'px';
      if (timeline.style.getPropertyValue('--xpa-loader-top') === top) return;
      timeline.style.setProperty('--xpa-loader-top', top);
      pageWindow.dispatchEvent(new pageWindow.Event('scroll'));
    }

    function scrollInlineTimeline(current, name, timeline, waiting) {
      const feed = current.feeds[name];
      const height = Math.max(timeline.scrollHeight, timeline.getBoundingClientRect().height);
      const viewport = innerHeight;
      if (feed.inlineSweep?.timeline !== timeline) {
        feed.inlineSweep = { timeline, height: null };
        feed.inlineOffset = 0;
      }
      const top = feed.inlineOffset ?? 0;
      const resweep = !waiting && top >= height - viewport - 4 && feed.inlineSweep.height !== height
        && missingNativeRow(current, name) && height - viewport > 4 && viewport > 0;
      if (resweep) feed.inlineSweep.height = height;
      const next = advanceNativeList(top, height, viewport, waiting, resweep);
      feed.inlineOffset = next;
      placeInlineTimeline(timeline, next);
      return next !== top;
    }

    function tickInline(current) {
      if (photoViewer) return;
      const needs = Object.entries(current.feeds).filter(([, feed]) => feed.waiting && !feed.done);
      const expired = needs.find(([, feed]) => Date.now() > feed.deadline);
      if (expired) {
        expire(current, expired[1]);
        return;
      }
      const native = getProfile();
      if (!native?.timeline?.isConnected || native.key !== current.key) return;
      maskInlineTimeline(current, native.timeline);
      const name = nativeFeedName();
      if (current.switching) {
        const { previous, at, y } = current.switching;
        if (native.timeline === previous && Date.now() - at < 900) return;
        current.switching = null;
        if (y !== null && Math.abs(scrollY - y) > 1) window.scrollTo(0, y);
      }
      if (name && harvestDom(current, name, native.timeline)) {
        render(current);
        onNavigate?.();
      }
      pageWindow.postMessage({ type: 'xplus:read-inline', profile: current.key, session: current.inline }, location.origin);
      // Pages come from X's own data layer once X Plus has seen that feed's list; only a feed whose
      // list X hasn't shown yet in this tab falls back to showing X its list.
      for (const [kind, feed] of needs) {
        if (feed.noQuery || (!feed.ready && kind === name) || feed.retryAt > Date.now()) continue;
        const cursor = feed.ready ? feed.bottom : null;
        if (feed.requested === (cursor ?? '')) {
          // No answer from X Plus's page side: use the fallback for this feed.
          if (!feed.acked && Date.now() - feed.requestedAt > 1500) feed.noQuery = true;
          continue;
        }
        feed.requested = cursor ?? '';
        feed.requestedAt = Date.now();
        feed.acked = false;
        pageWindow.postMessage({ type: 'xplus:inline-fetch', session: current.inline, profile: current.key, feed: kind, cursor },
          location.origin);
      }
      if (needs.every(([, feed]) => !feed.noQuery)) return;
      const pendingRows = Object.entries(current.feeds).filter(([kind, feed]) => feed.sweptThrough !== feed.oldest && missingNativeRow(current, kind));
      const fallback = needs.filter(([, feed]) => feed.noQuery);
      const target = fallback.find(([kind]) => kind === name) ?? fallback[0] ?? pendingRows.find(([kind]) => kind === name) ?? pendingRows[0];
      if (!target) return;
      const [next, feed] = target;
      if (next === name) {
        if (feed.ready && !scrollInlineTimeline(current, name, native.timeline, feed.waiting) && !feed.waiting) {
          feed.sweptThrough = feed.oldest;
        }
        return;
      }
      const state = history.state;
      current.switching = { previous: native.timeline, at: Date.now(), y: scrollY };
      history.replaceState(state, '', feed.url.pathname + hash);
      pageWindow.dispatchEvent(new pageWindow.PopStateEvent('popstate', { state }));
      selection(true);
    }

    function moveHash(value, replace = false) {
      const url = new URL(location.href);
      url.hash = value;
      history[replace ? 'replaceState' : 'pushState'](history.state, '', url);
    }

    function savePosition(current, markHistory = true) {
      if (!current.visible.length) return;
      const returnId = crypto.randomUUID();
      const anchor = [...current.entries.children].find(card => card.getBoundingClientRect().bottom > 0);
      const url = new URL(location.href);
      url.hash = hash;
      const snapshot = {
        id: returnId, profile: current.key, y: scrollY,
        anchor: anchor?.dataset.xpaRow, offset: anchor?.getBoundingClientRect().top,
        rows: current.visible,
      };
      if (markHistory) history.replaceState({ ...history.state, xpaReturn: returnId }, '', url);
      savedFeed = snapshot;
      try { sessionStorage.setItem(returnKey, JSON.stringify(snapshot)); } catch {}
    }

    function peekPosition() {
      let snapshot = savedFeed;
      try { snapshot ??= JSON.parse(sessionStorage.getItem(returnKey)); } catch {}
      return snapshot;
    }

    function takePosition(current) {
      const snapshot = peekPosition();
      const returning = returningProfile === current.key || pageWindow.performance.getEntriesByType?.('navigation')[0]?.type === 'back_forward';
      if (snapshot?.profile !== current.key || (!returning && snapshot.id !== history.state?.xpaReturn)) return null;
      returningProfile = null;
      savedFeed = null;
      try { sessionStorage.removeItem(returnKey); } catch {}
      return snapshot;
    }

    function restorePosition(current) {
      const restore = current.restore;
      if (!restore || view !== current) return;
      const { snapshot } = restore;
      const anchor = current.cards.get(snapshot.anchor);
      const rect = anchor?.getClientRects().length && anchor.getBoundingClientRect();
      const usable = rect && rect.height > 0 && Number.isFinite(snapshot.offset);
      if (Date.now() > (restore.settledAt ? restore.settledAt + 1400 : restore.until)) {
        current.restore = null;
        return;
      }
      const top = Math.max(0, usable ? scrollY + rect.top - snapshot.offset : snapshot.y);
      if (Number.isFinite(top) && Math.abs(scrollY - top) > 1) window.scrollTo(0, top);
      // Settled only once the row is back in place: rows below it may still be drawing, and until
      // they are the page can be too short to scroll that far.
      if (usable && Math.abs(scrollY - top) <= 1) restore.settledAt ??= Date.now();
      else restore.settledAt = undefined;
    }

    function clearPhotoViewer() {
      if (!photoViewer) return;
      const { overlay, focus, overflow, opened } = photoViewer;
      photoViewer = null;
      overlay.remove();
      document.documentElement.style.overflow = overflow;
      for (const feed of Object.values(view?.feeds ?? {})) {
        if (feed.waiting) feed.deadline += Date.now() - opened;
      }
      if (focus?.isConnected) focus.focus({ preventScroll: true });
    }

    function syncPhotoViewer() {
      const photo = view && history.state?.xpaPhoto;
      const src = photo?.profile === view?.key && photoSource(photo?.src, 'orig');
      if (!src) return clearPhotoViewer();
      if (photoViewer?.src === src) return;
      clearPhotoViewer();
      const overlay = element('div', 'xpa-photo-viewer');
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', 'Post photo');
      overlay.setAttribute('aria-modal', 'true');
      const close = element('button', 'xpa-photo-close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', 'Close photo');
      const picture = image(src);
      picture.loading = 'eager';
      overlay.append(picture, close);
      photoViewer = { overlay, src, href: location.href, focus: document.activeElement, overflow: document.documentElement.style.overflow, opened: Date.now() };
      document.documentElement.style.overflow = 'hidden';
      document.body.append(overlay);
      close.focus({ preventScroll: true });
      close.onclick = () => history.back();
      overlay.addEventListener('click', event => {
        if (event.target === overlay) history.back();
      });
      overlay.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          history.back();
        } else if (event.key === 'Tab') event.preventDefault();
      });
    }

    function feedClick(event, current) {
      if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const card = event.target.closest('li[data-xpa-row]');
      const item = rowItems.get(card);
      if (!item || event.target.closest('.xcm-trigger, .xcm-menu')) return;
      const picture = event.target.closest('img');
      const article = picture?.closest('article');
      const link = event.target.closest('a[href]') ?? (article && photoFor(picture, article).link);
      const photo = link?.origin === location.origin && link.pathname.match(/\/status\/(\d+)\/photo\/(\d+)\/?$/);
      const directThumbnail = link?.closest('.xcm-thumbs') && photoSource(link.href, 'orig');
      if (photo || directThumbnail) {
        const ownPhoto = photo && item.postId === photo[1] && item.photos?.[Number(photo[2]) - 1];
        const clickedImage = picture ?? link.querySelector('img') ?? link.closest('[data-testid="tweetPhoto"]')?.querySelector('img');
        const src = directThumbnail || (!ownPhoto?.isVideo && photoSource(ownPhoto?.url || clickedImage?.currentSrc || clickedImage?.src, 'orig'));
        if (src) {
          event.preventDefault();
          event.stopPropagation();
          history.pushState({ ...history.state, xpaPhoto: { profile: current.key, src } }, '', location.href);
          syncPhotoViewer();
          return;
        }
      }
      if (link && (link.origin !== location.origin || !/\/status\/\d+(?:\/|$)/.test(link.pathname)
        || link.target === '_blank' && !photo)) return;
      if (!link && event.target.closest('button, [role="button"], [role="group"]') && card.querySelector('.xpa-native-mount article')) return;
      savePosition(current);
    }

    function dismiss() {
      dismissed = profile?.key;
      returningProfile = null;
      if (location.hash === hash) moveHash('', true);
      closeView();
    }

    function inspectFrameDiag(feed) {
      const parts = [];
      let blocked = false;
      if (feed.readerInit) parts.push('reader');
      else parts.push('no-reader');
      if (feed.seenOps?.length) parts.push('ops=' + feed.seenOps.slice(0, 5).join('|'));
      try {
        const win = feed.frame?.contentWindow;
        const perfOps = (win?.performance?.getEntriesByType?.('resource') ?? [])
          .map(e => e.name?.match(/\/graphql\/[^/]+\/([^/?#]+)/)?.[1])
          .filter(Boolean);
        if (perfOps.length && !feed.seenOps?.length) parts.push('net=' + [...new Set(perfOps)].slice(0, 5).join('|'));
        const arts = win?.document?.querySelectorAll?.('article')?.length;
        if (Number.isFinite(arts)) parts.push('arts=' + arts);
      } catch (err) {
        blocked = err?.name === 'SecurityError';
        parts.push('frame=' + (err?.name || 'blocked'));
      }
      if (feed.diag) parts.push(feed.diag);
      else if (feed.ssrDiag) parts.push(feed.ssrDiag);
      return { detail: parts.join('; '), blocked };
    }

    function expire(current, feed, reason = 'timeout') {
      if (view !== current || current.failed || feed.done) return;
      const { detail, blocked } = inspectFrameDiag(feed);
      if (!current.inline && (blocked || reason === 'embedded timeline blocked')) {
        const fresh = getProfile();
        if (fresh?.key === current.key && fresh.timeline === current.timeline) {
          const y = scrollY;
          savePosition(current);
          closeView();
          open(fresh, true);
          window.scrollTo(0, y);
          return;
        }
      }
      feed.waiting = false;
      feed.error = reason;
      feed.failDetail = [reason === 'timeout' ? '' : reason, detail].filter(Boolean).join('; ');
      current.failed = true;
      console.warn('[X Plus] All tab failed:', Object.fromEntries(
        Object.entries(current.feeds).map(([k, f]) => [k, {
          ready: f.ready, done: f.done, readerInit: f.readerInit,
          seenOps: f.seenOps, diag: f.diag, ssrDiag: f.ssrDiag, detail: f.failDetail, error: f.error,
        }])
      ));
      render(current);
    }

    function consumePage(current, feedName, page) {
      const feed = current.feeds[feedName];
      if (!feed || !Array.isArray(page.entries)) return;
      const isInitial = (page.cursor ?? null) === null;
      if (page.fromSsr && feed.ready) return;

      // X salts pagination cursors per request; when the hidden iframe finishes hydrating its own
      // page 1 after fast SSR HTML, adopt the iframe's bottom cursor so page 2+ from it matches.
      const resyncFromFrame = !page.fromSsr && isInitial && feed.fromSsr;
      // The first pagination request from the active page can carry a different cursor
      // from a first page read out of Relay's cache. Later pages must still chain normally.
      const activeNativeFeed = current.inline && nativeFeedName() === feedName;
      if (activeNativeFeed && isInitial && feed.ready && !feed.fromSsr && !page.fromSsr
        && page.bottom && page.bottom !== feed.initialBottom) {
        feed.initialBottom = page.bottom;
        feed.alternateBottom = page.bottom;
      }
      if (isInitial && !feed.ready) feed.initialBottom = page.bottom;
      const alternatePage = activeNativeFeed && page.cursor && page.cursor === feed.alternateBottom && page.cursor !== feed.bottom;
      const firstInlinePage = activeNativeFeed && page.nativeSession === current.inline
        && page.cursor && feed.ready && feed.waiting && !feed.inlineAdvanced;
      if (!resyncFromFrame) {
        if (feed.done) return;
        if (!firstInlinePage && !alternatePage && page.knownCursor && (page.cursor ?? null) !== (feed.bottom ?? null)) {
          const key = page.cursor ?? '__initial__';
          if (!page.fromSsr && page.cursor && !feed.seenCursors.has(key)) {
            feed.pending.set(page.cursor, page);
          }
          return;
        }
        if (feed.ready && !page.knownCursor && !feed.waiting) return;
      }

      let added = 0;
      if (current.inline && page.cursor) feed.inlineAdvanced = true;
      for (const item of page.entries) {
        if (!Number.isSafeInteger(item?.time) || item.time <= 0 || item.time > 8.64e15
          || typeof item.eventId !== 'string' || !/^\d+$/.test(item.eventId)
          || !/^\d+$/.test(item.postId ?? '') || !/^[A-Za-z0-9_]{1,15}$/.test(item.handle ?? '')) continue;
        const key = feedName + ':' + item.eventId;
        if (!current.rows.has(key)) {
          current.rows.set(key, { ...item, feed: feedName });
          added++;
        }
      }
      const previousBottom = feed.bottom;
      const hadOldest = Number.isSafeInteger(page.oldest);
      if (alternatePage) {
        feed.alternateBottom = typeof page.bottom === 'string' && page.bottom !== page.cursor ? page.bottom : null;
        if (!hadOldest || page.oldest >= feed.oldest) return;
        feed.alternateBottom = null;
      }
      feed.oldest = hadOldest ? Math.min(feed.oldest, page.oldest) : feed.oldest;
      feed.bottom = typeof page.bottom === 'string' && page.bottom ? page.bottom : null;
      if (page.fromSsr) feed.fromSsr = true;
      else if (isInitial) feed.fromSsr = false;
      if (!page.fromSsr && page.knownCursor) feed.seenCursors.add(page.cursor ?? '__initial__');

      if (!resyncFromFrame) {
        feed.emptyPages = added === 0 && !hadOldest ? feed.emptyPages + 1 : 0;
        const endedOnEmpty = added === 0 && !hadOldest && (previousBottom === feed.bottom || feed.emptyPages >= 2);
        feed.done = page.done === true || !feed.bottom || endedOnEmpty;
        feed.waiting = false;
        feed.ready = true;
        if (!feed.done && previousBottom === feed.bottom) current.failed = true;
      } else {
        feed.done = page.done === true || !feed.bottom;
        if (feed.done) feed.waiting = false;
      }

      if (!feed.done && feed.bottom && feed.pending.has(feed.bottom)) {
        const next = feed.pending.get(feed.bottom);
        feed.pending.delete(feed.bottom);
        consumePage(current, feedName, next);
        return;
      }
      render(current);
      if (shouldLoadMore(current)) loadMore(current);
    }

    function tick(current) {
      if (view !== current || current.failed) return;
      restorePosition(current);
      // The footer can stay in view without a scroll once drawn rows catch up.
      if (!Object.values(current.feeds).some(feed => feed.waiting) && shouldLoadMore(current)) loadMore(current);
      if (current.inline) {
        tickInline(current);
        return;
      }
      let harvested = false;
      for (const [name, feed] of Object.entries(current.feeds)) {
        if (harvestDom(current, name)) {
          feed.hasNativeDom = true;
          harvested = true;
        }
        if (!feed.done && (feed.waiting || feed.fromSsr || !feed.ready)) {
          // Read the same-origin iframe's Relay store directly so page 1 cursor resync and
          // page 2+ pagination work even if postMessage is delayed or blocked.
          try {
            const doc = feed.frame.contentDocument;
            if (doc) {
              for (const page of readRelayFeed(doc, name, current.handle, feed.relaySeen)) {
                consumePage(current, name, page);
              }
            }
          } catch {}
        }
        if (feed.waiting) {
          if (Date.now() > feed.deadline) {
            expire(current, feed);
            return;
          }
          if (!feed.waiting || !feed.ready || current.failed) continue;
          try {
            const win = feed.frame.contentWindow;
            const scrolling = win?.document?.scrollingElement;
            if (scrolling) {
              const vh = win.innerHeight || 800;
              const nextY = advanceNativeList(win.scrollY, scrolling.scrollHeight, vh, true, false);
              if (nextY !== win.scrollY) win.scrollTo(0, nextY);
              feed.harvestY = Math.max(feed.harvestY, nextY);
            }
          } catch (err) {
            // Iframe may still be navigating; record diagnostic and let deadline expire if it persists.
            feed.diag = 'frame-' + (err?.name || 'err');
          }
        } else if (feed.ready && feed.hasNativeDom && !current.failed) {
          // Step-scroll through unharvested visible items so X's virtualizer mounts their real HTML.
          const missing = missingNativeRow(current, name);
          if (missing) {
            try {
              const win = feed.frame.contentWindow;
              const scrolling = win.document.scrollingElement;
              const vh = win.innerHeight || 800;
              const maxSafe = scrolling ? Math.max(0, scrolling.scrollHeight - vh) : 0;
              if (scrolling) {
                if (win.scrollY < maxSafe - 4) {
                  const base = win.scrollY > feed.harvestY + vh ? feed.harvestY : win.scrollY;
                  const nextY = advanceNativeList(base, scrolling.scrollHeight, vh, false, false);
                  win.scrollTo(0, nextY);
                  feed.harvestY = Math.max(feed.harvestY, nextY);
                } else if (feed.resweptAtHeight !== scrolling.scrollHeight) {
                  // One clean resweep from the top if any items were skipped during an earlier page jump.
                  feed.resweptAtHeight = scrolling.scrollHeight;
                  feed.harvestY = 0;
                  win.scrollTo(0, 0);
                }
              }
            } catch {}
          }
        }
      }
      if (harvested) {
        render(current);
        onNavigate?.();
      }
    }

    function shouldLoadMore(current) {
      if (view !== current || current.failed || current.footer.hidden) return false;
      // Rows still being drawn by X take no height, which keeps the footer in view: wait for
      // them rather than fetching page after page nobody has seen yet.
      if (current.entries.querySelectorAll('.xpa-awaiting-native:not(.xpa-native-ready):not(.xpa-native-skip)').length > 10) {
        return false;
      }
      // Start the next page a couple of screens early: X takes a second or two to answer and draw it.
      return current.footer.getBoundingClientRect().top < innerHeight * 3 + 350;
    }

    function open(current, inline = Boolean(nativeTimelineBundle(pageWindow))) {
      if (!current?.timeline?.isConnected || view) return;
      if (parked) {
        const kept = parked;
        const snapshot = kept.key === current.key && inline ? takePosition(current) : null;
        if (snapshot) {
          parked = null;
          resume(kept, current, snapshot);
          return;
        }
        dropParked();
      }
      const panel = element('section', 'xpa-profile');
      panel.id = 'xpa-profile';
      panel.setAttribute('aria-label', 'All posts and reposts');
      const entries = element('ul', 'xpa-entries');
      entries.addEventListener('click', event => feedClick(event, active), true);
      entries.addEventListener('click', event => {
        if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.target.closest('a[href], .xcm-trigger, .xcm-thumbs, .xcm-menu, .xpa-native-mount')) return;
        const cloned = event.target.closest('.xpa-cloned');
        const href = cloned?.dataset.xpaHref;
        if (href) location.assign(href);
      });
      const footer = element('div', 'xpa-status');
      const status = element('span');
      status.setAttribute('role', 'status');
      // Like X's own tabs: a spinner at the end while there is more to show, no button.
      const spinner = () => {
        const node = element('div', 'xpa-spinner');
        node.setAttribute('role', 'progressbar');
        node.setAttribute('aria-label', 'Loading');
        return node;
      };
      const nativeStatus = element('div', 'xpa-native-status');
      nativeStatus.append(spinner());
      const more = element('button', 'xpa-more');
      more.type = 'button';
      footer.append(spinner(), status, more);
      panel.append(entries, nativeStatus, footer);
      current.timeline.before(panel);
      current.timeline.classList.add('xpa-native-hidden');

      if (nativePosts?.key !== current.key) {
        nativePosts = { key: current.key, feeds: Object.fromEntries(names.map(name => [name, new Map()])) };
      }
      const feeds = Object.fromEntries(names.map(name => {
        const url = new URL('/' + current.handle + (name === 'reposts' ? '/reposts' : ''), location.origin);
        return [name, {
          url, ready: false, oldest: Infinity, done: false, waiting: true,
          fromSsr: false, pending: new Map(), seenCursors: new Set(), relaySeen: new Set(),
          harvestY: 0, resweptAtHeight: 0, readerInit: false, seenOps: [],
          emptyPages: 0, deadline: Date.now() + 20000, domCache: nativePosts.feeds[name], hasNativeDom: false,
        }];
      }));
      let lastScrollY = scrollY;
      const onScroll = () => {
        const scrollingUp = scrollY < lastScrollY;
        lastScrollY = scrollY;
        if (!scrollingUp && shouldLoadMore(active)) loadMore(active);
      };
      const active = {
        handle: current.handle, key: current.key,
        feeds, panel, entries, footer, status, more,
        timeline: current.timeline, rows: new Map(), cards: new Map(), visible: [],
        failed: false, inline: inline ? crypto.randomUUID() : null, onScroll,
      };
      const snapshot = takePosition(current);
      if (snapshot) {
        active.rows = new Map(snapshot.rows);
        active.restoredBoundary = snapshot.rows.at(-1)[1].time - 1;
        active.restore = { snapshot, until: Date.now() + 30000 };
      }
      view = active;
      if (inline) {
        current.timeline.classList.remove('xpa-native-hidden');
        maskInlineTimeline(active, current.timeline);
        if (location.hash !== hash) moveHash(hash, true);
      }
      more.onclick = () => {
        if (active.failed) {
          closeView();
          if (profile) open(profile, inline);
        } else loadMore(active);
      };
      if (!inline) {
        for (const [name, feed] of Object.entries(feeds)) {
          const frame = element('iframe', 'xpa-loader');
          frame.name = 'xplus-feed:' + name;
          frame.title = 'X Plus ' + name + ' loader';
          frame.setAttribute('aria-hidden', 'true');
          frame.tabIndex = -1;
          frame.inert = true;
          feed.url.searchParams.set('xplus-feed', name);
          frame.src = feed.url.href;
          feed.frame = frame;
          frame.addEventListener('load', () => {
            if (view !== active || active.failed || feed.done || feed.readerInit) return;
            try {
              void frame.contentWindow?.document;
            } catch (error) {
              if (error?.name !== 'SecurityError') return;
              queueMicrotask(() => expire(active, feed, 'embedded timeline blocked'));
            }
          });
          document.body.append(frame);
          fetchSsrPage(active, name);
        }
      }
      active.timer = setInterval(() => tick(active), 280);
      window.addEventListener('scroll', onScroll, { passive: true });
      if (typeof IntersectionObserver === 'function') {
        active.observer = new IntersectionObserver(list => {
          if (list.some(entry => entry.isIntersecting) && shouldLoadMore(active)) loadMore(active);
        }, { rootMargin: '350px 0px' });
        active.observer.observe(footer);
      }
      selection(true);
      render(active);
      if (snapshot) requestAnimationFrame(() => restorePosition(active));
      syncPhotoViewer();
    }

    function loadMore(current) {
      if (view !== current || current.failed) return;
      const feeds = Object.values(current.feeds);
      if (feeds.some(feed => !feed.ready || feed.waiting)) return;
      const next = feeds.filter(feed => !feed.done).sort((a, b) => b.oldest - a.oldest)[0];
      if (!next) return;
      next.waiting = true;
      next.deadline = Date.now() + 18000;
      render(current);
      tick(current);
    }

    function nativeSlot(item, profileKey) {
      const slot = element('div', 'xpa-native-mount');
      slot.dataset.xpaNativeEvent = item.eventId;
      slot.dataset.xpaNativeProfile = profileKey;
      slot.dataset.xpaNativeFeed = item.feed;
      if (item.avatar) slot.dataset.xpaExpectsAvatar = '';
      if (item.photos?.some(photo => !photo.isVideo)) slot.dataset.xpaExpectsMedia = '';
      if (item.card?.image) slot.dataset.xpaExpectsCard = '';
      slot.setAttribute('aria-hidden', 'true');
      return slot;
    }

    function render(current) {
      const feeds = Object.values(current.feeds);
      const ready = feeds.every(feed => feed.ready);
      const done = feeds.every(feed => feed.done);
      const waiting = feeds.some(feed => feed.waiting);
      if (ready || current.restoredBoundary !== undefined) {
        // Withhold the boundary timestamp too, since another event may tie it on the next page.
        const frontier = Math.max(...feeds.filter(feed => !feed.done).map(feed => feed.oldest));
        const boundary = Math.min(frontier, current.restoredBoundary ?? Infinity);
        const ordered = [...current.rows].filter(([, item]) => item.time > boundary)
          .sort(([, a], [, b]) => b.time - a.time || b.eventId.length - a.eventId.length || b.eventId.localeCompare(a.eventId));
        current.visible = ordered;
        const canMountNative = !!nativeTimelineBundle(pageWindow);
        let cursor = current.entries.firstElementChild;
        for (const [key, item] of ordered) {
          const cached = current.feeds[item.feed]?.domCache?.get(item.postId);
          const expectedMedia = item.photos?.length ?? 0;
          const cachedNative = cached?.complete && cached.media >= expectedMedia
            && (!item.avatar || cached.avatar) && (!item.card?.image || cached.card) ? cached.node : null;
          let card = current.cards.get(key);
          if (!card || (cachedNative && renderedSources.get(card) !== cachedNative
            && !card.classList.contains('xpa-native-ready') && !card.querySelector('[data-xpa-native-mounting]'))) {
            const nextCard = cachedNative ? cloneNativePost(cachedNative, item, current.key) : element('li', 'xpa-awaiting-native');
            nextCard.dataset.xpaRow = key;
            nextCard.dataset.xpaProfile = current.key;
            nextCard.dataset.xpaHref = '/' + item.handle + '/status/' + item.postId;
            if (item.feed === 'reposts') nextCard.dataset.xpaRepost = '';
            rowItems.set(nextCard, item);
            if (cachedNative) renderedSources.set(nextCard, cachedNative);
            if (canMountNative) nextCard.append(nativeSlot(item, current.key));
            if (card) {
              if (cursor === card) cursor = card.nextElementSibling;
              card.remove();
            }
            card = nextCard;
            current.cards.set(key, card);
          }
          if (canMountNative && card.classList.contains('xpa-awaiting-native') && !card.querySelector('.xpa-native-mount')) {
            card.append(nativeSlot(item, current.key));
          }
          if (card !== cursor) current.entries.insertBefore(card, cursor);
          cursor = card.nextElementSibling;
        }
        while (cursor) {
          const next = cursor.nextElementSibling;
          cursor.remove();
          cursor = next;
        }
      }

      const failInfo = current.failed
        ? Object.entries(current.feeds)
          .filter(([, f]) => f.error || !f.ready)
          .map(([k, f]) => k + ': ' + (f.failDetail || f.diag || f.error || 'timeout'))
          .join(', ')
        : '';
      const label = current.failed
        ? 'Couldn’t load both timelines in order' + (failInfo ? ' (' + failInfo + ').' : '.')
        : done && !current.rows.size ? 'No posts or reposts to show.'
        : '';
      if (current.status.textContent !== label) current.status.textContent = label;
      current.footer.classList.toggle('xpa-loading', !current.failed && !done);
      // More pages load as you scroll; the button is only for retrying after a failure.
      current.more.hidden = !current.failed;
      current.more.textContent = current.failed ? 'Retry' : 'Load more';
      current.footer.hidden = done && !current.failed && current.rows.size > 0;
    }

    function receivePage(current, name, page) {
      if (view !== current || current.failed || page?.feed !== name) return;
      const feed = current.feeds[name];
      if (page?.type === 'xplus:profile-diag') {
        feed.readerInit = true;
        if (Array.isArray(page.ops)) feed.seenOps = page.ops;
      } else if (page?.type === 'xplus:profile-page') {
        feed.readerInit = true;
        harvestDom(current, name);
        consumePage(current, name, page);
      }
    }

    window.addEventListener('message', event => {
      const current = view;
      const page = event.data;
      if (!current || event.origin !== location.origin || !names.includes(page?.feed)) return;
      if (current.inline) {
        const fromPage = event.source === window || event.source === pageWindow;
        if (fromPage && page.type === 'xplus:inline-query') {
          current.feeds[page.feed].noQuery = false;
          current.feeds[page.feed].requested = undefined;
        } else if (fromPage && page.type === 'xplus:inline-fetch-status' && page.session === current.inline
          && page.profile === current.key) {
          const feed = current.feeds[page.feed];
          if (page.status === 'no-query') feed.noQuery = true;
          if (page.status === 'started') feed.acked = true;
          if (page.status === 'error') feed.retryAt = Date.now() + 3000;
          if ((page.status === 'no-query' || page.status === 'error') && feed.requested === (page.cursor ?? '')) {
            feed.requested = undefined;
          }
        } else if (!current.failed && fromPage && page.type === 'xplus:inline-page'
          && page.session === current.inline && page.profile === current.key) {
          current.feeds[page.feed].readerInit = true;
          if (nativeFeedName() === page.feed) harvestDom(current, page.feed, getProfile()?.timeline);
          consumePage(current, page.feed, page);
        }
        return;
      }
      const win = current.feeds[page.feed].frame?.contentWindow;
      if (win && (event.source === win || event.source === win.wrappedJSObject)) receivePage(current, page.feed, page);
    });

    document.addEventListener('click', event => {
      const clicked = event.target.closest?.('[role="tab"]');
      if (clicked && clicked !== tab && nav?.contains(clicked)) dismiss();
    }, true);

    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(type, () => {
        if (!view) return;
        view.restore = null;
        if (view.switching) view.switching.y = null;
      }, { passive: true });
    }

    if (typeof onNavigate === 'function') {
      window.addEventListener('hashchange', onNavigate);
      window.addEventListener('popstate', event => {
        const sameFeed = view && profileRoute(location.pathname)?.[1]?.toLowerCase() === view.key;
        const photoNavigation = sameFeed && (photoViewer?.href === location.href || event.state?.xpaPhoto?.profile === view.key);
        syncPhotoViewer();
        if (photoNavigation) {
          event.stopImmediatePropagation();
          return;
        }
        if (event.isTrusted && !view && savedFeed) returningProfile = profileRoute(location.pathname)?.[1]?.toLowerCase();
        onNavigate();
      }, true);
      window.addEventListener('pageshow', onNavigate);
    }
    window.addEventListener('pagehide', event => {
      if (event.persisted) return;
      if (view && !savedFeed && location.hash === hash) savePosition(view);
      closeView();
    });

    return {
      sync(openByDefault) {
        const current = getProfile();
        if (!current && view?.inline && location.hash === hash
          && profileRoute(location.pathname)?.[1]?.toLowerCase() === view.key) return;
        if (!current || profile?.key !== current.key) {
          const toPost = /\/status\/\d+/.test(location.pathname);
          if (view && !savedFeed && toPost) savePosition(view, false);
          closeView(toPost && !!view && savedFeed?.profile === view.key);
          if (current && parked?.key !== current.key) dropParked();
          tabRoot?.remove();
          nav = tab = tabRoot = null;
          dismissed = null;
        }
        profile = current;
        if (!current) return;

        if (nav !== current.list || !tab?.isConnected) {
          selection(false);
          tabRoot?.remove();
          nav = current.list;
          // Clone a single inactive sibling link tab (and its own single-tab wrapper like
          // <div role="presentation"> on classic X, never an outer multi-tab flex container!).
          const template = current.list.querySelector('a[role="tab"][aria-selected="false"]:not(.xpa-tab)')
            ?? current.list.querySelector('a[role="tab"]:not(.xpa-tab)')
            ?? (current.first.getAttribute('role') === 'tab' ? current.first : current.first.querySelector('[role="tab"]'));
          const templateTop = singleTabWrapper(template, current.list);
          if (template && template.tagName === 'A' && templateTop) {
            tabRoot = templateTop.cloneNode(true);
            tab = templateTop === template ? tabRoot : tabRoot.querySelector('a[role="tab"], [role="tab"]');
          }
          if (!tab) tab = tabRoot = element('a', template?.className || '');
          for (let node = tab; node; node = node.parentElement) {
            for (const name of ['id', 'hidden', 'aria-hidden', 'inert']) node.removeAttribute(name);
            if (node === tabRoot) break;
          }
          for (const name of ['aria-disabled', 'aria-label', 'aria-labelledby', 'data-active', 'data-composite-item-active']) {
            tab.removeAttribute(name);
          }
          tab.classList.remove('xpa-native-tab');
          tab.classList.add('xpa-tab');
          for (const child of tabRoot.querySelectorAll('[id]')) child.removeAttribute('id');
          if (!tab.querySelector('[data-tab-underline]')) {
            for (const underline of tab.querySelectorAll('div:empty')) underline.remove();
          }
          const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
          const labels = [];
          while (walker.nextNode()) {
            const label = walker.currentNode;
            if (label.textContent.trim() && !label.parentElement.closest('[hidden], [inert]')) labels.push(label);
          }
          if (labels.length) {
            for (const label of labels) label.textContent = 'All';
          } else {
            tab.replaceChildren(element('span', 'xpa-tab-label', 'All'));
          }
          tab.href = '/' + current.handle + hash;
          tab.setAttribute('role', 'tab');
          tab.setAttribute('aria-selected', 'false');
          tab.setAttribute('aria-controls', 'xpa-profile');
          tab.tabIndex = 0;
          tab.addEventListener('click', event => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            event.stopPropagation();
            dismissed = null;
            if (location.hash !== hash) moveHash(hash);
            const fresh = getProfile();
            if (fresh) {
              profile = fresh;
              if (view && (!view.panel.isConnected || view.timeline !== fresh.timeline)) closeView();
              open(fresh);
            }
          });
          current.first.before(tabRoot);
        }

        const backToAll = returningProfile === current.key && savedFeed?.profile === current.key
          || (!view && pageWindow.performance.getEntriesByType?.('navigation')[0]?.type === 'back_forward' && peekPosition()?.profile === current.key);
        if (backToAll && location.hash !== hash) moveHash(hash, true);
        const active = location.hash === hash || (openByDefault && !current.subtab && dismissed !== current.key);
        if (view?.inline && active) {
          if (current.timeline?.isConnected) maskInlineTimeline(view, current.timeline);
        } else if (view && (!active || !view.panel.isConnected || !view.timeline.isConnected || view.timeline !== current.timeline)) {
          closeView();
        }
        if (active && current.timeline) open(current);
        selection(!!view);
        syncTabColor(current.first);
      },
    };
  }

  const profileAll = installProfileAll(() => schedule());

  function scan() {
    pending = false;
    mountLauncher();
    hideSuggestions();
    try {
      profileAll?.sync(settings.defaultProfileAll === true);
    } catch (error) {
      console.warn('[X Plus] profile All tab', error);
    }
    for (const post of posts()) {
      try {
        process(post);
      } catch (error) {
        console.warn('[X Plus]', error);
      }
    }
    if (menuAnchor === launch) position();
    else if (menu && !menuAnchor.isConnected) close();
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
  window.addEventListener('resize', () => {
    mountLauncher();
    position();
  });
  window.addEventListener('scroll', position, { passive: true });
  new MutationObserver(records => {
    if (records.some(record => {
      const element = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
      return !element?.closest('.xcm-menu, .xcm-trigger, .xcm-thumbs, .xpa-tab, .xpa-status');
    })) schedule();
  }).observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['src', 'srcset', 'href', 'data-testid', 'aria-label', 'data-active', 'aria-selected'],
  });
  const themeObserver = new MutationObserver(schedule);
  for (const node of [document.body, document.documentElement]) {
    themeObserver.observe(node, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
  }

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
    let style = document.getElementById('xcm-flags');
    if (!style) {
      style = make('style');
      style.id = 'xcm-flags';
      document.head.append(style);
    }
    const flags = data ? `
      @font-face {
        font-family:"X Plus Flags";
        src:url(data:font/woff2;base64,${data}) format("woff2");
        font-weight:100 900; font-display:swap;
        unicode-range:U+1F1E6-1F1FF, U+1F3F4, U+E0062-E007F;
      }` : '';
    const text = ':is([data-testid="tweetText"], [data-testid="User-Name"], [data-testid="UserName"], '
      + '[data-testid="UserDescription"], [data-testid="UserCell"], article div[lang][dir])';
    style.textContent = `${flags}
      ${text}, ${text} :where(span,a,div,p,strong,em) {
        font-family:${data ? '"X Plus Flags", ' : ''} TwitterChirp, Chirp, -apple-system, BlinkMacSystemFont,
          "Segoe UI", Roboto, Helvetica, Arial, "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji",
          "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols 2", "Cambria Math", "STIX Two Math",
          sans-serif !important;
      }
    `;
  }

  function fixFlags() {
    if (settings.flags === false) {
      document.getElementById('xcm-flags')?.remove();
      return;
    }
    if (document.getElementById('xcm-flags')) return;
    applyFlagFont();
    if (nativeFlags()) return;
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
  }

  if (document.readyState === 'loading' || !document.body) {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
