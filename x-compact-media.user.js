// ==UserScript==
// @name         X – Selective Media Hider
// @namespace    local.x.selective-media
// @version      2.0.0
// @description  Compact photos and link previews beside text for selected X accounts.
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
  const old = GM_getValue('x-selective-media-v1', {accounts:{}});
  const settings = GM_getValue(KEY, {accounts:Object.fromEntries(Object.entries(old.accounts || {}).filter(([,v])=>v.photo||v.preview).map(([h,v])=>[h.toLowerCase(),{photo:!!v.photo,preview:!!v.preview,size:96}]))});
  settings.accounts ||= {};
  const state = new WeakMap();
  let menu, pending = false;
  GM_addStyle(`
    .xcm-hidden {display:none!important}
    .xcm-grid {display:grid!important;grid-template-columns:minmax(0,1fr) auto!important;gap:4px 10px!important;align-items:start!important}
    .xcm-grid > * {grid-column:1/-1}
    .xcm-grid > .xcm-text {grid-column:1;grid-row:auto;min-width:0;overflow-wrap:anywhere;align-self:start}
    .xcm-grid > .xcm-thumbs {grid-column:2;align-self:start;display:flex;flex-direction:column;gap:5px;max-width:35vw}
    .xcm-thumbs a {display:block;border-radius:9px;overflow:hidden;border:1px solid #53647166;line-height:0}
    .xcm-thumbs img {display:block;max-width:100%;width:100%;aspect-ratio:1;object-fit:cover}
    .xcm-button {font:12px system-ui;color:#1d9bf0;background:transparent;border:1px solid #1d9bf077;border-radius:16px;padding:4px 9px;cursor:pointer}
    .xcm-control {display:flex;gap:6px;flex-wrap:wrap;margin:5px 0}
    .xcm-menu {position:fixed;z-index:2147483647;width:min(290px,calc(100vw - 16px));max-height:80vh;overflow:auto;background:#15202b;color:#f0f3f5;border:1px solid #536471;border-radius:12px;padding:14px;box-sizing:border-box;font:14px system-ui;box-shadow:0 6px 25px #0005}
    .xcm-menu label {display:flex;align-items:center;gap:8px;margin:12px 0}.xcm-menu input {accent-color:#1d9bf0}.xcm-menu button {margin:3px}
    #xcm-launch {position:fixed;right:18px;bottom:85px;z-index:2147483646;background:#1d9bf0;color:white;border:0;padding:9px 14px}
  `);
  const make=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  function button(text,fn){const b=make('button',text,'xcm-button');b.type='button';b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();fn(b)});return b;}
  function path(a){try{return new URL(a.getAttribute('href'),location.href).pathname}catch{return ''}}
  function identity(p){const header=p.querySelector('[data-testid="User-Name"]');const links=[...(header||p).querySelectorAll('a[href]'),...p.querySelectorAll('a[href]')];for(const a of links){const m=path(a).match(/^\/([a-z0-9_]{1,15})\/status\/(\d+)\/?$/i);if(m)return {h:m[1].toLowerCase(),id:m[2]};}return null;}
  function posts(){const set=new Set(document.querySelectorAll('article[data-testid="tweet"], article, [data-testid="tweet"]'));for(const a of document.querySelectorAll('a[href*="/status/"]')){if(!/^\/[^/]+\/status\/\d+\/?$/.test(path(a)))continue;const p=a.closest('article,[data-testid="tweet"]')||a.closest('[data-testid="cellInnerDiv"]');if(p)set.add(p)}return [...set].filter(p=>!p.parentElement?.closest('article,[data-testid="tweet"]')&& ![...set].some(q=>q!==p&&p.contains(q)));}
  function config(h){return {photo:false,preview:false,size:96,...settings.accounts[h]};}
  function save(h,c){if(c.photo||c.preview)settings.accounts[h]=c;else delete settings.accounts[h];GM_setValue(KEY,settings);schedule();}
  function close(){menu?.remove();menu=null;}
  function popup(anchor){close();menu=make('div','','xcm-menu');menu.addEventListener('click',e=>e.stopPropagation());document.body.append(menu);const r=anchor.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(r.left,innerWidth-menu.offsetWidth-8))+'px';return menu;}
  function position(anchor){const r=anchor.getBoundingClientRect();menu.style.top=Math.max(8,r.bottom+menu.offsetHeight+8<innerHeight?r.bottom+8:r.top-menu.offsetHeight-8)+'px';}
  function edit(h,anchor){const m=popup(anchor),c=config(h);m.append(make('strong','Compact media for @'+h));for(const [k,t] of [['photo','Compact photos'],['preview','Compact link thumbnails']]){const l=make('label'),i=make('input');i.type='checkbox';i.checked=c[k];i.onchange=()=>{c[k]=i.checked;save(h,c)};l.append(i,document.createTextNode(t));m.append(l)}const l=make('label','Thumbnail size: '),size=make('input');size.type='range';size.min=64;size.max=140;size.step=4;size.value=c.size;const val=make('span',c.size+'px');size.oninput=()=>{c.size=Number(size.value);val.textContent=c.size+'px';save(h,c)};l.append(size,val);m.append(l,button('Both',()=>{save(h,{...c,photo:true,preview:true});edit(h,anchor)}),button('Normal layout',()=>{save(h,{...c,photo:false,preview:false});edit(h,anchor)}),button('Done',close));position(anchor);}
  function manager(anchor){const m=popup(anchor);m.append(make('strong','Compact accounts'));
    for(const h of Object.keys(settings.accounts).sort()){const r=make('div','','xcm-control');r.append(button('@'+h,()=>edit(h,anchor)),button('Remove',()=>{save(h,{photo:false,preview:false});manager(anchor)}));m.append(r)}if(!Object.keys(settings.accounts).length)m.append(make('p','Choose Media layout on any post.'));m.append(button('Close',close));position(anchor);}
  function src(img){return img.currentSrc||img.getAttribute('src')||'';}
  function candidates(p,c,id){const result=[];for(const img of p.querySelectorAll('img')){if(img.closest('.xcm-thumbs'))continue;const s=src(img);if(!s||/profile_images|emoji|profile_banners|tweet_video_thumb|ext_tw_video_thumb|amplify_video_thumb/i.test(s))continue;const a=img.closest('a[href]');const ph=img.closest('a[href*="/photo/"]');const card=img.closest('[data-testid="card.wrapper"],a[href*="t.co/"]');if(c.photo&&ph&&path(ph).includes('/status/'+id+'/photo/'))result.push({img,s,href:ph.href,kind:'photo',root:ph});else if(c.preview&&(card||/card_img/i.test(s)||img.alt==='Card image')&&!img.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]')){const link=card?.matches('a[href]')?card:card?.querySelector('a[href]')||a;if(link)result.push({img,s,href:link.href,kind:'preview',root:img});}}return result;}
  function collapse(item,p,items){let n=item.root;const allowed=items.map(x=>x.img);for(let i=0;i<8;i++){const q=n.parentElement;if(!q||q===p||q.matches('[role="group"], [data-testid="tweetText"], [data-testid="User-Name"]')||q.querySelector('[data-testid="User-Name"], [data-testid="tweetText"], [role="group"], video')||q.textContent.trim())break;if(q.querySelectorAll('img').length&&[...q.querySelectorAll('img')].some(x=>!allowed.includes(x)))break;if(item.kind==='preview'&&q.matches('a,[role="link"],[data-testid="card.wrapper"]'))break;if(q.querySelector('button,[role="button"]')&&item.kind==='preview')break;n=q;}return n;}
  function restore(st){if(!st)return;st.thumb?.remove();for(const n of st.hidden||[])n.classList.remove('xcm-hidden');st.parent?.classList.remove('xcm-grid');st.text?.classList.remove('xcm-text');}
  function process(p){const info=identity(p);if(!info)return;const {h,id}=info,c=config(h);const text=p.querySelector('[data-testid="tweetText"]');const items=candidates(p,c,id);let st=state.get(p);const sig=JSON.stringify([h,id,c,items.map(x=>[x.kind,x.s,x.href])]);if(st?.sig===sig&&st.control?.isConnected&&(!st.thumb||st.thumb.isConnected))return;restore(st);let control=st?.control;if(!control?.isConnected){control=make('div','','xcm-control');control.addEventListener('click',e=>e.stopPropagation());const footer=p.querySelector('[role="group"]');if(footer)footer.insertAdjacentElement('beforebegin',control);else p.append(control)}control.replaceChildren(button(c.photo||c.preview?'Media layout • compact':'Media layout',b=>edit(h,b)));st={sig,control,hidden:[]};state.set(p,st);
    // Leave original media alone if we cannot identify a safe text layout.
    if(!text?.parentElement||!items.length)return;
    const parent=text.parentElement;if(parent===p||parent.querySelector('[data-testid="User-Name"], [role="group"]'))return;
    const thumbs=make('div','','xcm-thumbs');thumbs.style.width=Math.max(64,Math.min(140,Number(c.size)||96))+'px';thumbs.addEventListener('click',e=>e.stopPropagation());for(const item of items){const a=make('a');a.href=item.href;a.title=item.kind==='photo'?'Open full photo':'Open linked article';a.target='_blank';a.rel='noopener noreferrer';const img=make('img');img.src=item.s;img.alt=item.img.alt||'Media thumbnail';a.append(img);thumbs.append(a)}
    text.insertAdjacentElement('afterend',thumbs);parent.classList.add('xcm-grid');text.classList.add('xcm-text');st.parent=parent;st.text=text;st.thumb=thumbs;for(const item of items){const target=collapse(item,p,items);if(target.contains(thumbs)||target.contains(text)||target.contains(control))continue;target.classList.add('xcm-hidden');st.hidden.push(target)}
  }
  function scan(){pending=false;for(const p of posts())try{process(p)}catch(e){console.warn('[X compact media]',e)}}
  function schedule(){if(!pending){pending=true;requestAnimationFrame(scan)}}
  const launch=button('Media layouts',manager);launch.id='xcm-launch';document.body.append(launch);document.addEventListener('click',e=>{if(!e.target.closest('.xcm-menu,.xcm-button'))close()});document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});new MutationObserver(rs=>{if(rs.some(r=>!r.target.closest?.('.xcm-menu,.xcm-control,.xcm-thumbs')))schedule()}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['src','href','data-testid']});setInterval(schedule,1800);schedule();
})();
