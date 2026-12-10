// All API operations stay on this device. Only the bundled sample and worker
// assets are fetched over the network. No imported report or approval is trusted.
const VERSION = 'waltz-web-verification/2';
const BUILD = '518df3420b13285c6dcbbe7d32efc67a7c13dbb5baf51e58a17014bc35015c28';
const DB_NAME = 'waltz-authoring-online';
const session = crypto.randomUUID();
const tiers = ['intro', 'easy', 'medium', 'hard'];
let dbPromise, job;

function fail(message, status = 400, code) {
  throw Object.assign(new Error(message), {status, code});
}
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {status, headers: {'Content-Type':'application/json; charset=utf-8'}});
}
function defaults() {
  return {size:7, minDots:30, minSteps:10, maxSteps:15, teamCount:20, clueCount:20, difficulty:'intro',
    pinCenter:false, disperse:false, retry:false};
}
function settings(input) {
  const s = {...defaults(), ...input};
  if (!Number.isInteger(s.size) || s.size < 5 || s.size > 16) fail('边长须为 5–16');
  const floor=s.size===7?30:2, slots=(s.size+1)**2;
  if (input?.minDots===undefined) s.minDots=floor;
  if (!Number.isSafeInteger(s.minDots) || s.minDots<floor || s.minDots>slots)
    fail('红点下限须为 '+floor+'–'+slots+' 的整数');
  if (s.teamCount !== 20 || !Number.isSafeInteger(s.minSteps) || !Number.isSafeInteger(s.maxSteps)
    || s.minSteps < 5 || s.maxSteps < s.minSteps) fail('舞步下限须为至少 5 的整数，且不能超过上限');
  if (!Number.isInteger(s.clueCount) || s.clueCount < 0 || s.clueCount >= s.size ** 2) fail('公开格数越界');
  if (s.size === 7 && s.clueCount > 20) fail('7×7 盘面最多公开 20 格箭头');
  if (!tiers.includes(s.difficulty)) fail('请选择四档难度之一');
  if (s.centerDir !== undefined) {
    if (![0,1,2,3].includes(s.centerDir)) fail('中心方向须为 0–3');
    s.pinCenter = true;
  }
  if (s.pinCenter && !s.clueCount) fail('指定中心格至少须公开一格');
  return s;
}
function openDB() {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('workspace');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {db.close(); dbPromise = null;};
      db.onclose = () => {dbPromise = null;};
      resolve(db);
    };
  }).catch(e => {dbPromise = null; throw e;});
  return dbPromise;
}
// Keep the read, revision comparison and write in a single IndexedDB transaction.
// Never await a worker or Web Crypto while that transaction is open.
async function transaction(change) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('workspace', change ? 'readwrite' : 'readonly');
    const store = tx.objectStore('workspace'), req = store.get('current');
    let state, cause;
    req.onsuccess = () => {
      state = req.result ?? {bundle:null, approved:false, revision:0, questionId:null,
        preferences:defaults(), history:[], validation:null, lastNotice:null};
      if (change) {
        try {change(state); store.put(state, 'current');}
        catch (e) {cause = e; tx.abort();}
      }
    };
    tx.onabort = () => reject(cause || tx.error || new Error('本机存储写入失败'));
    tx.oncomplete = () => resolve(state);
  });
}
function checkRevision(state, revision) {
  if (revision !== state.revision) fail('题目已在其他页面更新，请刷新后再操作。',409,'STALE_QUESTION');
}
// Web Locks are released when a tab closes. On browsers without Web Locks,
// compare-and-swap at commit still prevents a competing tab overwriting a result.
async function lock(code) {
  const busy = () => fail('本页或其他标签页正在计算，请等待完成后再操作。',409,code);
  if (job?.status === 'running') busy();
  if (!navigator.locks) return () => {};
  let release;
  const held = new Promise(resolve => {release = resolve;});
  return new Promise((resolve,reject) => {
    navigator.locks.request(DB_NAME, {ifAvailable:true}, granted => {
      if (!granted) busy();
      resolve(release);
      return held;
    }).catch(reject);
  });
}

