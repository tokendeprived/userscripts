// ==UserScript==
// @name ChatGPT History Manager
// @namespace local.history.manager
// @version 5.2.0
// @description Review and clean ChatGPT conversations; optionally delete associated files through the native dialog.
// @match https://chatgpt.com/*
// @grant none
// @updateURL https://raw.githubusercontent.com/tokendeprived/userscripts/main/chatgpt-history-manager.user.js
// @downloadURL https://raw.githubusercontent.com/tokendeprived/userscripts/main/chatgpt-history-manager.user.js
// @run-at document-start
// ==/UserScript==
(async () => {
'use strict';
if(window.top!==window.self)return;
// Capture the worker identifier before the application can rewrite its URL.
const workerMatch=location.hash.match(/^#hm-native-worker=([a-f0-9-]{36})$/i);
const storedWorker=sessionStorage.getItem('hm-native-worker-v52');
const workerKey=workerMatch?.[1] || (window.name.match(/^hm-native-worker-([a-f0-9-]{36})$/i)?.[1]) || (/^[a-f0-9-]{36}$/i.test(storedWorker||'')?storedWorker:null);
if(workerKey){window.name='hm-native-worker-'+workerKey;sessionStorage.setItem('hm-native-worker-v52',workerKey);}
if(document.readyState==='loading')await new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true}));
if(document.getElementById('hm-launch'))return;
const managerHash="#hm-cleanup-manager", standalone=location.pathname==="/"&&location.hash===managerHash;
let rows=[], selected=new Set(), complete=false, busy=false, stop=false, token='', visible=[];
const host=document.createElement('div'); host.id='hm-launch'; document.body.append(host); const root=host.attachShadow({mode:'open'});
root.innerHTML=`<style>
:host{font:14px system-ui;color:#ececec} *{box-sizing:border-box} button,input,select{font:inherit;color:inherit;background:#262626;border:1px solid #494949;border-radius:8px;padding:9px 12px} button{cursor:pointer} button:hover:not(:disabled){filter:brightness(1.2)} button:disabled{opacity:.4;cursor:default} #launch{position:fixed;bottom:22px;right:22px;z-index:2147483647;background:#202020;box-shadow:0 2px 12px #0005} #panel{position:fixed;inset:4vh max(3vw,calc((100vw - 1200px)/2));z-index:2147483647;background:#181818;border:1px solid #555;border-radius:20px;padding:22px;display:flex;flex-direction:column;gap:14px;box-shadow:0 0 0 100vmax #0008;overflow:auto} #panel[hidden]{display:none} .bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap} label{display:flex;gap:7px;align-items:center} h2{margin:0;flex:1;font-size:23px} h3{margin:0 0 9px;font-size:14px} .section{background:#202020;border:1px solid #383838;border-radius:12px;padding:14px} #list{overflow:auto;flex:1;min-height:120px;border:1px solid #444;border-radius:10px} table{width:100%;border-collapse:collapse;text-align:left} td,th{padding:10px;border-bottom:1px solid #333;overflow-wrap:anywhere} th{position:sticky;top:0;background:#252525} #status{white-space:pre-wrap;color:#bbb} .danger{background:#842b32} .primary{background:#eee;color:#171717;border-color:#eee} a{color:inherit;text-decoration:none} a:hover{text-decoration:underline} small{color:#aaa} progress{width:100%;accent-color:#ddd} input[type=checkbox]{accent-color:#aaa} summary{cursor:pointer;color:#bbb} details .bar{margin-top:12px} #search{flex:1;min-width:150px} .spacer{flex:1} .step{color:#aaa;font-size:12px;text-transform:uppercase;letter-spacing:1px} @media(max-width:650px){#panel{inset:1vh 1vw;padding:12px} td,th{padding:5px;font-size:12px}}
.view{display:flex;flex-direction:column;gap:12px;flex:1;min-height:0}.view[hidden]{display:none}.scroll{overflow:auto;flex:1;min-height:140px;border:1px solid #444;border-radius:10px}#panel{background:var(--hm-bg,#181818)}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #8bb9ff;outline-offset:2px}small{line-height:1.45} @media(prefers-color-scheme:light){:host{color:#202124} #panel{--hm-bg:#fff;box-shadow:0 0 0 100vmax #0006} .section,button,input,select,#launch{background:#f4f4f4;border-color:#c8c8c8} th{background:#eee} td,th{border-color:#ddd} #list,.scroll{border-color:#ddd} .primary{background:#242424;color:#fff;border-color:#242424}.danger{background:#9e2934;color:white} #status,small,summary,.step{color:#555}}
</style>
<a id="launch" href="#hm-cleanup-manager">Cleanup manager</a><section id="panel" hidden aria-label="ChatGPT History Manager"><div class="bar"><h2>Cleanup manager <small>v5.2.0</small></h2><a id="close" href="#" aria-label="Return to ChatGPT">Back to ChatGPT</a></div><small>Choose what to keep, review your selection, and clean up your history.</small>
<div class="bar"><strong>Conversations</strong><span class="spacer"></span><button id="stop" disabled>Stop batch</button></div><div id="chats" class="view">
<div class="section"><h3><span class="step">01 · </span>Load your conversations</h3><div class="bar"><button id="load" class="primary">Load history</button><label><input id="archived" type="checkbox">Include archived chats</label></div></div>
<div class="section"><h3><span class="step">02 · </span>Choose what to clean up</h3><div class="bar"><select id="age" aria-label="Conversation age"><option value="0">Any age / custom dates</option><option value="1">Older than 1 month</option><option value="3">Older than 3 months</option><option value="6" selected>Older than 6 months</option><option value="12">Older than 12 months</option></select><select id="field" aria-label="Date basis"><option value="update_time">Last activity</option><option value="create_time">Created</option></select><input id="search" placeholder="Search conversation titles…" aria-label="Search titles"></div><details><summary>Advanced filters & protection</summary><div class="bar"><label>From <input id="from" type="date"></label><label>Through <input id="to" type="date"></label><input id="protect" placeholder="Protected words, comma-separated" aria-label="Protected words"><select id="sort" aria-label="Sort"><option value="old">Oldest first</option><option value="new">Newest first</option><option value="title">Title A–Z</option></select></div><small>Protected words exclude matching titles. Date filters combine with the age filter.</small></details></div>
<div class="bar"><h3 style="margin:0"><span class="step">03 · </span>Review & select</h3><span class="spacer"></span><button id="all">Select all matches</button><button id="none">Clear</button></div><div id="status" role="status">Load history to begin.</div><progress id="progress" hidden></progress><div id="list"><table><thead><tr><th>Select</th><th>Conversation</th><th>Created</th><th>Last activity</th><th>Status</th></tr></thead><tbody id="body"></tbody></table></div>
<div class="section"><h3>Deletion preferences</h3><label><input id="with-files" type="checkbox">Also delete files uploaded or created in these chats</label><small>Off: keep associated files. On: delete associated files when ChatGPT offers that option. Chats with no file option are deleted normally. Shared files may be affected. Archiving never deletes files.</small></div>
<div class="bar"><button id="json">Export JSON</button><button id="csv">Export CSV</button><span class="spacer"></span><button id="preview">Review selection</button><button id="archive">Archive selected</button><button id="delete" class="danger">Delete selected</button></div><small>Deletion is irreversible. Unofficial endpoints; project chats may be missing. Exports contain metadata only. Keep this tab open during a batch. Each deletion is processed separately.</small></div>
</section>`;
const $=id=>root.getElementById(id), status=s=>$('status').textContent=s;
// The dedicated manager tab uses the full viewport, with filters to the left
// and the table and action controls in the workspace. No remote UI resources.
const style=document.createElement('style');
style.textContent=`
:host{font:14px/1.5 system-ui;--hm-line:#414141;--hm-muted:#a6a6a6;--hm-side:#1d1d1d;--hm-hover:#262626;color-scheme:dark}
#launch,#close{display:inline-flex;align-items:center;justify-content:center;text-decoration:none;padding:10px 15px;border:1px solid var(--hm-line);border-radius:8px;font-weight:600;cursor:pointer}
#launch[hidden],#panel[hidden],progress[hidden]{display:none!important}
#panel{inset:0;max-width:none;max-height:none;width:100%;height:100%;border:0;border-radius:0;box-shadow:none;padding:22px 28px 16px;gap:12px;overflow:hidden}
#panel> .bar:first-child{min-height:44px}#panel h2{font-size:26px;letter-spacing:-.6px}#panel h2 small{font-size:12px;font-weight:400;margin-left:6px;letter-spacing:0}
#panel>.bar:nth-of-type(2){border-bottom:1px solid var(--hm-line);padding-bottom:10px}
.view:not([hidden]){display:grid;grid-template-columns: minmax(240px,280px) minmax(0,1fr);gap:22px;min-height:0;overflow:hidden}
.filters{min-height:0;overflow:auto;display:flex;flex-direction:column;gap:20px;padding:4px 17px 4px 0;border-right:1px solid var(--hm-line)}
.filters>.section{border:0;background:transparent;padding:0;border-radius:0}.filters h3{font-size:14px;margin-bottom:12px}
.filters .bar{flex-direction:column;align-items:stretch;gap:10px}.filters input:not([type=checkbox]),.filters select{width:100%;min-width:0}.filters label{flex-wrap:wrap}.filters label input[type=date]{flex:1;min-width:110px}.filters details{margin-top:12px}.filters small{display:block;margin-top:8px}
.workspace{display:flex;flex-direction:column;min-width:0;min-height:0;gap:10px;overflow:hidden}
.workspace>.section{padding:10px 0;border:0;border-radius:0;background:transparent;border-top:1px solid var(--hm-line)}
.workspace>.section h3{margin-bottom:5px}.workspace>.section small{display:block;margin-top:5px}
.workspace>.bar:last-of-type{padding-top:10px;border-top:1px solid var(--hm-line)}
#list,.scroll{min-height:0;flex:1;border-radius:6px;overscroll-behavior:contain}
th:first-child,td:first-child{width:70px;text-align:center}td:nth-child(2){min-width:150px}th,td{padding:10px 12px}tbody tr:hover{background:var(--hm-hover)}
input[type=checkbox]{width:17px;height:17px;flex-shrink:0;cursor:pointer;margin:0}input[type=checkbox]:disabled{cursor:default}
#status{padding:9px 10px;background:var(--hm-side);border:1px solid var(--hm-line);border-radius:8px;font-size:13px;font-variant-numeric:tabular-nums;line-height:1.45;max-height:105px;overflow:auto;flex-shrink:0}

#hm-confirm[hidden]{display:none!important} #hm-confirm{position:fixed;inset:0;z-index:2147483647;background:#0009;display:grid;place-items:center;padding:20px} #hm-confirm .confirm-card{background:var(--hm-bg,#181818);color:inherit;border:1px solid var(--hm-line);border-radius:16px;width:min(560px,100%);padding:24px;display:grid;gap:14px;max-height:90vh;overflow:auto} #hm-confirm h3{font-size:20px;margin:0} #hm-confirm p{margin:0} #hm-confirm input{width:100%} #hm-confirm .bar{justify-content:flex-end} #hm-confirm-list{white-space:pre-wrap;max-height:130px;overflow:auto;color:inherit} @media(prefers-color-scheme:light){#hm-confirm .confirm-card{background:#fff}} 
#close[aria-disabled=true]{opacity:.5;pointer-events:none}
@media(prefers-color-scheme:light){:host{color-scheme:light;--hm-line:#ddd;--hm-muted:#666;--hm-side:#fafafa;--hm-hover:#f6f6f6}}
@media(max-width:850px){#panel{padding:14px;overflow:auto;display:block}#panel>.bar{margin-bottom:12px}#panel>small{display:block;margin-bottom:12px}.view:not([hidden]){display:flex;overflow:visible}.filters{border-right:0;border-bottom:1px solid var(--hm-line);padding:0 0 14px;overflow:visible}.filters .bar{flex-direction:row;align-items:center}.filters .bar>select,.filters .bar>input:not([type=checkbox]){flex:1;min-width:140px;width:auto}.workspace{overflow:visible}#list,.scroll{min-height:200px;max-height:55vh;flex:auto}td,th{padding:8px}.workspace>.bar:last-of-type{position:sticky;bottom:0;background:var(--hm-bg,#181818);padding-bottom:8px}}
`;root.append(style);
for(const id of ['chats']){
 const view=$(id),children=[...view.children];
 const filters=document.createElement('aside');filters.className='filters';filters.setAttribute('aria-label','Filters');
 const workspace=document.createElement('main');workspace.className='workspace';
 for(const el of children.slice(0,2))filters.append(el);
 for(const el of children.slice(2))workspace.append(el);
 view.append(filters,workspace);
}
let previousOverflow='';
function openManager(){previousOverflow=document.documentElement.style.overflow;$('launch').hidden=true;$('panel').hidden=false;document.documentElement.style.overflow='hidden';}
function closeManager(){if(busy)return;$('panel').hidden=true;$('launch').hidden=false;document.documentElement.style.overflow=previousOverflow;}
$('launch').onclick=e=>{e.preventDefault();openManager();};
if(workerKey){$('launch').hidden=true;$('panel').hidden=true;}
else if(standalone){openManager();}
else $('panel').hidden=true;
window.addEventListener('beforeunload',e=>{if(busy){e.preventDefault();e.returnValue='';}});

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function api(path,options={}){
 if(!token){const r=await fetch('/api/auth/session',{credentials:'same-origin'}); if(!r.ok)throw Error('Authentication unavailable'); token=(await r.json()).accessToken; if(!token)throw Error('No session token; sign in again');}
 const r=await fetch(path,{cache:"no-store",signal:AbortSignal.timeout(30000),...options,credentials:'same-origin',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...options.headers}});
 if(!r.ok){if(r.status===401)token='';throw Object.assign(Error('HTTP '+r.status),{status:r.status});} return r;
}
function date(v){const d=new Date(typeof v==='number'&&v<1e12?v*1000:v);return v&&Number.isFinite(+d)?d:null;}
function cutoff(n){const d=new Date(), day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()-n);const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();d.setDate(Math.min(day,last));return d;}
function matches(r){const d=date(r[$('field').value]), n=+$('age').value, title=(r.title||'').toLowerCase();const words=$('protect').value.toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);if(words.some(w=>title.includes(w)))return false;if(!title.includes($('search').value.toLowerCase()))return false;if((n||$('from').value||$('to').value)&&!d)return false;if(n&&d>=cutoff(n))return false;if($('from').value&&d<new Date($('from').value+'T00:00:00'))return false;if($('to').value&&d>new Date($('to').value+'T23:59:59.999'))return false;return true;}
function render(){visible=rows.filter(matches);const f=$('field').value;visible.sort((a,b)=>$('sort').value==='title'?(a.title||'').localeCompare(b.title||''):($('sort').value==='new'?-1:1)*((+date(a[f])||0)-(+date(b[f])||0)));const ids=new Set(visible.map(r=>r.id));selected=new Set([...selected].filter(id=>ids.has(id)));const body=$('body');body.replaceChildren();const frag=document.createDocumentFragment();for(const r of visible){const tr=document.createElement('tr');const cell=()=>tr.appendChild(document.createElement('td'));const c=document.createElement('input');c.type='checkbox';c.checked=selected.has(r.id);c.disabled=busy;c.onchange=()=>{c.checked?selected.add(r.id):selected.delete(r.id);counts();};cell().append(c);const a=document.createElement('a');a.href='/c/'+encodeURIComponent(r.id);a.target='_blank';a.rel='noopener';a.textContent=r.title||'(Untitled)';cell().append(a);for(const v of [r.create_time,r.update_time])cell().textContent=date(v)?.toLocaleString()||'Unknown';cell().textContent=r.is_archived?'Archived':'Active';frag.append(tr);}body.append(frag);if(!visible.length){const tr=body.insertRow();const td=tr.insertCell();td.colSpan=5;td.style.textAlign='center';td.style.padding='32px';td.textContent=complete?'No conversations match these filters.':'Load your history to see conversations here.';}counts();}
function counts(){$('delete').textContent=`Delete ${selected.size} ${$('with-files').checked?'chats + files':'chats only'}`;$('archive').textContent=`Archive ${selected.size} selected`;status(`${rows.length} loaded · ${visible.length} matches · ${selected.size} selected${complete?'':' · Scan incomplete'}`);for(const id of ['delete','archive','preview'])$(id).disabled=busy||!complete||!selected.size;}
function lock(v){busy=v;for(const el of root.querySelectorAll('input,select,button'))if(el.id!=='stop')el.disabled=v;$('stop').disabled=!v;$('progress').hidden=!v;$('close').setAttribute('aria-disabled',String(v));if(!v)render();}
$('close').onclick=e=>{e.preventDefault();closeManager();};$('stop').onclick=()=>{stop=true;status('Stopping after current action…');};
for(const id of ['age','field','from','to','search','protect','sort'])$(id).oninput=render;
$('all').onclick=()=>{selected=new Set(visible.map(r=>r.id));render();};$('none').onclick=()=>{selected.clear();render();};$('archived').onchange=()=>{complete=false;rows=[];selected.clear();render();};
$('load').onclick=async()=>{stop=false;complete=false;rows=[];selected.clear();lock(true);let error='';try{const seen=new Map();for(const archived of ($('archived').checked?[false,true]:[false])){let offset=0;while(!stop){const p=new URLSearchParams({offset:String(offset),limit:'100',order:'updated',is_archived:String(archived)});const data=await (await api('/backend-api/conversations?'+p)).json();if(!Array.isArray(data.items))throw Error('Unexpected response format');const items=data.items;if(!items.length){if(Number.isFinite(data.total)&&offset<data.total)throw Error('Pagination ended early');break;}let added=0;for(const r of items){if(typeof r.id!=='string')throw Error('Missing conversation ID');if(!seen.has(r.id))added++;seen.set(r.id,{...r,is_archived:r.is_archived??archived});}rows=[...seen.values()];offset+=items.length;status(`Loading… ${rows.length} unique conversations`);if(Number.isFinite(data.total)&&offset>=data.total)break;if(!added)throw Error('Pagination repeated; scan incomplete');await sleep(250);}if(stop)break;}complete=!stop;}catch(e){error=e.message;}finally{lock(false);if(error||stop)status(`${error||'Scan stopped'} — ${rows.length} loaded. Reload before deleting.`);}};
function exportFile(type){const data=visible.map(({id,title,create_time,update_time,is_archived})=>({id,title,create_time,update_time,is_archived}));const esc=v=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"';const keys=['id','title','create_time','update_time','is_archived'];const content=type==='json'?JSON.stringify(data,null,2):[keys.join(','),...data.map(r=>keys.map(k=>esc(r[k])).join(','))].join('\r\n');const url=URL.createObjectURL(new Blob([content],{type:type==='json'?'application/json':'text/csv'}));const a=document.createElement('a');a.href=url;a.download='chatgpt-history-'+new Date().toISOString().slice(0,10)+'.'+type;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('json').onclick=()=>exportFile('json');$('csv').onclick=()=>exportFile('csv');
function targets(){return rows.filter(r=>selected.has(r.id)&&matches(r));}
$('with-files').onchange=counts;
$('preview').onclick=()=>{const t=targets();alert(`Dry run: ${t.length} conversations selected. Files: ${$('with-files').checked?'delete associated files where offered; individual files not inventoried':'keep files'}. No changes made.\n\n`+t.slice(0,30).map(r=>r.title||'(Untitled)').join('\n')+(t.length>30?'\n… review remaining titles in the table.':''));};

// Native chat deletion: no undocumented file-delete flag is guessed.
const NATIVE={header:'#conversation-header-actions [data-testid="conversation-options-button"]',menu:'[data-testid="delete-chat-menu-item"]',dialog:'[role="dialog"], [role="alertdialog"], dialog, [data-testid="modal-delete-conversation-confirmation"]',confirm:'[data-testid="delete-conversation-confirm-button"]'};
const norm=v=>String(v||'').replace(/\s+/g,' ').trim().toLowerCase();
const fileLabel=/\balso delete\s+(?:[\d,.]+\s+)?files?\s+uploaded or created in this chat\b/i;
function isShown(el){return !!(el&&el.isConnected&&el.getClientRects().length&&el.ownerDocument.defaultView.getComputedStyle(el).visibility!=='hidden');}
function one(scope,sel){const a=[...scope.querySelectorAll(sel)].filter(isShown);return a.length===1?a[0]:null;}
function checked(el){if(el.matches('input[type="checkbox"]'))return el.indeterminate?null:el.checked;const s=el.getAttribute('aria-checked')??el.getAttribute('data-state');return ['true','checked'].includes(s)?true:['false','unchecked'].includes(s)?false:null;}
function nativeFileControl(dialog){const out=[];for(const e of dialog.querySelectorAll('input[type="checkbox"], [role="checkbox"]')){if(!isShown(e)&&!e.labels?.length)continue;const labels=[e.getAttribute('aria-label'),...Array.from(e.labels||[],l=>l.textContent),e.closest('label')?.textContent,...(e.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>e.ownerDocument.getElementById(id)?.textContent)];if(labels.some(l=>fileLabel.test(norm(l))))out.push(e);}return out.length===1?out[0]:null;}
async function waitFor(fn,desc,ms=45000,canStop=true){const until=Date.now()+ms;while(Date.now()<until){if(canStop&&stop)throw Error('Stopped before confirmation');const value=fn();if(value)return value;await sleep(250);}throw Error('Timed out: '+desc);}
async function nativeDelete(r,withFiles,stage,permit){
 if(!/^[a-zA-Z0-9_-]+$/.test(r.id))throw Error('Invalid chat ID');
 const path='/c/'+r.id;const d=document;
 const assertRoute=()=>{if(location.pathname!==path)throw Error('Target chat changed; no further clicks');};
 assertRoute();stage('Finding the conversation menu…');
 const trigger=await waitFor(()=>{assertRoute();const h=one(d,NATIVE.header);if(h)return h;const links=[...d.querySelectorAll('a[href]')].filter(a=>{try{return new URL(a.href).pathname===path&&isShown(a);}catch{return false;}});for(const a of links){const row=a.closest('[data-sidebar-item="true"],li,[data-testid^="history-item-"]')||a;const b=one(row,'button[data-conversation-options-trigger],button[data-testid*="options"]')||one(a,'button[data-testid*="options"]');if(b)return b;}return null;},'exact chat options menu');
 assertRoute();if(one(d,NATIVE.menu))throw Error('Unexpected already-open delete menu');trigger.click();stage('Opening the native Delete menu…');
 await sleep(600);assertRoute();
 if(!one(d,NATIVE.menu)&&trigger.getAttribute('aria-expanded')!=='true'){
  trigger.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerType:'mouse',button:0,buttons:1,isPrimary:true}));
 }
 const menu=await waitFor(()=>{assertRoute();return one(d,NATIVE.menu);},'native Delete menu item');
 if(stop)throw Error('Stopped before confirmation');menu.click();stage('Reading the native confirmation dialog…');
 const dialog=await waitFor(()=>{assertRoute();const c=one(d,NATIVE.confirm);return c?.closest(NATIVE.dialog);},'native delete confirmation');
 // Let conditional file controls render before inspecting the dialog.
 await sleep(1000);assertRoute();
 function inspectFileOption(){
  const control=nativeFileControl(dialog);
  const controls=[...dialog.querySelectorAll('input[type="checkbox"], [role="checkbox"]')];
  if(!control&&(controls.length||fileLabel.test(norm(dialog.textContent))||/\balso delete\b[^.]{0,80}\b(?:files?|attachments?)\b/.test(norm(dialog.textContent))))throw Error('Unexpected file-related confirmation or checkbox; nothing confirmed for this chat.');
  if(control&&controls.some(e=>e!==control&&!control.contains?.(e)&&!e.contains?.(control)))throw Error('Unexpected additional checkbox; nothing confirmed for this chat.');
  return control;
 }
 let checkbox=inspectFileOption();const hadFileOption=!!checkbox;
 if(checkbox){if(checked(checkbox)===null)throw Error('Cannot read native file checkbox');if(checked(checkbox)!==withFiles){if(checkbox.disabled||checkbox.getAttribute('aria-disabled')==='true')throw Error('File checkbox disabled');checkbox.click();await sleep(250);}}
 assertRoute();if(stop)throw Error('Stopped before confirmation');
 checkbox=inspectFileOption();
 if(!!checkbox!==hadFileOption||(checkbox&&checked(checkbox)!==withFiles))throw Error('Cannot verify native file checkbox state');
 stage('Waiting for manager permission to confirm…');await permit();
 assertRoute();if(stop)throw Error('Stopped before confirmation');
 checkbox=inspectFileOption();if(!!checkbox!==hadFileOption||(checkbox&&checked(checkbox)!==withFiles))throw Error('File checkbox changed before confirmation');
 const confirmButton=one(dialog,NATIVE.confirm);if(!confirmButton||!isShown(confirmButton)||confirmButton.disabled||confirmButton.getAttribute('aria-disabled')==='true')throw Error('Native confirmation unavailable');
 const result={files:hadFileOption?(withFiles?'requested':'kept'):'not offered'};
 // Notify before the click because the native app may immediately navigate.
 stage('Submitting native deletion…',result);confirmButton.click();
}
async function verifyRemoved(id){
 const deadline=Date.now()+25000;
 while(Date.now()<deadline){await sleep(1000);try{const data=await(await api('/backend-api/conversation/'+encodeURIComponent(id))).json();if(data?.is_visible===false)return;}catch(e){if(e.status===404||e.status===410)return;throw Error('Deletion may have been submitted, but verification failed: '+e.message);}}
 throw Error('Deletion may have been submitted, but chat removal could not be verified. Reload and inspect before retrying.');
}
// An unpredictable, per-batch channel connects two same-origin tabs without window.opener.
function workerMain(){
 const channel=new BroadcastChannel('hm-cleanup-'+workerKey);let active=null,nav=null,permitId=null,ended=false;
 const marker='hm-last-job-'+workerKey;
 const announce=(type,job,extra={})=>channel.postMessage({type,job,...extra});
 channel.onmessage=async({data:m})=>{
  if(!m||typeof m!=='object')return;
  if(m.type==='stop'){stop=true;ended=true;return;}
  if(m.type==='close'){stop=true;ended=true;channel.close();window.name='';sessionStorage.removeItem('hm-native-worker-v52');try{window.close();}catch{}return;}
  if(ended)return;
  if(m.type==='permit'&&m.job===active){permitId=m.job;return;}
  if(m.type!=='job'||typeof m.job!=='string'||!(/^[a-zA-Z0-9_-]+$/).test(m.id)||typeof m.withFiles!=='boolean'||active||sessionStorage.getItem(marker)===m.job)return;
  if(location.pathname!=='/c/'+m.id){
   if(nav!==m.job){nav=m.job;
    const navKey='hm-nav-'+workerKey, previous=JSON.parse(sessionStorage.getItem(navKey)||'null'), attempts=previous?.job===m.job?previous.attempts+1:1;
    if(attempts>2){announce('error',m.job,{message:'ChatGPT redirected away from the selected conversation ('+m.id+'). No deletion confirmed for this chat.'});return;}
    sessionStorage.setItem(navKey,JSON.stringify({job:m.job,attempts}));announce('stage',m.job,{message:'Opening selected conversation (attempt '+attempts+')…'});location.assign('/c/'+encodeURIComponent(m.id)+'#hm-native-worker='+workerKey);
   }return;
  }
  active=m.job;sessionStorage.setItem(marker,m.job);stop=false;permitId=null;
  const stage=(message,result)=>announce(result?'submitted':'stage',m.job,{message,result});
  try{await nativeDelete({id:m.id},m.withFiles,stage,async()=>{
   announce('confirm-ready',m.job);await waitFor(()=>permitId===m.job,'manager permission',15000);});}
  catch(e){announce('error',m.job,{message:e?.message||String(e)});}
  finally{active=null;}
 };
}
function managerWorker(first){
 const key=crypto.randomUUID(), channel=new BroadcastChannel('hm-cleanup-'+key);
 const url='/c/'+encodeURIComponent(first.id)+'#hm-native-worker='+key;
 let windowRef;try{windowRef=window.open(url,'hm-native-worker-'+key);}catch(e){channel.close();throw Error('Cannot open deletion tab: '+e.message);}
 if(!windowRef){channel.close();throw Error('Browser blocked the deletion tab. Allow popups for chatgpt.com and retry. No changes made.');}
 return {channel, close(){channel.postMessage({type:'close'});channel.close();try{windowRef.close();}catch{}}, run(r,withFiles,onStage){
  return new Promise((resolve,reject)=>{
   const job=crypto.randomUUID();let submitted=false,permitted=false,done=false;
   const finish=(error,value)=>{if(done)return;done=true;clearInterval(tick);clearTimeout(timeout);channel.onmessage=null;error?reject(error):resolve(value);};
   const send=()=>{if(stop&&!permitted){channel.postMessage({type:'stop'});finish(Error('Stopped before confirmation'));return;}if(!permitted)channel.postMessage({type:'job',job,id:r.id,withFiles});};
   channel.onmessage=({data:m})=>{if(!m||m.job!==job||done)return;
    if(m.message)onStage(m.message);
    if(m.type==='error')finish(Error(m.message||'Native deletion error'));
    if(m.type==='confirm-ready'&&!permitted){if(stop){channel.postMessage({type:'stop'});finish(Error('Stopped before confirmation'));}else{permitted=true;channel.postMessage({type:'permit',job});}}
    if(m.type==='submitted'){submitted=true;finish(null,m.result);}
   };
   const timeout=setTimeout(()=>{channel.postMessage({type:'stop'});finish(Error(permitted||submitted?'Deletion outcome uncertain; reload history before retrying.':'Deletion tab did not finish. Check that Tampermonkey runs on chatgpt.com and the tab loaded.'));},160000);
   const tick=setInterval(send,750);send();
  });
 }};
}
// One explicit button confirmation. No typing or browser prompt.
const confirmBox=document.createElement('div');confirmBox.id='hm-confirm';confirmBox.hidden=true;
confirmBox.innerHTML='<section class="confirm-card" role="dialog" aria-modal="true" aria-label="Confirm cleanup"><h3 id="hm-confirm-title"></h3><p id="hm-confirm-warning"></p><div id="hm-confirm-list"></div><div class="bar"><button id="hm-confirm-cancel">Cancel</button><button id="hm-confirm-go" class="danger">Confirm</button></div></section>';root.append(confirmBox);
let pending=null;
function closeConfirmation(){confirmBox.hidden=true;pending=null;}
$('hm-confirm-cancel').onclick=closeConfirmation;
confirmBox.addEventListener('keydown',e=>{if(e.key==='Escape')closeConfirmation();});
$('hm-confirm-go').onclick=()=>{if(!pending||busy)return;const job=pending;closeConfirmation();void execute(job).catch(e=>{lock(false);status('Error: '+(e?.message||e));console.error('[History Manager]',e);});};
function mutate(action){
 if(busy||!complete)return;const t=targets().filter(r=>action!=='archive'||!r.is_archived);if(!t.length)return;
 const withFiles=$('with-files').checked;
 const warning=action==='delete'?(withFiles?'Deletion is irreversible. Associated files will be deleted when ChatGPT offers the native option. A separate deletion tab is required.':'Deletion is irreversible. Associated files are not explicitly targeted.'):'Archived chats can be restored in Settings.';
 pending={action,t,withFiles};$('hm-confirm-title').textContent=(action==='delete'?'Delete ':'Archive ')+t.length+' conversations?';$('hm-confirm-warning').textContent=warning;$('hm-confirm-list').textContent=t.slice(0,8).map(r=>r.title||'(Untitled)').join('\n')+(t.length>8?'\n…':'');$('hm-confirm-go').textContent=(action==='delete'?'Delete ':'Archive ')+t.length+(action==='delete'&&withFiles?' chats + files':' chats');confirmBox.hidden=false;$('hm-confirm-cancel').focus();
}
async function execute({action,t,withFiles}){
 stop=false;let worker=null;
 if(action==='delete'&&withFiles){try{worker=managerWorker(t[0]);}catch(e){status(e.message);return;}}
 lock(true);let done=0,failed='',fileRequested=0,noFileOption=0;const progress=$('progress');progress.max=t.length;progress.value=0;
 try{for(const r of t){if(stop)break;const stage=msg=>status(`${action}: ${done}/${t.length} verified\nCurrent: ${r.title||r.id}\n${msg}`);stage(action==='delete'?(withFiles?'Connecting to the deletion tab…':'Sending chat deletion request…'):'Archiving…');try{
 if(action==='delete'){
 let result={files:'not requested'};
 if(withFiles){result=await worker.run(r,true,stage);}
 else{
  // Chat-only deletion uses the conversation visibility endpoint; no file-delete request.
  const response=await api('/backend-api/conversation/'+encodeURIComponent(r.id),{method:'PATCH',body:JSON.stringify({is_visible:false})});
  const data=await response.json().catch(()=>null);
  if(data?.success===false)throw Error('Chat deletion rejected by server');
 }
 stage('Checking that ChatGPT removed the conversation…');await verifyRemoved(r.id);if(result.files==='requested')fileRequested++;if(result.files==='not offered')noFileOption++;rows=rows.filter(x=>x.id!==r.id);
 }else{const a=await(await api('/backend-api/conversation/'+encodeURIComponent(r.id),{method:'PATCH',body:JSON.stringify({is_archived:true})})).json();if(a.success!==true)throw Error('Archive response not confirmed');r.is_archived=true;}
 selected.delete(r.id);done++;progress.value=done;await sleep(1800);
 }catch(e){failed=`${r.title||r.id}: ${e.message}`;console.error('[History Manager]',e);break;}}}finally{if(failed)complete=false;if(worker)worker.close();lock(false);status(`${done}/${t.length} ${action==='delete'?'chat removals verified':'archives acknowledged'} · ${t.length-done} not verified${stop?' · Stopped':''}${action==='delete'&&withFiles?'\n'+fileRequested+' chats: file deletion requested; individual file removal not independently verified. '+noFileOption+' chats: no file option offered.':''}${failed?'\nStopped on: '+failed:''}\nReload history to check results.`);}}
$('archive').onclick=()=>mutate('archive');$('delete').onclick=()=>mutate('delete');
if(workerKey)workerMain();else render();
})();
