// Only the selected chart and its additive scene are mounted for battle.
const status = document.querySelector('#song-load');
const retry = document.querySelector('#song-retry');
const statusText = status.querySelector('span');

const assetBase = '/';
let encodings = new Map(), versions = new Map();
export function configureAssets(config) {
  const base = config.assetBase;
  if (!config.hosted )
    throw new Error('游戏资源来源无效');
  const variants = new Map(Object.entries(config.encoded || {}));
  for (const [key,code] of variants) {
    if (!base || !/^(?:(?:bundle|stage)\/[a-z0-9_]+|chart\/music\d{4}\/\d{4}_\d{2}\.ogkr|clip\/\d+)$/.test(key) ||
        typeof code!=='string' || !/^[a-f0-9]{24}$/.test(code)) throw new Error('资源编码无效');
  }
  const objects = new Map(Object.entries(config.objectVersions || {}));
  for (const [key,suffix] of objects) {
    if (!base || !/^(?:chart\/music(\d{4})\/\1_(?:00|01|02|03|10)\.ogkr|stage\/st_\d{4}|sound\/web_audio\.json)$/.test(key) ||
        typeof suffix!=='string' || !/^[a-f0-9]{24}$/.test(suffix) ||
        !(config.tracks?.[key]?.[1] || config.bootHashes?.[key])?.startsWith(suffix))
      throw new Error('资源版本无效');
  }
  versions = objects;
  encodings = variants;
  window.ongBundleURL = key => new URL(assetURL(key),location.href).href;
}
function assetURL(path) {
  if (!/^(?:Build\/parts|bundle|chart|clip|stage|cards|sound)\/[A-Za-z0-9_-][A-Za-z0-9_.\/-]*(?:\?bytes=\d+)?$/.test(path) ||
      path.includes('..') || path.includes('//')) throw new Error('资源路径无效');
  const key = path.split('?',1)[0], suffix = versions.get(key);
  return assetBase+(suffix ? key+'-v-'+suffix+path.slice(key.length) : path);
}

async function verify(bytes, size, expectedHash) {
  if (bytes.byteLength !== size) throw new Error('下载不完整');
  if (expectedHash) {
    const digest = await crypto.subtle.digest('SHA-256',bytes);
    const actual = Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    if (actual !== expectedHash) throw new Error('文件校验失败');
  }
  return bytes;
}

// A stage can keep a shared HTTP connection busy while small UI requests
// are queued behind it. Treat incoming bytes anywhere in this batch as
// progress. Bookkeeping alone (including starting retries) never extends it.
export class TransferBatch {
  constructor(report, quickRetry=false) {
    this.report = report;
    this.quickRetry = quickRetry;
    this.counts = new Map();
    this.total = this.done = this.lastByte = 0;
    this.percent = -1;
  }
  expect(url,size) {
    if (this.counts.has(url)) return;
    this.counts.set(url,0);
    this.total += size;
  }
  update(url,count,attempt=0) {
    const delta = count-this.counts.get(url);
    if (delta>0) this.lastByte = performance.now();
    this.counts.set(url,count);
    this.done += delta;
    const percent = Math.min(99,Math.floor(100*this.done/this.total));
    if (this.percent!==percent || (attempt && !count)) this.report(percent,attempt);
    this.percent = percent;
  }
}

// Only build chunks and shared, public assets with a trusted digest can
// enter persistent storage. No user-selected cards, sessions or profile data.
const cacheName = 'ong-shared-v1';
let cachePromise;
async function sharedCache() {
  if (!globalThis.caches) return;
  cachePromise ??= caches.open(cacheName).catch(()=>undefined);
  return cachePromise;
}
async function cached(url,desc,cache,key) {
  if (!cache) return;
  try {
    const hit = await cache.match(key);
    if (hit) return await verify(new Uint8Array(await hit.arrayBuffer()),...desc);
  } catch { await cache.delete(key).catch(()=>{}); }
}