function completeProof(bundle) {
  const p = bundle?.private, r = bundle?.report;
  if (!p || !r || !bundle.stage || !bundle.contestant || !tiers.includes(p.settings?.difficulty)
    || r.level !== p.settings.difficulty || r.proofSteps !== (r.level === 'intro' ? 4 : 5)
    || r.uniqueWithinProofLimit !== true || r.fullReplayPassed !== true) return false;
  if (r.distinctRouteCount !== 20 || p.dancers?.length !== 20 || globalThis.WaltzRules.routeConflicts(p.dancers).length) return false;
  const validStep = n => Number.isInteger(n) && n >= 1 && n <= r.proofSteps;
  const validTree = t => t?.chain ? Array.isArray(t.chain) && t.chain.every(s =>
    Array.isArray(s.rejected) && s.rejected.every(x => validTree(x.tree))) && validTree(t.end)
    : Array.isArray(t?.branches) ? t.branches.every(validTree) : validStep(t?.step);
  const known = new Set(p.givens.map(([i]) => i)), counts = [0,0,0,0];
  if (!Object.values(r.lastEvidenceStep ?? {}).every(validStep) || !Array.isArray(r.proof?.path)) return false;
  for (const step of r.proof.path) {
    if (!Number.isInteger(step.cell) || step.cell < 0 || step.cell >= p.size ** 2 || known.has(step.cell)
      || p.arrows[step.cell] !== step.dir || ![1,2,3].includes(step.depth)
      || step.parentsSource !== 'known-proof-replay' || !Array.isArray(step.parents) || !step.parents.every(i => known.has(i))
      || !Array.isArray(step.rejected) || step.rejected.length !== 3 || !step.rejected.every(x => validTree(x.tree))) return false;
    counts[step.depth]++; known.add(step.cell);
  }
  return known.size === p.size ** 2 && JSON.stringify(counts) === JSON.stringify(r.depthCounts);
}
async function digest(bundle, questionId) {
  const data = new TextEncoder().encode(JSON.stringify([VERSION,BUILD,questionId,bundle]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  return Array.from(hash, x => x.toString(16).padStart(2,'0')).join('');
}
async function current(s) {
  return !!(s.validation?.version === VERSION && s.validation.build === BUILD &&
    completeProof(s.bundle) && s.validation.digest === await digest(s.bundle,s.questionId));
}
function publicJob() {
  if (!job) return null;
  const {id,status,text,error,errorCode,revision} = job;
  return {id,status,text,error,errorCode,revision};
}
async function snapshot() {
  // Capture job status before reading. A concurrent commit may cause one extra poll,
  // but a "done" status must never accompany an earlier question.
  const progress = publicJob(), s = await transaction(), needsRevalidation = !!s.bundle && !(await current(s));
  // A second tab can commit after an import finishes but before its owner polls.
  // Never attach that import's unsaved edit overlay to the newer question.
  if (progress?.status === 'done' && progress.revision !== s.revision) {
    Object.assign(progress,{status:'failed',errorCode:'STALE_QUESTION',error:'其他页面已更新题目。当前显示最新版本，请核对题目后再操作。'});
  }
  const ready = typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';
  return {token:session, buildVersion:'waltz-authoring/web', sourceFingerprint:BUILD, verificationVersion:VERSION,
    solver:{ready, message:ready?'本机浏览器求解':'请使用支持 WebAssembly 和 Worker 的新版浏览器'},
    difficultyNotice:null, bundle:s.bundle, approved:s.approved && !needsRevalidation, revision:s.revision,
    questionId:s.questionId, canUndo:!!s.history.length,
    preferences:{minDots:s.preferences?.size===7?30:2,...s.preferences}, lastNotice:s.lastNotice,
    needsRevalidation, revalidationNotice:needsRevalidation?'题目需要重新复核，请点击“验证并使用”。':null, job:progress};
}
async function exportRecord(query, checkOnly) {
  const questionId = query.get('questionId'), raw = query.get('revision'), revision = Number(raw);
  if (!questionId || !/^\d+$/.test(raw ?? '') || !Number.isSafeInteger(revision))
    fail('导出须提供题目编号和版本号。',400,'EXPORT_IDENTITY_REQUIRED');
  const release = await lock('EXPORT_BUSY');
  try {
    const s = await transaction();
    checkRevision(s,revision);
    if (s.questionId !== questionId) fail('题目已更新，请刷新后再导出。',409,'STALE_QUESTION');
    if (s.bundle && !(await current(s))) fail('请按当前版本重新验证后导出。',409,'REVALIDATION_REQUIRED');
    if (!s.bundle || !s.approved) fail('请先验证并使用。',400,'NOT_APPROVED');
    if (checkOnly) return json({questionId,revision});
    const kind = query.get('kind');
    if (!['private','stage','contestant','report'].includes(kind)) fail('未知导出类型');
    return json({...s.bundle[kind],questionId,revision,...(kind === 'report'?{verificationVersion:VERSION}:{})});
  } finally { release(); }
}

function imported(value) {
  const data = value?.format === 'waltz-edit/1' ? value.private : value;
  if (data?.format !== 'waltz-question/1' || !data.settings || !Array.isArray(data.arrows) || !Array.isArray(data.dancers))
    fail('请导入完整的出题配置或判题配置 JSON。选手盘面和舞台配置不含完整答案。');
  const record = {...data};
  delete record.questionId; delete record.revision;
  return record;
}
async function reviewInput(action,data,s) {
  if (!s.bundle) fail('请先生成或导入题目。');
  if (Object.hasOwn(data,'questionId') && data.questionId !== s.questionId)
    fail('题目已更新，请刷新后重新查看备选舞步。',409,'STALE_QUESTION');
  const keys = action === 'choose' ? ['revision','questionId','index','picks'] : ['revision','questionId'];
  if (Object.keys(data).some(k=>!keys.includes(k))) fail('备选舞步只能基于当前题目操作。',400,'INVALID_OPTION');
  const record = s.bundle.private;
  const verified = await current(s), saved = s.bundle.report?.choreographyCheck?.options;
  const options = Array.isArray(saved) ? saved : [];
  // Old suggestions can only be rechecked by the worker, never selected directly.
  if (action === 'options') return {record,option:null,previousOptions:options};
  if (!verified) fail('请先重新搜索备选舞步并复核当前题目。',409,'REVALIDATION_REQUIRED');
  if (Object.hasOwn(data,'picks')) {
    if (!Object.hasOwn(data,'questionId') || Object.hasOwn(data,'index'))
      fail('自选舞队须提供题号，不能同时指定整套方案。',400,'INVALID_OPTION');
    const rules = globalThis.createWaltzRules(record.size);
    let option;
    try {option = rules.combinePicks(record.dancers,options,data.picks);}
    catch(e) {fail(e.message,400,'INVALID_OPTION');}
    return {record,option,previousOptions:options};
  }
  if (!Number.isInteger(data.index) || data.index<0 || !options[data.index]?.changes?.length)
    fail('该备选舞步不存在，请重新查看。',400,'INVALID_OPTION');
  return {record,option:options[data.index],previousOptions:options};
}
// Older records may omit the default minimum or serialize keys in a different order.
function recordKey(record) {
  return JSON.stringify({...record,settings:{minSteps:5,...record.settings}},(_,v)=>
    v && typeof v==='object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
}
async function commit(action, before, result) {
  if (!completeProof(result)) fail('推理报告不完整，原题已保留。');
  const fresh = action === 'generate' || action === 'import';
  const unchanged = before.bundle && recordKey(before.bundle.private) === recordKey(result.private);
  if (action === 'options' && !unchanged) fail('查找备选舞步时原题发生变化，未覆盖原题。');
  if (action === 'choose' && unchanged) fail('所选舞步与当前编排相同。');
  const sameVerified = (action === 'verify' || action === 'options') && unchanged && await current(before);
  if (sameVerified) {
    for (const key of ['density','adjustment','choreographyRepair','routeChanges','exactSolver','longRouteSearch','motionSearch']) {
      if (before.bundle.report[key]) result.report[key] = before.bundle.report[key];
    }
    if (action === 'verify' && before.bundle.report.choreographyCheck) result.report.choreographyCheck = before.bundle.report.choreographyCheck;
  }
  const approved = action === 'verify' || !!(action === 'options' && sameVerified && before.approved);
  const questionId = fresh ? crypto.randomUUID() : before.questionId;
  const validation = {version:VERSION, build:BUILD, digest:await digest(result,questionId)};
  await transaction(s => {
    checkRevision(s,before.revision);
    if (s.questionId !== before.questionId) fail('题目已变化，未覆盖其他页面的结果。',409,'STALE_QUESTION');
    if (s.bundle && (fresh || !unchanged)) {
      s.history.unshift({questionId:s.questionId,bundle:s.bundle,validation:s.validation});
      s.history.length = Math.min(s.history.length,5);
    }
    Object.assign(s,{questionId, bundle:result, validation, approved,
      revision:s.revision+1, lastNotice:null});
  });
}
function begin(action, data, before, release) {
  const worker = new Worker(new URL('./engine-worker.js?v=0f326f9bb8de33bb',import.meta.url),{type:'module'});
  const item = job = {id:crypto.randomUUID(),status:'running',text:'正在计算并完整复核…'};
  let settling = false;
  function finish(status,text,code) {
    item.status = status; item.text = text;
    if (status === 'failed') {item.error = text; item.errorCode = code;}
    delete item.cancel;
    clearTimeout(timer); worker.terminate(); release();
  }
  const stop = (status,text,code) => {
    if (settling) return;
    settling = true;
    finish(status,text,code);
  };
  const timer = setTimeout(() => stop('failed','计算超时，原题已保留。'),240000);
  item.cancel = () => stop('cancelled','已取消，原题已保留。');
  worker.onerror = e => stop('failed',e.message || '计算模块未能加载，请检查联网状态并刷新页面。');
  worker.onmessageerror = () => stop('failed','无法读取计算结果，原题已保留。');
  worker.onmessage = async ({data:m}) => {
    if (settling) return;
    if (m.type === 'progress') item.text = m.text;
    else if (m.type === 'error') stop('failed',m.error,m.code);
    else if (m.type === 'done') {
      settling = true;
      item.text = '正在保存复核结果…';
      try {await commit(action,before,m.result); item.revision = before.revision+1; finish('done','完整校验通过');}
      catch (e) {finish('failed',e.message,e.code);}
    }
  };
  try {worker.postMessage({action,data});}
  catch (e) {stop('failed',e.message);}
  return item.id;
}
async function start(action,data) {
  if (action === 'sample') {
    const response = await fetch(new URL('./sample.json',import.meta.url));
    if (!response.ok) fail('无法加载样题，请检查网络。');
    data.record = await response.json();
    action = 'import';
  }
  const release = await lock();
  try {
    const s = await transaction();
    checkRevision(s,data.revision);
    if (action === 'options' || action === 'choose') {
      const input = await reviewInput(action,data,s);
      return json({id:begin(action,input,s,release)},202);
    }
    let record = data.record;
    if (action === 'import') record = imported(record);
    if (action === 'verify' || action === 'adjust') {
      if (!s.bundle) fail('请先生成或导入题目。');
      if (action === 'adjust') record = s.bundle.private;
      else {
        if (data.targetCount !== undefined && data.targetCount !== record?.dots?.length)
          fail('目标红点数尚未应用，请先调整并重编。');
        for (const key of ['settings','arrows','givens']) {
          if (JSON.stringify(record?.[key]) !== JSON.stringify(s.bundle.private[key])) fail('路线校验须保留原题设置、箭头及公开格。');
        }
        if (record.settings.minDots===undefined && record.settings.size===7 && Array.isArray(record.dots) && record.dots.length<30 &&
            (record.dots.length!==s.bundle.private.dots.length || record.dots.some(i=>!s.bundle.private.dots.includes(i))))
          fail('旧题可按原红点复核，调整红点时 7×7 盘面至少需要 30 个。');
      }
    }
    const saved = s.bundle?.report?.choreographyCheck?.options;
    const recheckOptions = action==='verify' && Array.isArray(saved) && saved.length && !(await current(s)) &&
      recordKey(record)===recordKey(s.bundle.private) ? saved : undefined;
    const id = begin(action,{record,settings:data.settings,edit:data.edit,recheckOptions,
      preferredCast:action === 'verify' ? s.bundle.private.dancers : undefined,
      history:s.history.map(x => x.bundle.private)},s,release);
    return json({id},202); // The worker retains the lock until commit, cancellation or failure.
  } catch (e) {release(); throw e;}
}
export async function localFetch(path,options={}) {
  try {
    const url = new URL(path,import.meta.url), route = url.pathname.split('/api/').at(-1);
    if (!options.method || options.method === 'GET') {
      if (route === 'state') return json(await snapshot());
      if (route === 'export' || route === 'export-check') return await exportRecord(url.searchParams,route === 'export-check');
      fail('未知读取操作',404);
    }
    if (options.method !== 'POST') fail('不支持的请求',405);
    if (new Headers(options.headers).get('x-waltz-token') !== session) fail('页面已更新，请刷新后操作。');
    const data = JSON.parse(options.body || '{}');
    if (route === 'settings') {
      const preferences = settings(data);
      await transaction(s => {s.preferences = preferences;});
      return json({ok:true});
    }
    if (route === 'cancel') {job?.cancel?.(); return json(await snapshot());}
    if (route === 'undo') {
      const release = await lock();
      try {
        await transaction(s => {
          checkRevision(s,data.revision);
          if (!s.history.length) fail('没有可撤销的调整。');
          Object.assign(s,s.history.shift(),{revision:s.revision+1,approved:false,lastNotice:'已恢复上一题及原编号，请重新验证后导出。'});
        });
        return json(await snapshot());
      } finally {release();}
    }
    if (!['generate','sample','import','verify','adjust','options','choose'].includes(route)) fail('未知操作',404);
    return await start(route,data);
  } catch (e) {
    const storage = ['QuotaExceededError','InvalidStateError','SecurityError'].includes(e.name);
    const error = storage?'浏览器无法保存题目，请检查可用空间并允许此网站使用本机存储。':e.message;
    return json({error,code:e.code},e.status || 400);
  }
}