export async function download(url, [size, hash], reload=false, batch=null, range=null, shared=false, signal=null) {
  if (shared && hash && !range && !reload && globalThis.caches) {
    const cache = await sharedCache();
    const key = new URL('/shared/'+hash,location.origin).href;
    const hit = await cached(url,[size,hash],cache,key);
    if (hit) {
      batch?.expect(url,size);
      batch?.update(url,size);
      return hit;
    }
    const bytes = await download(url,[size,hash],false,batch);
    if (cache) cache.put(key,new Response(bytes)).catch(()=>{});
    return bytes;
  }
  let error;
  const [key,suffix]=url.split('?');
  const code=hash && !range && !reload && encodings.get(key);
  const variant=code && key+'-br-'+code+(suffix?'?'+suffix:'');
  batch?.expect(url,size);
  for (let attempt=0; attempt<3; attempt++) {
    if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
    const controller = new AbortController();
    const superseded = () => controller.abort();
    signal?.addEventListener('abort',superseded,{once:true});
    // Read a variant only on the first attempt. Verify decoded bytes
    // against the canonical digest before handing them to Unity.
    const coded = !attempt && variant;
    const isMenu = batch?.menu;
    const idle = isMenu ? [10000,18000,26000][attempt] : batch?.quickRetry && url.startsWith('bundle/') ? [15000,45000,90000][attempt] : 90000;
    let touched = performance.now();
    function checkIdle() {
      const remaining = idle-(performance.now()-Math.max(touched,isMenu ? 0 : batch?.lastByte || 0));
      if (remaining<=0) controller.abort();
      else timer = setTimeout(checkIdle,remaining);
    }
    let timer = setTimeout(checkIdle,idle);
    function received(count) {
      if (count>0) touched = performance.now();
      batch?.update(url,count,attempt);
    }
    try {
      received(0);
      const response = await fetch(assetURL(range ? range.file : coded || url), {
        credentials:'omit', headers:range ? {Range:range.request} : undefined,
        referrerPolicy:assetBase ? 'origin' : 'no-referrer',
        redirect:'error', cache:attempt>(variant?1:0) || reload ? 'reload' : 'default',
        signal:controller.signal, priority:batch?.nearby ? 'low' : 'auto'
      });
      if (response.status!==(range ? 206 : 200) ||
          (range && response.headers.get('Content-Range')!==range.response)) {
        await response.body?.cancel();
        if (response.status===404 && !coded) break;
        throw new Error('HTTP '+response.status);
      }
      if (!response.body) {
        const data = await verify(new Uint8Array(await response.arrayBuffer()),size,hash);
        received(data.length);
        return data;
      }
      const bytes = new Uint8Array(size);
      const reader = response.body.getReader();
      let offset = 0;
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        if (offset+value.length>size) {
          controller.abort();
          throw new Error('下载长度异常');
        }
        bytes.set(value,offset);
        offset += value.length;
        received(offset);
      }
      if (offset!==size) throw new Error('下载不完整');
      return await verify(bytes,size,hash);
    } catch (e) {
      if (signal?.aborted) throw e;
      error = e;
      if (!coded && attempt<2) await new Promise(resolve=>setTimeout(resolve,300*(attempt+1)));
    } finally {
      signal?.removeEventListener('abort',superseded);
      clearTimeout(timer);
    }
  }
  throw error || new Error('缺少资源');
}

// Decompression is limited to the exact audited unpacked size.
async function gunzip(bytes,size) {
  const out=new Uint8Array(size);
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader=stream.getReader();
  let offset=0;
  while (true) {
    const {value,done}=await reader.read();
    if (done) break;
    if (value.length>size-offset) {
      await reader.cancel();
      throw new Error('资源长度异常');
    }
    out.set(value,offset);
    offset+=value.length;
  }
  if (offset!==size) throw new Error('资源包不完整');
  return out;
}

// Keep the small, versioned release descriptor in the document. The
// public catalogue can then use the same endpoint and cache as the game.
export async function catalogue(meta) {
  const base=meta.dataset.base;
  configureAssets({assetBase:base,hosted:true});
  const [name,size,hash,length,digest]=meta.content.split('|');
  if (!/^Build\/parts\/catalogue-[a-f0-9]{24}$/.test(name) ||
      ![hash,digest].every(h=>/^[a-f0-9]{64}$/.test(h)) ||
      ![size,length].every(n=>Number.isSafeInteger(+n) && n>0 && n<4*1024*1024))
    throw new Error('资源目录错误');
  let raw;
  try {
    const loading=new TransferBatch(()=>{},true);
    loading.menu=true;
    const zipped=await download(name,[+size,hash],false,loading,null,true);
    raw=await gunzip(zipped,+length);
    await verify(raw,+length,digest);
  } catch {
    // A deployment retains the identical public manifest for recovery.
    const res=await fetch('runtime.json',{cache:'no-store',credentials:'omit',redirect:'error'});
    if (!res.ok) throw new Error('资源目录暂不可用');
    raw=await verify(new Uint8Array(await res.arrayBuffer()),+length,digest);
  }
  const info=JSON.parse(new TextDecoder().decode(raw));
  if (digest!=='0356c0dd33ddfa2149481715b136172e04b6207c04dc6613a905274eccbda96f' || !info.hosted || info.account!==false) throw new Error('目录版本错误');
  info.assetBase = assetBase;
  return info;
}

// Build jobs only when every member of a shared pack is needed right now.
// Ranges, charts, selected tracks and user-dependent cards never enter a pack.
export function packJobs(packs, members, batch) {
  const jobs=[];
  for (const [path,size,hash,keys] of packs || []) {
    if (!keys.every(key=>members.has(key))) continue;
    const items=keys.map(key=>[key,members.get(key)]);
    const total=items.reduce((n,[key,member])=>n+member.size,0);
    if (!/^Build\/parts\/common-[a-f0-9]{24}$/.test(path) || total>7*1024*1024 ||
        new Set(keys).size!==keys.length || !items.every(([key,item])=>
          /^(?:bundle|sound)\//.test(key) && /^[a-f0-9]{64}$/.test(item.hash)))
      throw new Error('共享资源清单无效');
    for (const key of keys) members.delete(key);
    batch.expect(path,size);
    jobs.push(async ()=>{
      let data;
      try {
        const packed=await download(path,[size,hash],false,batch,null,true);
        const raw=await gunzip(packed,total);
        let offset=0;
        data=await Promise.all(items.map(([key,member])=>{
          const bytes=raw.slice(offset,offset+member.size);
          offset+=member.size;
          return verify(bytes,member.size,member.hash);
        }));
      } catch {
        // Fail over to the separately audited originals in case a pack is unavailable.
        // Register all replacement work before reporting completion of
        // the pack. Allow a few independent requests on slow connections.
        for (const [key,member] of items) batch.expect(key,member.size);
        batch.update(path,size);
        await runJobs(items.map(([key,member])=>async()=>{
          member.store(await download(key,[member.size,member.hash],false,batch,null,true));
        }),3);
        return;
      }
      for (let i=0;i<items.length;i++) items[i][1].store(data[i]);
    });
  }
  return jobs;
}

export async function runJobs(jobs,workers) {
  let next=0;
  async function worker() {
    while (next<jobs.length) await jobs[next++]();
  }
  const results=await Promise.allSettled(Array.from({length:Math.min(jobs.length,workers)},worker));
  const failed=results.find(r=>r.status==='rejected');
  if (failed) throw failed.reason;
}

// Original Option textures use a separate, content-addressed range index.
// Do not reorder or overwrite any active A000 pack or card.
export function addOptionArt(deck,extra) {
  if (!Array.isArray(deck?.packs) || !deck.items || !Array.isArray(extra?.packs) || !extra.items)
    throw new Error('卡面索引无效');
  const base=deck.packs.length;
  const entries=Object.entries(extra.items);
  for (const [name,n] of extra.packs) {
    if (!/^illust-[a-f0-9]{24}$/.test(name) || !Number.isSafeInteger(n) || n<1 || n>32*1024*1024)
      throw new Error('卡面资源包无效');
  }
  for (const [name,[size,hash,pack,offset]] of entries) {
    if (!/^ui_(?:card_(?:(?:chara|icon)_)?\d{6}(?:_[sp])?|chapter_(?:bt|chara)_\d{5})$/.test(name) ||
        Object.hasOwn(deck.items,name) || !/^[a-f0-9]{64}$/.test(hash) ||
        ![size,pack,offset].every(Number.isSafeInteger) || size<1 || pack<0 ||
        pack>=extra.packs.length || offset<0 || offset+size>extra.packs[pack][1])
      throw new Error('卡面资源范围无效');
  }
  deck.packs.push(...extra.packs);
  for (const [name,[size,hash,pack,offset]] of entries)deck.items[name]=[size,hash,pack+base,offset];
}

export function installSongs(config, loadAudio) {
  const available = new Map(), pending = new Map(), windowTransfers = new Map();
  let currentWindow = null;
  const recent = new Map();
  let memory = 0;
  const groups = config.groups || {};
  const boot = config.bundles.sizes;
  const menu = config.account ? groups.accountChapter : groups.chapter;
  const team = config.account ? groups.accountBattle : groups.team;
  const selector = groups.selector || {};
  const deck = config.account ? config.deck : config.guestArt;
  const namesFor = name => selector[name] || menu?.[name] || team?.[name] || groups.models?.[name] || deck?.items[name];

  window.ongCardRange = name => {
    const desc = deck?.items[name];
    if (desc?.length!==4) return;
    const [size,,id,offset] = desc;
    const [file,total] = deck.packs[id];
    const folder = /^illust-[a-f0-9]{24}$/.test(file) ? 'Build/parts/' : 'cards/';
    if (!/^(?:pack|illust)-[a-f0-9]{24}$/.test(file) || !Number.isSafeInteger(offset) ||
        offset<0 || offset+size>total) throw new Error('卡面索引错误');
    const slice = offset+'-'+(offset+size-1);
    return {file:folder+file,length:size,request:'bytes='+slice,response:'bytes '+slice+'/'+total};
  };
  // Files mounted with canOwn:true need their own storage. The small,
  // bounded LRU survives native unloads when browsing back and forth.
  function remember(name,data) {
    if (recent.has(name)) {
      memory -= recent.get(name).length;
      recent.delete(name);
    }
    recent.set(name,data);
    memory += data.length;
    while (memory>40*1024*1024) {
      const first = recent.keys().next().value;
      memory -= recent.get(first).length;
      recent.delete(first);
    }
  }
  window.ongBundleReady = name => available.has(name) || recent.has(name);
  window.ongTakeBundle = name => {
    const bytes = available.get(name) || recent.get(name);
    if (!bytes) return;
    available.delete(name);
    if (!/^(?:ui_|fx_chapter_bg_)/.test(name)) return bytes;
    remember(name,bytes);
    return bytes.slice();
  };
  function needed(names,group={}) {
    const items = new Map();
    const add = name=>{
      if (items.has(name) || Object.hasOwn(boot,name)) return;
      const desc = group[name] || namesFor(name);
      if (!desc) return;
      items.set(name,desc);
      for (const dep of deck?.dependencies?.[name] || config.modelDeps?.[name] || []) add(dep);
    };
    for (const name of names) add(name);
    return Array.from(items);
  }
  // An optional transfer can become a visible one as the player scrolls.
  // Share the same hash-checked bytes, including a card range, with the
  // foreground. Never use the progress or retry UI for look-ahead work.
  const sideJobs = new Set();
  let sideQueue = [], windowTimer, stopped = false;
  function bundleJob(name,size,hash,store,batch,shared) {
    if (pending.has(name)) return pending.get(name);
    const path = 'bundle/'+name;
    const range = window.ongCardRange(name);
    const controller = batch.window ? new AbortController() : null;
    if (controller) windowTransfers.set(name,controller);
    const task = download(path,[size,hash],false,batch,range,shared,controller?.signal)
      .then(bytes=>{ if (!stopped && !controller?.signal.aborted) store(bytes); })
      .finally(()=>{
        if (pending.get(name)===task) pending.delete(name);
        if (controller && windowTransfers.get(name)===controller) windowTransfers.delete(name);
      });
    pending.set(name,task);
    return task;
  }
  function pumpSides() {
    while (!stopped && sideQueue.length && sideJobs.size<3) {
      const [name,[size,hash]] = sideQueue.shift();
      if (pending.has(name) || available.has(name) || recent.has(name)) continue;
      const batch = new TransferBatch(()=>{},true);
      batch.menu = batch.window = batch.nearby = true;
      const task = bundleJob(name,size,hash,data=>remember(name,data),batch,false);
      sideJobs.add(task);
      task.catch(()=>{}).finally(()=>{ sideJobs.delete(task); pumpSides(); });
    }
  }
  function setSides(entries,extra) {
    const keep = new Set(entries.map(([key])=>key));
    sideQueue = [];
    if (extra && !globalThis.navigator?.connection?.saveData) {
      // Two nearby detail pairs and up to six extra small tiles per side.
      // Skip excess bytes on slow links. Unselected music, scenes and
      // full charts are deliberately not part of this queue.
      let budget = /(^|-)2g$/.test(globalThis.navigator?.connection?.effectiveType) ? 512*1024 : 6*1024*1024;
      for (const [name,desc] of needed(extra.split(','))) {
        if (keep.has(name) || available.has(name) || recent.has(name) || desc[0]>budget) continue;
        if (!/^(?:ui_(?:jacket_\d+_s|card_(?:chara_\d+|icon_\d+_s)|jewel_\d+|rights_\d{3})|fx_chapter_bg_\d+)$/.test(name)) continue;
        budget -= desc[0];
        keep.add(name);
        sideQueue.push([name,desc]);
      }
    }
    for (const [key,controller] of windowTransfers) {
      if (keep.has(key)) continue;
      pending.delete(key);
      windowTransfers.delete(key);
      controller.abort();
    }
  }
  window.ongStopWindows = () => {
    stopped = true;
    clearTimeout(windowTimer);
    currentWindow = null;
    setSides([],null);
  };
  async function prepare(entries, batch, workers=6, shared=false) {
    const members=new Map();
    for (const [name,[size,hash]] of entries) {
      if (available.has(name) || recent.has(name)) continue;
      members.set('bundle/'+name,{name,size,hash,store:data=>{
        if (batch.window) remember(name,data);
        else available.set(name,data);
      }});
    }
    const kind=shared ? (config.account?'accountChapter':'chapter') : (config.account?'accountBattle':'team');
    const jobs=packJobs(batch.window || batch.result ? null : config.packs?.[kind],members,batch);
    for (const [path,{name,size,hash,store}] of members) {
      batch.expect(path,size);
      jobs.push(async ()=>{
        if (batch.window && currentWindow!==batch) return;
        if (!available.has(name) && !recent.has(name)) {
          const task = bundleJob(name,size,hash,store,batch,shared);
          await task;
        }
        batch.update(path,size);
      });
    }
    await runJobs(jobs,workers);
  }
  function showRetry(message,action) {
    statusText.textContent = message;
    status.hidden = retry.hidden = false;
    retry.onclick = () => {
      retry.hidden = true;
      retry.onclick = null;
      document.querySelector('#unity').focus();
      action();
    };
  }

  // Prefetch at the title. Foreground progress only appears if the player
  // reaches the transition before this background transfer has finished.
  let phase = 'idle', foreground = false, progress = '';
  function report(percent,attempt) {
    progress = (attempt ? '正在重试选曲资源' : '正在载入选曲界面')+'  '+percent+'%';
    if (foreground) statusText.textContent = progress;
  }
  function failedMenu() {
    if (!foreground) return;
    showRetry('选曲界面资源加载失败，请检查网络。',()=>{
      phase = 'idle';
      window.ongGuestChapter();
    });
  }
  window.ongResultArt = () => {
    setSides([],null);
    if (config.account || !groups.guestResult) return;
    const batch = new TransferBatch(()=>{}, true);
    batch.result = true;
    prepare(needed(Object.keys(groups.guestResult),groups.guestResult),batch,3).catch(()=>{});
  };
  window.ongGuestChapter = (background=false) => {
    if (phase==='ready') return;
    if (!background) {
      foreground = true;
      status.hidden = false;
      statusText.textContent = progress || '正在载入选曲界面…';
    }
    if (phase==='failed') return failedMenu();
    if (phase!=='idle') return;
    phase = 'loading';
    const batch = new TransferBatch(report,true);
    batch.menu = true;
    const entries = needed(Object.keys(menu || {}),menu);
    prepare(entries,batch,6,true).then(()=>{
      phase = 'ready';
      if (foreground) status.hidden = true;
      foreground = false;
    }).catch(()=>{
      phase = 'failed';
      failedMenu();
    });
  };
  // An account's active deck is known while the original client is
  // still requesting inventory. Warm just these UI images in parallel.
  // Never put them in shared Cache Storage. Recheck for a missed or failed
  // request at the normal transition, without repeating any account call.
  let deckImages = '';
  window.ongWarmDeck = names => {
    if (!config.account || !names) return;
    deckImages = names;
    const batch = new TransferBatch(()=>{},true);
    batch.menu = true;
    prepare(needed(names.split(',')),batch,3).catch(()=>{});
  };
  window.ongMenuReady = () => {
    if (!foreground && phase!=='ready') window.ongGuestChapter();
    if (phase!=='ready') return false;
    if (deckImages && !window.ongListWindow(deckImages)) return false;
    deckImages = '';
    return true;
  };

  window.ongListWindow = (names,nearby) => {
    if (currentWindow?.names===names) return false;
    const assets = names.split(',');
    const profile = config.account && names.includes('ui_userplate_');
    if (profile) {
      // After reading the team, MU3 asks for the small version of the
      // profile icon, which may be different from all three deck cards.
      const icon = assets.find(name=>/^ui_card_icon_[0-9]{6}$/.test(name));
      if (icon) assets.push(icon+'_s');
    }
    const entries = needed(assets);
    const scope = profile ? '档案图片' : names.includes('ui_chapter_bt_') ? '章节图片' :
      names.startsWith('ui_card_') ? '队伍图片' : '选曲图片';
    // Keep overlapping downloads even on a reversal or major category
    // jump. Drop superseded foreground work before it can publish status.
    clearTimeout(windowTimer);
    if (currentWindow) {
      currentWindow = null;
      retry.hidden = status.hidden = true;
      retry.onclick = null;
    }
    setSides(entries,nearby);
    // A nearby window may still need some of the oldest cached tiles.
    // Touch these first so new downloads evict offscreen images instead.
    for (const [name] of entries) {
      if (recent.has(name)) remember(name,recent.get(name));
    }
    const missing = entries.filter(([name])=>!available.has(name) && !recent.has(name));
    if (!missing.length) { pumpSides(); return true; }
    const batch = new TransferBatch((percent,attempt)=>{
      if (currentWindow!==batch) return;
      statusText.textContent = (attempt ? '正在重试' : '正在载入')+scope+'  '+percent+'%';
    },true);
    currentWindow = batch;
    batch.names = names;
    batch.menu = batch.window = true;
    statusText.textContent = '正在载入'+scope+'…';
    if (nearby===undefined) status.hidden = false;
    else windowTimer = setTimeout(()=>{ if (currentWindow===batch) status.hidden = false; },180);
    prepare(missing,batch,6).then(()=>{
      if (currentWindow!==batch) return;
      currentWindow = null;
      status.hidden = true;
    }).catch(()=>{
      if (currentWindow!==batch) return;
      showRetry(scope+'暂时无法加载。',()=>{ currentWindow = null; });
    });
    pumpSides();
    return false;
  };

  let active = 0;
  let reload = false;
  window.ongSongFailure = action => {
    showRetry('歌曲资源加载失败，请检查网络。',()=>{
      reload = true;
      action();
    });
  };
  window.ongLoadSong = (path, scene, commit, assets=[]) => {
    setSides([],null);
    const ticket = ++active;
    const verified = new Map();
    let prepared;
    const batch = new TransferBatch((percent,retrying)=>{
      if (ticket!==active || !retry.hidden) return;
      const label = retrying ? '正在重试演奏资源' : '正在载入演奏资源';
      statusText.textContent = label+'  '+percent+'%';
    },true);
    async function attempt() {
      if (ticket!==active) return;
      retry.hidden = true;
      status.hidden = false;
      statusText.textContent = '正在载入谱面和舞台…';
      try {
        const match = /^\/mu3\/A000\/music\/(music(\d{4})\/\2_\d{2}\.ogkr)$/.exec(path);
        if (!match || !/^st_\d{4}$/.test(scene)) throw new Error('歌曲路径无效');
        const names = ['chart/'+match[1],'stage/'+scene];
        for (const name of names) batch.expect(name,config.tracks[name][0]);
        // A failed chart fetch must not discard an in-flight or already
        // verified stage. The map only lives for this unfinished selection.
        const pair = Promise.all(names.map(name=>{
          if (!verified.has(name)) {
            const task = download(name,config.tracks[name],reload,batch).catch(error=>{
              if (verified.get(name)===task) verified.delete(name);
              throw error;
            });
            verified.set(name,task);
          }
          return verified.get(name).then(bytes=>{
            batch.update(name,bytes.length);
            return bytes;
          });
        }));
        const song = config.selections?.[match[2]];
        const readyToPlay = song && song[1]===scene ? loadAudio(song[0]) : null;
        // A quick chart retry can overlap a multi-megabyte team pack. Keep
        // its work and progress for this selection, but allow real failures
        // to request any members that are still missing.
        if (!prepared) {
          const roster = [...Object.keys(team || {}), ...assets];
          if (song) roster.push('ui_card_icon_'+song[2],'ui_card_icon_'+song[2]+'_s','ui_card_chara_'+song[2]);
          prepared = prepare(needed(roster,team),batch,4).catch(error=>{
            prepared = null;
            throw error;
          });
        }
        const [data] = await Promise.all([pair,readyToPlay,prepared]);
        if (ticket !== active) return;
        commit(...data);
        verified.clear();
        reload = false;
        status.hidden = true;
      } catch (error) {
        if (ticket === active) window.ongSongFailure(attempt);
      }
    }
    return attempt();
  };
}

// Unity can otherwise interpret empty 204 responses as playable clips. Keep
// identical requests together, including a preview reused by the same battle.
export function installAudioTransport(mod, sizes, hashes=[], extraMusic=[]) {
  const extra = new Set(extraMusic);
  const order = Object.keys(sizes).filter(n=>!extra.has(n)).sort().concat(extraMusic);
  if (order.length!==Object.keys(sizes).length || extra.size!==extraMusic.length ||
      extraMusic.some(n=>!n.startsWith('music/') || !Object.hasOwn(sizes,n))) throw new Error('曲库音源编号无效');
  const ids = new Map(order.map((name,index)=>[name,index]));
  const pending = new Map(), recent = new Map();
  let held = 0;
  async function load(name) {
    if (recent.has(name)) {
      const data = recent.get(name);
      recent.delete(name);
      recent.set(name,data);
      return data;
    }
    if (pending.has(name)) return pending.get(name);
    const id=ids.get(name);
    const task = download('clip/'+id+'?bytes='+sizes[name],[sizes[name],hashes[id]]);
    pending.set(name,task);
    try {
      const bytes = await task;
      recent.set(name,bytes);
      held += bytes.length;
      while (held>24*1024*1024) {
        const oldest = recent.keys().next().value;
        held -= recent.get(oldest).length;
        recent.delete(oldest);
      }
      return bytes;
    } finally {
      pending.delete(name);
    }
  }
  for (const fn of ['fetchWithProgress','cachedFetch']) {
    const original = mod[fn];
    if (typeof original !== 'function') continue;
    mod[fn] = async (resource, init={}) => {
      const url = new URL(resource,location.href);
      const name = url.pathname.slice('/sound/'.length);
      if (url.origin!==location.origin || !url.pathname.startsWith('/sound/') ||
          !ids.has(name) || (init.method || 'GET')!=='GET') return original(resource,init);
      const bytes = await load(name);
      const response = new Response(bytes,{headers:{'Content-Length':bytes.length,'Content-Type':'application/octet-stream'}});
      return mod.readBodyWithProgress(response,init.onProgress,init.enableStreamingDownload);
    };
  }
  return load;
}

// Fetch a bounded look-ahead, verify each part, and feed the decompressor
// in file order. No intermediate compressed Blob or whole-file ArrayBuffer.
async function playerBlob(key,file,batch,httpDecoded=false) {
  const queue = [];
  let cursor = 0;
  const fill = () => {
    while (cursor < file.parts.length && queue.length < 3) {
      const [name,size,hash] = file.parts[cursor++];
      queue.push(download(name,[size,hash],false,batch,null,true)
        .then(bytes=>({bytes}),error=>({error})));
    }
  };
  const source = new ReadableStream({
    start: fill,
    async pull(controller) {
      if (!queue.length) return controller.close();
      const {bytes,error} = await queue.shift();
      if (error) { queue.length=0; throw error; }
      controller.enqueue(bytes);
      fill();
    },
    cancel() { queue.length=0; }
  });
  // With HTTP Brotli, fetch already decoded each independent response.
  // The legacy format carries a single application-level gzip stream.
  const stream = httpDecoded ? source : source.pipeThrough(new DecompressionStream('gzip'));
  const type = key==='codeUrl' ? 'application/wasm' : 'application/octet-stream';
  const blob = await new Response(stream,{headers:{'Content-Type':type}}).blob();
  if (blob.size!==file.size) throw new Error('游戏文件解压失败');
  return [key,blob];
}

export async function playerURLs(config, batch) {
  if (!config.build) return {dataUrl:'Build/player.data',codeUrl:'Build/player.wasm'};
  const primary=config.transport || config.build;
  for (const file of Object.values(primary)) {
    for (const [name,size] of file.parts) batch.expect(name,size);
  }
  const blobs = await Promise.all(Object.entries(config.build).map(async ([key,gzip])=>{
    const file=config.transport?.[key];
    if (file && file.size===gzip.size) {
      try {
        return await playerBlob(key,file,batch,true);
      } catch {
        // Fall back per file. Keep the other stream and valid cached parts.
        for (const [path,n] of file.parts) batch.update(path,n);
        for (const [path,n] of gzip.parts) batch.expect(path,n);
      }
    }
    return playerBlob(key,gzip,batch);
  }));
  return Object.fromEntries(blobs.map(([key,blob])=>[key,URL.createObjectURL(blob)]));
}

/* ===== 离线分片传输层（由镜像构建注入） ===== */
const __OGK = (() => {
  // 资源仓库已由 ongeki 更名为 ogk，分片全部托管在 GitHub Releases。
  const REPO = 'https://github.com/ytpdre/ogk/releases/download/v1/';
  const PAGES = 'ytpdre/ogk-p-a-g-e-s';
  const RAW = 'https://raw.githubusercontent.com/' + PAGES + '/main/asset-index.json';
  // gh-proxy 类镜像站（实测对本仓库 Release 返回 Range 206 且带 CORS），按健康度动态排序。
  // ghproxy.net / gh-proxy.net 实测对 Release 分片不返回 206 或无 CORS，不纳入传输层。
  // 自建 Cloudflare Workers 版 gh-proxy（可选）：globalThis.__OGK_SELF__ 有值时作为第一优先级，
  // 公共镜像站降为备用。部署包见 output/ogk-worker/。
  const SELF_RAW = String(globalThis.__OGK_SELF__ || '').trim();
  const SELF = SELF_RAW ? (SELF_RAW.endsWith('/') ? SELF_RAW : SELF_RAW + '/') : '';
  const ACC_BASE = [
    'https://gh.acmsz.top/',
    'https://gh-proxy.com/',
    'https://gh.monlor.com/',
    'https://gh.jsdelivr.fyi/',
    'https://github.fxxk.dedyn.io/',
    'https://v6.gh-proxy.com/',
    'https://cdn.gh-proxy.com/'
  ];
  const ACC = SELF ? [SELF].concat(ACC_BASE) : ACC_BASE;
  const PROXIES = globalThis.__OGK_SRC__ || ACC.map(p => p + REPO).concat([REPO]);
  const IDX_SRC = globalThis.__OGK_IDX__ || ACC.slice(0, 6).map(p => p + RAW).concat([
    'https://cdn.jsdelivr.net/gh/' + PAGES + '@main/asset-index.json',
    RAW, ''
  ]);
  // 结构校验：低于此文件数视为残缺或旧版索引（v1 只有 13000 项，缺卡面资源），继续换下一个源。
  const MIN_FILES = 13175;
  const orig = globalThis.fetch.bind(globalThis);
  // 代理健康度：失败计数带时间衰减，短暂抖动不会永久拉黑某个镜像站。
  const bad = new Map();
  function fail(base) { const o = bad.get(base) || { n: 0, t: 0 }; bad.set(base, { n: o.n + 1, t: Date.now() }); }
  function good(base) { const o = bad.get(base); if (o) bad.set(base, { n: Math.max(0, o.n - 1), t: Date.now() }); }
  function score(base) {
    const o = bad.get(base);
    if (!o) return 0;
    return Date.now() - o.t > 90000 ? Math.max(0, o.n - 2) : o.n;
  }
  const RE = /^(?:bundle|chart|clip|stage|sound|cards)\/|^Build\/(?:parts|player)\.?/;
  let indexPromise = null;
  function index() {
    if (indexPromise) return indexPromise;
    indexPromise = (async () => {
      for (const src of IDX_SRC) {
        for (let i = 0; i < 2; i++) {
          try {
            const u = new URL(src || 'asset-index.json', location.href);
            if (i) u.searchParams.set('r', String(Date.now()));
            const r = await orig(u.href, { cache: i ? 'reload' : 'default', credentials: 'omit' });
            if (r.ok) {
              const v = await r.json();
              if (v && v.files && v.shards && Object.keys(v.files).length >= MIN_FILES) return v;
            }
          } catch (e) {}
          await new Promise(res => setTimeout(res, 250 * (i + 1)));
        }
      }
      indexPromise = null;
      return null;
    })();
    return indexPromise;
  }
  const BLOCK = 4 << 20;
  const blocks = new Map();
  let shardSizes = null, shardNames = null;
  function totalOf(shard) {
    // sizes 是按分片序号排列的大小数组，必须先用分片名数组定位序号，
    // 否则末尾不足 4 MB 的块会被当成满块请求，触发 206 短响应判定失败。
    const i = shardNames ? shardNames.indexOf(shard) : -1;
    if (i >= 0 && shardSizes && typeof shardSizes[i] === 'number') return shardSizes[i];
    // 增量分片也要能算出总长度，否则末尾块按满 4MB 请求会报分块长度不符。
    const j = extraNames ? extraNames.indexOf(shard) : -1;
    return j >= 0 && extraSizes && typeof extraSizes[j] === 'number' ? extraSizes[j] : 0;
  }

  // 增量索引 asset-index.extra.json：补漏资源放同一 release 的新分片，无需重打主分片。
  // 结构 { v, shards: [...], sizes: [...], files: { path: [shardIdx, off, size] } }
  let extraFiles = null, extraNames = null, extraSizes = null, extraPromise = null;
  function extraIndex() {
    if (extraFiles) return Promise.resolve(extraFiles);
    if (!extraPromise) {
      extraPromise = (async () => {
        const srcs = [
          new URL('asset-index.extra.json', location.href).href,
          'https://cdn.jsdelivr.net/gh/' + PAGES + '@main/asset-index.extra.json',
          'https://raw.githubusercontent.com/' + PAGES + '/main/asset-index.extra.json'
        ];
        for (const src of srcs) {
          try {
            const r = await orig(src, { cache: 'default', credentials: 'omit' });
            if (!r.ok) continue;
            const v = await r.json();
            if (v && v.files && v.shards && v.sizes) {
              extraFiles = v.files; extraNames = v.shards; extraSizes = v.sizes;
              return extraFiles;
            }
          } catch (e) {}
        }
        return null;
      })().catch(() => null);
    }
    return extraPromise;
  }

  // 增量分片名要并入主分片表，否则 ent[0] 会按主索引下标解析到错误的分片。
  function adoptExtra(e) {
    const name = extraNames[e[0]];
    shardNames = shardNames || [];
    shardSizes = shardSizes || [];
    let gi = shardNames.indexOf(name);
    if (gi < 0) {
      gi = shardNames.length;
      shardNames.push(name);
      shardSizes.push(extraSizes[e[0]]);
    }
    return [gi, e[1], e[2]];
  }
  async function fetchRange(base, shard, start, end, want, signal, timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const onAbort = () => ctl.abort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const r = await orig(base + shard, {
        headers: { Range: 'bytes=' + start + '-' + end }, credentials: 'omit',
        redirect: 'follow', cache: 'default', signal: ctl.signal
      });
      if (r.status !== 206 && r.status !== 200) throw new Error('HTTP ' + r.status);
      const buf = await r.arrayBuffer();
      if (buf.byteLength !== want) throw new Error('分块长度不符 ' + buf.byteLength + '/' + want);
      return buf;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }
  async function block(shard, bi, signal, urgent) {
    const key = shard + ':' + bi;
    const hit = blocks.get(key);
    if (hit) { blocks.delete(key); blocks.set(key, hit); return hit; }
    const total = totalOf(shard);
    const start = bi * BLOCK;
    const end = total ? Math.min(start + BLOCK, total) - 1 : start + BLOCK - 1;
    const want = end - start + 1;
    const attempt = (base, timeoutMs) => fetchRange(base, shard, start, end, want, signal, timeoutMs)
      .then(buf => { good(base); return buf; })
      .catch(e => { fail(base); throw e; });
    const p = (async () => {
      let lastErr;
      const order = PROXIES.slice().sort((a, b) => score(a) - score(b));
      // 小体积关键资源（选曲/卡面图）同时压两个健康镜像站抢首个成功结果：
      // 单站偶发 5xx、断流或限流不再直接暴露成“暂时无法加载”。
      if (urgent && order.length > 1) {
        const head = order.slice(0, 2), tail = order.slice(2);
        try {
          return await Promise.any(head.map(base => attempt(base, 20000)));
        } catch (e) { lastErr = e; }
        for (const base of tail) {
          for (let i = 0; i < 2; i++) {
            try { return await attempt(base, 45000); } catch (e) { lastErr = e; }
          }
        }
      } else {
        for (const base of order) {
          for (let i = 0; i < 3; i++) {
            try { return await attempt(base, 45000); } catch (e) { lastErr = e; }
          }
        }
      }
      throw lastErr || new Error('分片读取失败');
    })();
    blocks.set(key, p);
    // 命中即保活（LRU），选曲滚动时同块内的多张卡面只发一次请求。
    if (blocks.size > 16) blocks.delete(blocks.keys().next().value);
    p.catch(() => blocks.delete(key));
    return p;
  }
  async function slice(shard, start, end, signal, urgent) {
    const b0 = Math.floor(start / BLOCK), b1 = Math.floor(end / BLOCK);
    if (b0 === b1) {
      const buf = await block(shard, b0, signal, urgent);
      const base = b0 * BLOCK;
      return buf.slice(start - base, end - base + 1);
    }
    const parts = [];
    for (let bi = b0; bi <= b1; bi++) parts.push(await block(shard, bi, signal, urgent));
    const total = parts.reduce((n, b) => n + b.byteLength, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const b of parts) { out.set(new Uint8Array(b), at); at += b.byteLength; }
    const base = b0 * BLOCK;
    return out.buffer.slice(start - base, end - base + 1);
  }
  globalThis.fetch = async function (input, init) {
    init = init || {};
    let url;
    try {
      url = typeof input === 'string' ? input : (input && input.url) || String(input);
    } catch (e) {
      return orig(input, init);
    }
    let path;
    try {
      const u = new URL(url, location.href);
      if (u.origin !== location.origin) return orig(input, init);
      const dir = (location.pathname || new URL(location.href).pathname).replace(/[^/]*$/, '');
      path = u.pathname.startsWith(dir) ? u.pathname.slice(dir.length) : u.pathname.replace(/^\/+/, '');
    } catch (e) {
      return orig(input, init);
    }
    if (!RE.test(path)) return orig(input, init);
    const idx = await index();
    if (!idx || !idx.files) return orig(input, init);
    if (!shardSizes) { shardSizes = idx.sizes || null; shardNames = idx.shards || null; }
    let ent = idx.files[path];
    if (!ent) {
      const coded = path.match(/^(.*)-br-([a-f0-9]{24})$/);
      if (coded) ent = idx.files[coded[1]];
    }
    if (!ent) {
      const ex = await extraIndex();
      if (ex) {
        let e2 = ex[path];
        if (!e2) {
          const c2 = path.match(/^(.*)-br-([a-f0-9]{24})$/);
          if (c2) e2 = ex[c2[1]];
        }
        if (e2) ent = adoptExtra(e2);
      }
    }
    if (!ent) {
      // 真实游玩时收集清单外漏项，便于后续补抓进增量索引。
      try {
        const m = globalThis.__OGK_MISS__ = globalThis.__OGK_MISS__ || new Set();
        m.add(path);
        if (typeof globalThis.__OGK_MISS_SINK__ === 'function') globalThis.__OGK_MISS_SINK__(path);
      } catch (e) {}
      try {
        const d = (location.pathname || new URL(location.href).pathname).replace(/[^/]*$/, '');
        const abs = new URL(url, location.href);
        if (d && d !== '/' && !abs.pathname.startsWith(d)) {
          return orig(abs.origin + d + path + abs.search, init);
        }
      } catch (e) {}
      return orig(input, init);
    }
    const shard = idx.shards[ent[0]], off = ent[1], size = ent[2];
    let hs = 0, he = size - 1, status = 200;
    const headers = new Headers({ 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes' });
    const h = init.headers;
    const rh = h ? (typeof h.get === 'function' ? h.get('Range') : h.Range || h.range) : null;
    if (rh) {
      const m = /bytes=(\d+)-(\d*)/.exec(rh);
      if (m) {
        hs = Math.min(+m[1], size - 1);
        he = m[2] ? Math.min(+m[2], size - 1) : size - 1;
        status = 206;
        headers.set('content-range', 'bytes ' + hs + '-' + he + '/' + size);
      }
    }
    // 小切片（卡面/选曲图）走镜像站并发兜底，大资源走串行多站回退。
    const urgent = he - hs + 1 <= (2 << 20);
    let buf;
    try {
      buf = await slice(shard, off + hs, off + he, init.signal, urgent);
    } catch (e) {
      // 清掉该范围内所有缓存块后再从镜像站重来一次，避免沿用上一次的坏结果。
      const b0 = Math.floor((off + hs) / BLOCK), b1 = Math.floor((off + he) / BLOCK);
      for (let bi = b0; bi <= b1; bi++) blocks.delete(shard + ':' + bi);
      buf = await slice(shard, off + hs, off + he, init.signal, urgent);
    }
    headers.set('content-length', String(he - hs + 1));
    return new Response(buf, { status, headers });
  };
  return true;
})();
/* ===== 离线分片传输层结束 ===== */
