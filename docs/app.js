import {localFetch} from './local-api.js?v=af6941d24cbdcc10';
import {parseTransfer} from './transfer.js';
let transfer=null;
const $=id=>document.getElementById(id),clone=x=>structuredClone(x),ARROWS=['↑','→','↓','←'],NAMES={intro:'入门',easy:'简单',medium:'中等',hard:'困难'},COLORS=WaltzOverview.colors;
let state=null,token='',draft=null,tab='arrows',dirty=false,polling=false,playTimer=null,lastJob='',routeDirty=false,overviewFocus=null,targetExplicit=false,remoteStale=false;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cell=(i,n)=>String.fromCharCode(65+i%n)+(Math.floor(i/n)+1),point=(p,n)=>cell(p[0]+p[1]*n,n);
function status(text,error=false){$('status').textContent=text;$('status').classList.toggle('error',error);}
async function api(path,data){const r=await localFetch('/api/'+path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','x-waltz-token':token},body:JSON.stringify(data)});const out=await r.json();if(!r.ok)throw Object.assign(Error(out.error||'请求失败'),{code:out.code});return out;}
function inferenceLimit(p=state?.bundle?.private){return p?.settings?.difficulty==='intro'?4:5;}
function settings(){const center=$('center').value,s={size:+$('size').value,minDots:+$('minDots').value,minSteps:+$('minSteps').value,maxSteps:+$('maxSteps').value,teamCount:20,clueCount:+$('clueCount').value,difficulty:$('difficulty').value,pinCenter:center!=='',disperse:$('disperse').checked,retry:false};if(center!==''&&center!=='pin')s.centerDir=+center;return s;}
const dotFloor=size=>size===7?30:2,dotCapacity=size=>(size+1)**2;
let generationSize;
function generationBounds(saved){
  const n=+$('size').value;
  if(!Number.isInteger(n)||n<5||n>16)return;
  const min=dotFloor(n),max=dotCapacity(n),field=$('minDots');
  $('clueCount').max=n*n;
  field.min=min;field.max=max;
  if(saved||generationSize!==n)field.value=Number.isInteger(saved?.minDots)?Math.max(min,Math.min(max,saved.minDots)):min;
  generationSize=n;
  $('minDotsHint').textContent=`${n}×${n} 可设 ${min}–${max} 个。满足下限和推理要求后，优先选跨度大、走过不同格子多的路线。`;
}
// Editing obeys the loaded question's settings even after the next generation form changes.
function adjustmentBounds(){
  const p=state?.bundle?.private;
  if(!p){$('targetHint').textContent='载入题目后可调整红点。';return '';}
  const min=Math.max(dotFloor(p.size),p.settings?.minDots??0),max=dotCapacity(p.size);
  const field=$('target'),value=+field.value;
  field.min=min;field.max=max;
  const valid=Number.isSafeInteger(value)&&value>=min&&value<=max;
  const original=p.dots.length<min&&value===p.dots.length&&!pendingEdits();
  const range=`本题调整范围为 ${min}–${max} 个。`;
  $('targetHint').textContent=range+(original?'这道旧题仍可按原数量验证。':valid?'点红点删除，点空交点添加。':'请将目标改到范围内再重编。');
  $('targetHint').classList.toggle('warn',!valid&&!original);
  return valid?'':range;
}
function routeAverages(p){
  const rules=createWaltzRules(p.size),values=p.dancers.map(t=>rules.routeMetrics(t));
  const mean=key=>Number((values.reduce((sum,m)=>sum+m[key],0)/values.length).toFixed(3));
  return {avgSpan:mean('span'),avgCells:mean('cells')};
}
const meanText=n=>Number.isFinite(n)?n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
function motionRows(p){
  const a=routeAverages(p);
  return row('实际红点数',p.dots.length+' 个')+row('平均最大跨度',meanText(a.avgSpan)+' 格')+row('平均不同落脚格数',meanText(a.avgCells)+' 格');
}
function motionDetails(p,search){
  const a=routeAverages(p);
  let html=`<h3>当前舞步</h3><p>${p.dancers.length} 组平均最大跨度 ${meanText(a.avgSpan)} 格，平均走过 ${meanText(a.avgCells)} 个不同落脚格。每队按相距最远的两个落脚格中心计算跨度。重复落脚只计一格，双分点地不另计。</p>`;
  if(!search)return html;
  const {minDots,startDots,finalDots,before,after,tested,verified}=search;
  return html+`<h3>自动出题时的路线比较</h3><p>红点下限 ${esc(minDots)} 个。在选定的盘面上尝试减点 ${esc(tested)} 次，接受 ${esc(verified)} 次。</p>
    <table class="motion-table"><thead><tr><th>指标</th><th>初始编排</th><th>选定编排</th></tr></thead>
    <tbody><tr><th>红点数</th><td>${esc(startDots)}</td><td>${esc(finalDots)}</td></tr>
    <tr><th>平均最大跨度（格）</th><td>${meanText(before?.avgSpan)}</td><td>${meanText(after?.avgSpan)}</td></tr>
    <tr><th>平均不同落脚格数</th><td>${meanText(before?.avgCells)}</td><td>${meanText(after?.avgCells)}</td></tr></tbody></table>`;
}
function fillSettings(s){for(const k of ['size','minSteps','maxSteps','clueCount','difficulty'])$(k).value=k==='difficulty'&&!['intro','easy','medium','hard'].includes(s[k])?'intro':(k==='minSteps'?s[k]??5:s[k]);$('center').value=s.centerDir!==undefined?String(s.centerDir):s.pinCenter?'pin':'';$('disperse').checked=s.disperse;generationBounds(s);}
function targetPending(){if(!draft)return false;const raw=$('target').value,n=Number(raw);return raw===''||!Number.isSafeInteger(n)||n!==draft.dots.length;}
function pendingEdits(){return dirty||targetPending();}
function legacyDifficulty(){return !!state?.bundle&&!['intro','easy','medium','hard'].includes(state.bundle.private.settings.difficulty);}
function ensure(){if(!draft)throw Error('请先生成或导入题目');}
function run(fn){return async(...args)=>{try{await fn(...args);}catch(e){status(e.message,true);}};}
async function saveSettings(){if(!$('settings').reportValidity())return false;await api('settings',settings());return true;}
function adopt(s,reset=false){const changed=!state||s.revision!==state.revision;state=s;if(changed||reset){draft=s.bundle?clone(s.bundle.private):null;dirty=false;routeDirty=false;targetExplicit=false;remoteStale=false;if(draft)$('target').value=draft.dots.length;$('routeEdit').checked=false;}
  render();}
function modifications(){if(!draft||!state.bundle)return {add:[],remove:[]};const base=state.bundle.private.dots;return {add:draft.dots.filter(i=>!base.includes(i)),remove:base.filter(i=>!draft.dots.includes(i))};}
function mark(){dirty=true;render();}
async function start(action,data={}){if(['generate','sample','import'].includes(action)&&pendingEdits())throw Error('请先完成当前调整或验证路线，或点击“放弃本次草稿”');const r=await api(action,{...data,revision:state.revision});lastJob=r.id;if(action==='choose'){currentSelection().job=r.id;saveSelection();}if(action==='import'&&transfer)transfer.id=r.id;status('正在完整计算与校验…');await refresh();watch();}
async function refresh(){const s=await api('state');token=s.token;adopt(s);return s;}
async function watch(){if(polling)return;polling=true;try{while(true){await new Promise(ok=>setTimeout(ok,650));const s=await refresh();if(s.job?.status==='running'){status(s.job.text);continue;}if(transfer&&s.job?.id===transfer.id&&s.job.status==='done'){
      const saved=transfer;transfer=null;
      fillSettings(s.bundle.private.settings);
      await saveSettings();
      if(saved.edit){
        const e=saved.edit;draft.dots=e.dots;draft.dancers=e.dancers;
        $('target').value=e.target;targetExplicit=e.explicit;$('team').value=String(e.team);
        routeDirty=JSON.stringify(draft.dancers)!==JSON.stringify(s.bundle.private.dancers);
        dirty=true;tab=routeDirty?'team':'dots';$('routeEdit').checked=routeDirty;
        status('原题复核通过，已恢复未验证草稿。请继续修改并重新验证。');
      }else status('配置已导入并复核。可以调整红点或编辑路线，正式导出前请验证并使用。');
      break;
    }
    transfer=null;
    if(s.job?.status==='failed'){
      const selection=currentSelection(),keep=selection.picks.size&&selection.job===s.job.id;
      if(keep){selection.error=s.job.error;saveSelection();}
      status(s.job.error+(keep?' 已保留清单，请打开「备选路线」继续调整。':''),true);
    }else if(s.job?.status==='done'){status('校验通过。'+(optionList().length?'有 '+optionList().length+' 套备选路线可查看。':'')+(s.approved?'已确认使用，可导出。':'可查看报告，再点击“验证并使用”。'));}else if(s.job?.status==='cancelled')status(s.job.text);break;}}catch(e){status('读取本机工作区失败：'+e.message+'。重新载入后可恢复已保存的题目。',true);}finally{polling=false;render();}}
function row(label,value,cls=''){return `<div class="row"><dt>${label}</dt><dd class="${cls}">${value}</dd></div>`;}
function routeReview(){
  if(!draft)return {warning:'',count:0};
  const conflicts=createWaltzRules(draft.size).routeConflicts(draft.dancers);
  const entered=draft.dancers.filter(t=>t.points.length>1).length;
  const count=entered-conflicts.reduce((sum,g)=>sum+g.teams.length-1,0);
  const groups=conflicts.map(g=>g.teams.map(id=>String(id).padStart(2,'0')+'号').join('、')).join(' / ');
  return {count,warning:groups?groups+'路线重复。请修改盘内行进路线后再验证。':''};
}
function render(){const busy=state?.job?.status==='running',b=state?.bundle,r=b?.report,pending=pendingEdits(),pendingTarget=targetPending(),legacy=legacyDifficulty(),needsRevalidation=!!state?.needsRevalidation;document.body.classList.toggle('busy',busy);$('cancel').hidden=!busy;
  for(const id of ['generate','sample','import','adjust','approve','undo','back','clear','resetDraft','routeEdit','target','size','minDots','minSteps','maxSteps','difficulty','clueCount','center','disperse'])$(id).disabled=busy||(!draft&&['adjust','approve','back','clear','resetDraft','routeEdit','target'].includes(id));
  $('portable').disabled=busy||!b||remoteStale;
  $('generate').disabled=busy||state?.solver?.ready===false;
  $('solverStatus').textContent=state?.solver?.ready?'浏览器本机求解 · 首次出题需加载计算模块':state?.solver?.message||'精确求解器状态待检查';
  const routes=routeReview(),duplicate=!!routes.warning;
  const confirmedRoutes=!pending&&!needsRevalidation&&routes.count===20&&r?.distinctRouteCount===20;
  $('routeWarning').textContent=routes.warning;
  $('routeWarning').hidden=!duplicate;
  $('undo').disabled=busy||!state?.canUndo;
  $('approve').disabled=busy||!draft||pendingTarget||legacy||remoteStale||duplicate;
  const adjustmentError=adjustmentBounds();
  $('adjust').disabled=busy||!draft||legacy||!!adjustmentError;
  const canExport=!!b&&state.approved&&confirmedRoutes&&!busy&&!legacy&&!remoteStale;
  for(const id of ['exportPrivate','exportPublic','exportAll','exportTeam','exportZip','exportStage','exportContestant'])$(id).disabled=!canExport;
  for(const id of ['proof','dance','details'])$(id).disabled=!b||busy||pending;
  $('exportHint').textContent=duplicate?routes.warning:remoteStale?'题目已在其他页面更新，请刷新确认后导出。':needsRevalidation?'需通过新版复核后导出；请点击“验证并使用”。':legacy?'旧题未分档，请选择四档难度重新出题。':pendingTarget?'目标红点数尚未应用，请先调整并重编。':pending?'当前为未验证草稿，请先验证。':state?.approved?'当前有效题已确认，所有导出使用同一版本。':'先验证并使用，再导出当前有效题。';
  const badge=$('badge');badge.textContent=busy?'校验中':duplicate?'路线重复':remoteStale?'页面题目已过期':legacy?'旧题未分档':pendingTarget?'目标待应用':pending?'未验证草稿':needsRevalidation?'需新版复核':b?(state.approved?'已确认使用':'校验通过'):'未载入';badge.className='badge '+(duplicate||pending||legacy||remoteStale||needsRevalidation?'draft':b?'good':'');
  $('empty').hidden=!!draft;$('boardMeta').textContent=draft?`${draft.size} × ${draft.size} / ${draft.givens.length} 格公开 / 每组 ${draft.settings.minSteps??5}–${draft.settings.maxSteps} 步`: '等待生成或导入';
  $('identity').textContent=b?`题目 ${state.questionId.slice(0,8).toUpperCase()} · 版本 ${state.revision} · ${pending?'编辑草稿':needsRevalidation?'待新版复核':state.approved?'已确认使用':'审核预览'}`:'尚无有效题';
  $('proof').disabled=$('proof').disabled||needsRevalidation;
  if(r){
    const routeText=confirmedRoutes?'✓ 20 组均不同':duplicate?routes.count+' 条不同，存在重复':pending?routes.count+' 条不同，待验证':'待重新验证';
    $('results').innerHTML='<dl>'+row('完整路线查重',routeText,confirmedRoutes?'pass':'warn')+row(`前${inferenceLimit(b.private)}步唯一解`,needsRevalidation?'待新版复核':'✓ 通过',needsRevalidation?'warn':'pass')+row('精确求解',needsRevalidation?'待新版复核':r.exactSolver?.used?'已执行并独立复核':'本次为独立复核')+row('实际舞步',`${r.travel.min}–${r.travel.max} 步`)+row('开局可推',r.openingCells.length+' 格')+row('单层累计',r.singleLayerTotal+' 格')+motionRows(b.private)+row('单格最多舞队',r.maxVisitors+' 组')+'</dl>'+`<div class="distribution">推理难度：${NAMES[r.level]||'待重新分档'} · 双层 ${r.depthCounts?.[2]??'未分档'} / 三层 ${r.depthCounts?.[3]??'未分档'}<br>公开箭头分布 <b> ${r.distribution.regions.join(' / ')} </b><br>最大连片 ${r.distribution.largest} 格 · 相邻 ${r.distribution.adjacent} 对<br>分散开关：${b.private.settings.disperse?'开启':'关闭'} · 总步数 ${r.travel.total}</div>`+(needsRevalidation?'<div class="warnings">以下为旧报告，尚未通过当前复核。正式导出已暂停。</div>':'')+(r.routeChanges?.length?`<div class="warnings">${r.routeChanges.length}组舞队有变化，其中入场 ${r.routeChanges.filter(t=>t.entryChanged).length}组、离场 ${r.routeChanges.filter(t=>t.exitChanged).length}组。请查看详情并重新导出路径。</div>`:'')+(pending?'<div class="warnings">以上报告属于上一份有效题，草稿尚未校验。</div>':r.warnings.length?`<div class="warnings">${r.warnings.map(esc).join('<br>')}</div>`:'');}
  const m=modifications();$('dotDraft').textContent=`${pendingTarget?'目标 '+$('target').value+' / 当前草稿 '+draft.dots.length+' 点，待调整 · ':''}${m.add.length||m.remove.length?`待加 ${m.add.length} · 待删 ${m.remove.length} · 草稿 ${draft.dots.length} 点`:'暂无点选修改'}${routeDirty?' · 路线已修改':''}`;$('dotDraft').classList.toggle('changed',pending);
  $('routeHelp').hidden=!$('routeEdit').checked;
  if($('viewHint'))$('viewHint').textContent=tab==='dots'?'交点可点选增删':$('routeEdit').checked?'点击格子续编路线':'仅出题审核可见';
  renderOptions();
  renderOverviewTools();
  if(draft){$('board').innerHTML=boardSVG(draft,{mode:tab,team:+$('team').value,editing:true});renderRoute();}else $('board').innerHTML='';
  document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));}
function boardSVG(p,{mode='arrows',team=0,editing=false,pure=false,steps=true,title='',event=null,exporting=false,identity=state}={}){
  if(mode==='all')return WaltzOverview.svg(p,{focus:exporting?null:overviewFocus,exporting,title,subtitle:identity?`${identity.questionId} · 版本 ${identity.revision} · 规则 20`:''});
  const n=p.size,M=68,S=580/n,W=716,H=exporting?790:716,given=new Map(p.givens),dots=new Set(event?.dots??p.dots),xy=q=>[M+(q[0]+.5)*S,M+(q[1]+.5)*S],ln=([x,y],[u,v],color,width=2,extra='')=>`<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="${color}" stroke-width="${width}" ${extra}/>`;
  let out=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title||'题目盘面')}"><rect width="${W}" height="${H}" fill="#071522"/><defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse"><path d="M0 0L6 3L0 6" fill="context-stroke"/></marker></defs>`;
  for(let j=0;j<n;j++){
    out+=`<text x="${M+(j+.5)*S}" y="43" fill="#c4d8e7" text-anchor="middle" font-size="19" font-family="sans-serif">${String.fromCharCode(65+j)}</text><text x="40" y="${M+(j+.5)*S+6}" fill="#c4d8e7" text-anchor="middle" font-size="19" font-family="sans-serif">${j+1}</text>`;
    for(let i=0;i<n;i++){
      const k=i+j*n,x=M+i*S,y=M+j*S,show=mode==='arrows'||mode==='public',gold=given.has(k);
      out+=`<rect ${editing?'class="cell-hit" data-cell="'+k+'"':''} x="${x}" y="${y}" width="${S}" height="${S}" fill="${show&&gold?'#3e341a':'#091c2c'}" stroke="#426078" stroke-width="1"/>`;
      if(show&&(mode==='arrows'||gold))out+=`<text pointer-events="none" x="${x+S/2}" y="${y+S/2+S*.17}" fill="${gold?'#f5ce60':'#e7f0f6'}" font-family="Arial,sans-serif" font-size="${S*.59}" text-anchor="middle">${ARROWS[p.arrows[k]]}</text>`;
    }
  }
  if((mode==='dots'||event)&&!pure){for(const i of dots){const x=i%(n+1),y=Math.floor(i/(n+1));if(x<n&&dots.has(i+1))out+=ln([M+x*S,M+y*S],[M+(x+1)*S,M+y*S],'#f95672',3);if(y<n&&dots.has(i+n+1))out+=ln([M+x*S,M+y*S],[M+x*S,M+(y+1)*S],'#f95672',3);}
    for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){const k=i+j*(n+1);out+=`<circle cx="${M+i*S}" cy="${M+j*S}" r="${dots.has(k)?5:2}" fill="${dots.has(k)?'#ff526b':'#527187'}"/>`;if(editing&&mode==='dots')out+=`<circle class="dot-hit" data-dot="${k}" cx="${M+i*S}" cy="${M+j*S}" r="${Math.min(15,S*.24)}" fill="transparent"/>`;}}
  if(mode==='all'||mode==='team'){
    const cast=mode==='all'?p.dancers:p.dancers[team]?[p.dancers[team]]:[];
    for(const t of cast){const c=COLORS[(t.id-1)%COLORS.length],ps=t.points;
      for(let i=1;i<ps.length;i++)out+=ln(xy(ps[i-1]),xy(ps[i]),c,mode==='all'?2.5:4,`opacity="${mode==='all'?.65:.95}" marker-end="url(#arrow)"`);
      if(ps.length>1){const [sx,sy]=xy(ps[1]),[ex,ey]=xy(ps.at(-1));out+=`<circle cx="${sx}" cy="${sy}" r="9" fill="#071522" stroke="${c}" stroke-width="3"/><rect x="${ex-6}" y="${ey-6}" width="12" height="12" fill="${c}"/>`;if(t.exitDir!==undefined){const d=[[0,-1],[1,0],[0,1],[-1,0]][t.exitDir];out+=ln(xy(ps.at(-1)),xy([ps.at(-1)[0]+d[0]*.65,ps.at(-1)[1]+d[1]*.65]),c,3,'marker-end="url(#arrow)"');}}
      if(mode==='team'||mode==='all'){
        for(let j=0;j<t.split.length;j++){const q=ps[3*j+3];if(!q)continue;const r=createWaltzRules(n);for(const foot of r.splitFeet(q,t.split[j]))out+=ln(xy(q),xy(foot),'#e5bd71',2,'stroke-dasharray="5 4"');}
        if(steps){const groups=new Map();for(let i=1;i<ps.length;i++){const k=ps[i].join(',');if(!groups.has(k))groups.set(k,[]);groups.get(k).push(i);}for(const [key,nums]of groups){const [x,y]=xy(key.split(',').map(Number));out+=`<rect x="${x-S*.26}" y="${y-11}" rx="4" width="${S*.52}" height="22" fill="#071522"/><text x="${x}" y="${y+5}" text-anchor="middle" font-size="${mode==='all'?Math.min(11,S*.15):Math.min(17,S*.22)}" fill="white" font-family="sans-serif">${mode==='all'?String(t.id).padStart(2,'0')+':':''}${nums.join('·')}</text>`;}}
      }
    }
  }
  if(event){for(const q of event.positions){const [x,y]=xy(q);out+=`<circle cx="${x}" cy="${y}" r="${S*.18}" fill="#6be9f7" stroke="white" stroke-width="2"/>`;if(event.kind==='split'){const t=p.dancers[team],axis=t.split[Math.floor(event.step/3)-1];for(const foot of createWaltzRules(n).splitFeet(q,axis)){out+=ln(xy(q),xy(foot),'#ffe08b',5);const [u,v]=xy(foot);out+=`<circle cx="${u}" cy="${v}" r="6" fill="#ffe08b"/>`;}}}}
  if(exporting)out+=`<text x="358" y="710" text-anchor="middle" fill="#e4effa" font-size="20" font-family="sans-serif">${esc(title)}</text><text x="358" y="742" text-anchor="middle" fill="#91afc4" font-size="13" font-family="sans-serif">${mode==='public'?'金色为公开箭头 · 空格供选手填写':(pure?'圆圈 起点 · 方块 终点 · 箭线 行进方向 · 金色虚线 双分点地':'圆圈 起点 · 方块 终点 · 数字 步序 · 金色虚线 双分点地')}</text><text x="358" y="769" text-anchor="middle" fill="#6c91ac" font-size="12" font-family="sans-serif">${esc(identity.questionId)} · 版本 ${identity.revision} · 规则 20</text>`;
  return out+'</svg>';
}
function overviewChips(){return `<button data-focus="all" class="${overviewFocus===null?'active':''}" aria-pressed="${overviewFocus===null}">全部</button>`+draft.dancers.map(t=>`<button data-focus="${t.id}" class="${overviewFocus===t.id?'active':''}" style="--team-color:${WaltzOverview.colors[(t.id-1)%20]}" aria-pressed="${overviewFocus===t.id}"><i></i>${String(t.id).padStart(2,'0')}</button>`).join('');}
function renderOverviewTools(){
  const all=tab==='all'&&!!draft;$('overviewTools').hidden=!all;document.querySelector('.preview').classList.toggle('overview-mode',all);
  if(all){document.querySelector('.overview-heading>span').innerHTML='<b>20队同屏</b> · '+(overviewFocus===null?'外侧编号为舞队 · 箭头指示入场':`已突出 ${String(overviewFocus).padStart(2,'0')} 号舞队`);$('overviewTeams').innerHTML=overviewChips();$('boardLegend').innerHTML='<span class="route-legend-start">▢ 外侧编号：舞队</span><span>➜ 入场方向</span><span>━ 行进</span><span>┄ 双分点地</span><span>□ 点地位置</span><span>○ 终点</span>';}
  else $('boardLegend').innerHTML='<span><i class="gold"></i>公开箭头</span><span><i class="white"></i>私有答案</span><span><i class="red"></i>初始红点</span><span id="viewHint">'+(tab==='dots'?'交点可点选增删':'仅出题审核可见')+'</span>';
}
function setOverviewFocus(id){overviewFocus=id===overviewFocus?null:id;if(overviewFocus!==null)$('team').value=String(overviewFocus-1);render();if($('dialog').open&&$('overviewModal'))renderOverviewModal();}
function renderOverviewModal(){const p=draft;$('overviewModal').innerHTML=`<div class="overview-large-board">${WaltzOverview.svg(p,{focus:overviewFocus})}</div><aside class="overview-modal-sidebar"><h3>舞队编号</h3><p>点击编号突出对应路线，其他舞队保留在原位。</p><div class="overview-teams">${overviewChips()}</div><div class="overview-key"><p>▢ 外侧编号 = 舞队编号</p><p>➜ 入场箭头 = 进入格及方向</p><p>━ 实线和箭头 = 行进方向</p><p>┄ 虚线 = 双分点地</p><p>□ 小方块 = 两侧点地位置</p><p>○ 空心圆 = 终点</p></div><p>${overviewFocus===null?'当前显示全部20队':`正在突出 ${String(overviewFocus).padStart(2,'0')} 号舞队`}</p></aside>`;}
$('overviewTeams').onclick=e=>{const b=e.target.closest('[data-focus]');if(b)setOverviewFocus(b.dataset.focus==='all'?null:+b.dataset.focus);};
$('expandOverview').onclick=()=>{modal('20组舞队 · 同屏路径总览','<div id="overviewModal"></div>');$('dialog').classList.add('overview-dialog');renderOverviewModal();};
$('dialogContent').addEventListener('click',e=>{const b=e.target.closest('[data-focus],[data-focus-team]');if(b)setOverviewFocus(b.dataset.focus==='all'?null:+(b.dataset.focus??b.dataset.focusTeam));});
$('board').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-focus-team]')){e.preventDefault();setOverviewFocus(+e.target.dataset.focusTeam);}});
function renderRoute(){const t=draft.dancers[+$('team').value];$('routeInfo').textContent=`${String(t.id).padStart(2,'0')}号 · ${Math.max(0,t.points.length-1)} 步：${t.points.slice(1).map(q=>point(q,draft.size)).join(' → ')||'空路线'}`;
  $('splits').innerHTML=$('routeEdit').checked?t.split.map((a,j)=>`<label>第 ${(j+1)*3} 步点地轴 <select data-split="${j}" aria-label="第${(j+1)*3}步点地轴">${['横向 ↔','斜向 ↘↖','纵向 ↕','斜向 ↙↗'].map((x,i)=>`<option value="${i}" ${i===a?'selected':''}>${x}</option>`).join('')}</select></label>`).join(''):'';
}
function editCell(k){if(!draft||!$('routeEdit').checked||state.job?.status==='running')return;const n=draft.size,q=[k%n,Math.floor(k/n)],r=createWaltzRules(n),t=draft.dancers[+$('team').value];
  if(t.points.length<=1){const port=r.ports(q,new Set(draft.dots))[0];if(port===undefined)throw Error('请选择可从盘外进入的边缘格');t.points=[r.outside(q,port),q];t.moves=[(port+2)%4];t.split=[];}
  else{if(t.points.length-1>=draft.settings.maxSteps)throw Error('已经达到本题设定的舞步上限');const last=t.points.at(-1),dir=r.deltas.findIndex(v=>last[0]+v[0]===q[0]&&last[1]+v[1]===q[1]);if(dir<0)throw Error('下一步须点击上下左右相邻格');const path=[...t.points,q];if(path.filter(p=>String(p)===String(q)).length>2)throw Error('同一格最多落脚两次，避免反复打转');let reversals=0;for(let i=2;i<path.length;i++)if(String(path[i])===String(path[i-2]))reversals++;if(reversals>1)throw Error('同队最多直接折返一次，请继续走向其他格子');t.points.push(q);t.moves.push(dir);if((t.points.length-1)%3===0){const axis=[0,1,2,3].find(a=>r.splitFeet(q,a).every(([x,y])=>x>=0&&y>=0&&x<n&&y<n));t.split.push(axis??0);}}
  delete t.exitDir;routeDirty=true;mark();status('路线已修改，尚未验证。');}
$('board').onclick=run(e=>{const focus=e.target.closest('[data-focus-team]');if(focus){setOverviewFocus(+focus.dataset.focusTeam);return;}const dot=e.target.closest('[data-dot]');if(dot&&tab==='dots'){if(state.job?.status==='running')return;const i=+dot.dataset.dot,at=draft.dots.indexOf(i);if(at<0)draft.dots.push(i);else draft.dots.splice(at,1);if(!targetExplicit)$('target').value=draft.dots.length;mark();return;}const c=e.target.closest('[data-cell]');if(c)editCell(+c.dataset.cell);});
$('splits').onchange=run(e=>{if(!e.target.matches('[data-split]'))return;draft.dancers[+$('team').value].split[+e.target.dataset.split]=+e.target.value;routeDirty=true;mark();});
$('size').oninput=()=>generationBounds();
$('settings').onsubmit=run(async e=>{e.preventDefault();if(await saveSettings())await start('generate',{settings:settings()});});
for(const id of ['size','minDots','minSteps','maxSteps','difficulty','clueCount','center','disperse'])$(id).onchange=run(async()=>{generationBounds();if(await saveSettings())status('生成设置已保存。现有题目与草稿保留原设置。');});
$('sample').onclick=run(()=>start('sample'));
$('import').onclick=()=>{$('file').value='';$('file').click();};$('file').onchange=run(async()=>{const file=$('file').files[0];if(!file)return;if(file.size>8*1024*1024)throw Error('配置文件不能超过8MB');let parsed;
  try{parsed=JSON.parse((await file.text()).replace(/^\uFEFF/,''));}catch{throw Error('无法读取 JSON，请选择完整的配置文件。');}
  transfer=parseTransfer(parsed);
  try{await start('import',{record:transfer.base});}catch(e){transfer=null;throw e;}});
$('approve').onclick=run(async()=>{ensure();const {warning}=routeReview();if(warning)throw Error(warning);if(targetPending())throw Error('目标红点数尚未应用，请先调整并重编');const m=modifications();if(m.add.length||m.remove.length)throw Error('红点草稿请先点击“调整并重编”，通过后再验证并使用');await start('verify',{record:draft,targetCount:+$('target').value});});
$('target').oninput=()=>{targetExplicit=true;render();if(targetPending())status(adjustmentBounds()||'目标数量尚未生效，请点击“调整并重编”。确认及导出已暂停。');};
$('adjust').onclick=run(async()=>{ensure();const issue=adjustmentBounds();if(issue)throw Error(issue);if(routeDirty)throw Error('请先验证路线草稿，或放弃草稿后调整红点');await start('adjust',{edit:{count:+$('target').value,...modifications()}});});
$('undo').onclick=run(async()=>{adopt(await api('undo',{revision:state.revision}),true);status(state.lastNotice||'已恢复上一份题目及原编号。请验证并使用后重新导出素材。');});
$('resetDraft').onclick=()=>{adopt(state,true);status('已放弃草稿，恢复当前有效题。');};
$('back').onclick=run(()=>{ensure();const t=draft.dancers[+$('team').value];if(t.points.length<=1)return;t.points.pop();t.moves.pop();t.split=t.split.slice(0,Math.floor((t.points.length-1)/3));delete t.exitDir;routeDirty=true;mark();});
$('clear').onclick=run(()=>{ensure();const t=draft.dancers[+$('team').value];t.points=[];t.moves=[];t.split=[];delete t.exitDir;routeDirty=true;$('routeEdit').checked=true;tab='team';mark();});
$('routeEdit').onchange=()=>{if($('routeEdit').checked)tab='team';render();};$('team').onchange=()=>render();
$('tabs').onclick=e=>{const b=e.target.closest('[data-tab]');if(b){tab=b.dataset.tab;render();}};
$('cancel').onclick=run(async()=>{adopt(await api('cancel'));status('已取消计算，原有效题已保留。');});
const teamLabel=id=>String(id).padStart(2,'0')+' 号';
const optionList=()=>state?.needsRevalidation?[]:(state?.bundle?.report?.choreographyCheck?.options??[]);
let comparing=null,optionSending=false;
function optionBlock(){
  if(!state?.bundle)return '请先生成或导入题目。';
  if(remoteStale)return '题目已更新，请刷新后再操作。';
  if(pendingEdits())return '请先处理当前草稿，再查看或搜索备选路线。';
  if(legacyDifficulty())return '请先选择当前支持的难度重新出题。';
  if(optionSending||state.job?.status==='running')return '正在计算，请稍候。';
  return '';
}
// Persist only the plan references. A revision change invalidates their indices.
const pickStorage='waltz.routePicks.v1';
let savedSelection;
function currentSelection(){
  const key=JSON.stringify([state.questionId,state.revision]);
  if(savedSelection?.key===key)return savedSelection;
  let saved;
  try{saved=JSON.parse(sessionStorage.getItem(pickStorage));}catch{}
  const picks=new Map(),kept=new Set();
  if(saved?.key===key&&Array.isArray(saved.picks)){
    for(const item of saved.picks){
      if(Number.isInteger(item?.index)&&Number.isInteger(item.id)&&optionList()[item.index]?.changes.some(t=>t.id===item.id))picks.set(item.id,item.index);
    }
    for(const id of Array.isArray(saved.kept)?saved.kept:[]){
      if(Number.isInteger(id)&&id>=1&&id<=20&&!picks.has(id))kept.add(id);
    }
  }else if(saved){try{sessionStorage.removeItem(pickStorage);}catch{}}
  return savedSelection={key,picks,kept,job:saved?.key===key?saved.job:null,error:saved?.key===key?String(saved.error||''):''};
}
const selectedRows=picks=>Array.from(picks,([id,index])=>({id,index})).sort((a,b)=>a.id-b.id);
function saveSelection(){
  const {key,picks,kept,job,error}=currentSelection();
  try{
    if(picks.size||kept.size)sessionStorage.setItem(pickStorage,JSON.stringify({key,picks:selectedRows(picks),kept:[...kept],job,error}));
    else sessionStorage.removeItem(pickStorage);
  }catch{} // Keep the in-memory list if this browser blocks session storage.
}
function checkSelection(c){
  const picks=selectedRows(c.picks),p=state.bundle.private;
  const cast=p.dancers.map(t=>{
    if(!c.picks.has(t.id))return t;
    return optionList()[c.picks.get(t.id)]?.changes.find(x=>x.id===t.id);
  });
  const issues=cast.some(t=>!t)?['备选已更新，请重新查看。']:picks.length?createWaltzRules(p.size).selectionIssues(cast):[];
  return {picks,issues};
}
function reviewPick(id){
  const c=comparing;
  c.index=c.picks.get(id);c.filter=id;
  $('optionFilter').value=String(id);drawOptions();
  $('optionTeams').scrollIntoView({block:'start'});
}
function changePicks(ids,remove=false,confirmed=false,keep=false){
  const c=comparing;
  const kept=currentSelection().kept;
  const replaced=ids.filter(id=>(c.picks.has(id)&&c.picks.get(id)!==c.index)||(ids.length>1&&kept.has(id)));
  if(!remove&&replaced.length&&!confirmed){
    $('replaceMessage').textContent='以下选择会改为方案 '+(c.index+1)+'。'+replaced.map(id=>teamLabel(id)+(kept.has(id)?' 已选择保留当前路线':' 原选方案 '+(c.picks.get(id)+1))).join('，')+'。';
    $('replacePicks').hidden=false;
    $('acceptReplacement').onclick=()=>changePicks(ids,false,true);
    $('chooseOption').disabled=true;
    $('acceptReplacement').focus();
    return;
  }
  for(const id of ids){
    if(remove)c.picks.delete(id);else c.picks.set(id,c.index);
    if(keep)kept.add(id);else kept.delete(id);
  }
  currentSelection().error='';
  saveSelection();drawPicks();renderOptions();
}
function drawPicks(){
  const c=comparing,{team,entries,index}=c.rows.find(x=>x.index===c.index);
  const chosen=c.picks.get(team.id),same=chosen===index;
  $('replacePicks').hidden=true;
  const kept=currentSelection().kept,original=chosen===undefined;
  const left=$('keepTeam'),right=$('addTeam');
  left.textContent=kept.has(team.id)?'✓ 已保留当前路线':'保留当前路线';
  right.textContent=same?'✓ 已选方案 '+(index+1):'选用方案 '+(index+1);
  for(const [button,active] of [[left,original],[right,same]]){
    button.setAttribute('aria-pressed',String(active));
    button.closest('.option-card').classList.toggle('will-use',active);
  }
  left.onclick=()=>changePicks([team.id],true,false,true);
  right.onclick=()=>changePicks([team.id]);
  $('teamDecision').textContent=teamLabel(team.id)+(original?
    (kept.has(team.id)?' 已保留当前路线，无需应用这队。':' 默认使用当前路线。'):
    ' 将使用方案 '+(chosen+1)+(same?'。':'。当前预览的方案 '+(index+1)+' 尚未选用。'));
  $('addGroup').hidden=entries.length===1;
  $('addGroup').textContent=`整套选用方案 ${index+1} · ${entries.length} 组`;
  $('addGroup').disabled=entries.every(x=>c.picks.get(x.team.id)===index);
  $('addGroup').onclick=()=>changePicks(entries.map(x=>x.team.id));
  const {picks,issues}=checkSelection(c);
  $('selectedCount').textContent=`待更换 ${picks.length} 组`+(kept.size?' · 已指定保留 '+[...kept].sort((a,b)=>a-b).map(teamLabel).join('、'):'')+(picks.length?' · 点队号回看':'');
  $('selectedTeams').innerHTML=picks.map(({id,index})=>
    `<span class="selected-team"><button data-review-pick="${id}" title="回看这支舞队的已选方案">${teamLabel(id)} · 方案 ${index+1}</button><button data-remove-pick="${id}" aria-label="移除 ${teamLabel(id)}">×</button></span>`).join('');
  $('clearPicks').hidden=!picks.length&&!kept.size;
  $('keepRoute').textContent=picks.length?'暂不应用':'完成，保留当前编排';
  const previous=currentSelection().error;
  $('selectionStatus').className=issues.length||previous?'warn':'';
  $('selectionStatus').textContent=issues.length?'可以继续调整。'+issues.join(' '):previous?`上次未能应用，清单已保留。${previous}`:
    picks.length?'未选舞队保留原路线。应用时复核唯一解、难度和开局。成功后可撤销，正式导出前需重新确认。':'当前没有需要更换的舞队。可继续选其他队，或直接关闭窗口。';
  $('chooseOption').disabled=!picks.length||!!issues.length||!!optionBlock();
  $('chooseOption').textContent=picks.length?`校验并应用 ${picks.length} 组`:'校验并应用';
  for(const b of $('optionList').children){
    const row=c.list[+b.dataset.optionIndex];
    const ids=row.entries.filter(x=>c.picks.get(x.team.id)===row.index).map(x=>teamLabel(x.team.id));
    const mark=b.querySelector('.chosen-mark');mark.hidden=!ids.length;mark.textContent='已选 '+ids.join('、');
  }
}
function optionChange(p,rules,team){
  const old=p.dancers.find(t=>t.id===team.id),path=rules.routeKey(old)!==rules.routeKey(team);
  const changes=[];
  if(path)changes.push('行进路线');
  if(JSON.stringify(old.split)!==JSON.stringify(team.split))changes.push('点地');
  if(old.moves[0]!==team.moves[0])changes.push('入场');
  if(old.exitDir!==team.exitDir)changes.push('离场');
  const detail=path?'更改'+changes.join('、'):changes.length?'路线不变，仅改'+changes.join('、'):'路线不变';
  return {path,detail};
}
function renderOptions(){
  const report=state?.bundle?.report?.choreographyCheck,options=optionList(),reason=optionBlock();
  const p=state?.bundle?.private,rules=p&&createWaltzRules(p.size);
  const ids=[...new Set(options.flatMap(o=>o.changes.filter(t=>optionChange(p,rules,t).path).map(t=>t.id)))].sort((a,b)=>a-b);
  $('routeOptions').hidden=!state?.bundle;
  $('viewOptions').disabled=!!reason||!options.length;
  $('viewOptions').textContent=options.length?`备选路线 · ${options.length} 套`:'备选路线';
  $('searchOptions').disabled=!!reason;
  $('optionSummary').textContent=reason||(options.length?`${ids.length} 组可更换路线，涉及 ${ids.map(teamLabel).join('、')}。可逐队对比，混选后一起应用。`:
    state?.needsRevalidation?'请重新搜索并复核当前题目，再选择备选路线。':Array.isArray(report?.options)?'本次未找到可用备选，可以重新搜索。':'点击「重新搜索」，为当前题目寻找其他可用路线。');
  const count=state&&currentSelection().picks.size;
  if(count)$('optionSummary').textContent=`已选 ${count} 组，尚未应用。`+$('optionSummary').textContent;
}
function optionCard(p,t,m,label,recommended,key){
  const board=boardSVG({...p,dancers:[t]},{mode:'team',pure:true,steps:true,title:label})
    // Move arrowheads clear of the step numbers on these small boards.
    .replace('refX="5"','refX="'+(5+Math.min(5.6,42/p.size))+'"')
    .replaceAll('id="arrow"',`id="arrow-${key}"`).replaceAll('url(#arrow)',`url(#arrow-${key})`);
  const path=t.points.slice(1).map(q=>point(q,p.size)).join(' → ');
  return `<article class="option-card ${key}"><div class="route-choice"><h3>${label}${recommended?'<span class="pick">推荐</span>':''}</h3><button type="button" id="${key==='before'?'keepTeam':'addTeam'}"></button></div>
    <dl>${[['落脚格数',m.cells],['最大跨度',Number(m.span).toFixed(1)],['总步数',m.steps]].map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${board}<p class="option-path">${esc(path)}</p>
    <p class="option-ports">入场 ${ARROWS[t.moves[0]]}　离场 ${ARROWS[t.exitDir]}　重复落脚 ${m.repeats} 次</p>
    <p class="option-ports">点地　${t.split.map((axis,i)=>`第${3*(i+1)}步 ${['横向','↘↖','纵向','↙↗'][axis]}`).join('　')}</p></article>`;
}
function openOptions(){
  const reason=optionBlock();if(reason)throw Error(reason);
  const p=state.bundle.private,rules=createWaltzRules(p.size);
  const byTeam=new Map(),best=new Map(p.dancers.map(t=>[t.id,rules.routeMetrics(t).score]));
  const list=optionList().map((o,index)=>{
    const entries=o.changes.map(team=>{
      const m=rules.routeMetrics(team),id=team.id;
      byTeam.set(id,(byTeam.get(id)||0)+1);
      best.set(id,Math.max(best.get(id),m.score));
      return {team,m,...optionChange(p,rules,team)};
    });
    return {index,entries};
  });
  if(!list.length)throw Error('请先重新搜索备选路线。');
  const focus=Number($('team').value)+1;
  const ids=[...byTeam.keys()].sort((a,b)=>a-b);
  const picks=currentSelection().picks,first=selectedRows(picks)[0];
  comparing={revision:state.revision,questionId:state.questionId,list,best,picks,filter:first?.id??(byTeam.has(focus)?focus:0),index:first?.index??null};
  $('dialog').classList.add('options-dialog');
  modal('备选路线',`<div id="optionBrowser"><div class="option-layout">
    <section class="option-picker"><label>按舞队查看<select id="optionFilter"><option value="0">全部 · ${list.length} 套</option>${ids.map(id=>`<option value="${id}">${teamLabel(id)} · ${byTeam.get(id)} 套</option>`).join('')}</select></label>
    <p class="option-caption">点列表只看预览。请在想用的路线图上选择「保留当前路线」或「选用方案」。金色「推荐」仅供参考。</p>
    <div id="optionList" aria-label="备选方案"></div></section>
    <section class="option-detail"><div class="pick-header"><div id="optionTeams"></div>
    <div class="pick-buttons"><button id="addGroup"></button></div></div>
    <div id="teamDecision" role="status"></div><div id="optionImpact"></div>
    <div id="replacePicks" hidden><span id="replaceMessage"></span><button id="acceptReplacement">确认替换</button><button id="cancelReplacement">取消</button></div>
    <div id="optionBoards"></div>
    <p class="option-caption">落脚格数按不同格子计算。跨度是相距最远的两个落脚格中心之间的直线距离，单位为格。图中数字是步序，金色虚线表示双分点地。</p></section>
    </div><div class="option-actions">
    <div class="pick-tray"><strong id="selectedCount"></strong> <button id="clearPicks">清空清单</button>
    <div id="selectedTeams" aria-label="已选清单，点击舞队回看方案"></div><div id="selectionStatus" role="status"></div></div>
    <button id="keepRoute">暂不应用</button><button class="primary" id="chooseOption"></button></div></div>`);
  $('optionFilter').value=String(comparing.filter);
  $('optionFilter').onchange=e=>{comparing.filter=+e.target.value;comparing.index=null;drawOptions();};
  $('optionList').onclick=e=>{
    const b=e.target.closest('[data-option-index]');if(!b)return;
    comparing.index=+b.dataset.optionIndex;
    drawComparison();
  };
  $('optionTeams').onclick=e=>{
    const b=e.target.closest('[data-option-team]');if(!b)return;
    comparing.filter=+b.dataset.optionTeam;$('optionFilter').value=String(comparing.filter);drawOptions();
  };
  $('cancelReplacement').onclick=drawPicks;
  $('clearPicks').onclick=()=>{currentSelection().kept.clear();changePicks([...comparing.picks.keys()],true);};
  $('selectedTeams').onclick=e=>{
    const review=e.target.closest('[data-review-pick]'),remove=e.target.closest('[data-remove-pick]');
    if(review)reviewPick(+review.dataset.reviewPick);
    else if(remove)changePicks([+remove.dataset.removePick],true);
  };
  $('keepRoute').onclick=()=>$('dialog').close();
  $('chooseOption').onclick=run(()=>submitOption('choose'));
  drawOptions();
}
function drawOptions(){
  const c=comparing;
  // Keep each original index intact when sorting or filtering joint changes.
  const rows=c.list.map(({index,entries})=>{
    const item=c.filter?entries.find(x=>x.team.id===c.filter):entries.filter(x=>x.path).reduce((a,b)=>a.m.score>=b.m.score?a:b);
    return item?{index,entries,...item}:null;
  }).filter(Boolean).sort((a,b)=>Number(b.path)-Number(a.path)||b.m.score-a.m.score||a.index-b.index);
  c.rows=rows;
  if(!rows.some(x=>x.index===c.index))c.index=rows[0].index;
  $('optionList').innerHTML=rows.map(({index,entries,team,m,path,detail})=>`<button data-option-index="${index}" aria-pressed="${index===c.index}">
    <strong>方案 ${index+1} · ${teamLabel(team.id)}${path&&m.score===c.best.get(team.id)?'<span class="pick">推荐</span>':''}</strong>
    <span>${esc(detail)}</span><span>${m.cells} 格 · 跨度 ${Number(m.span).toFixed(1)} · ${m.steps} 步</span>
    ${entries.length>1?`<small>联动 ${entries.map(x=>teamLabel(x.team.id)).join('、')}</small>`:''}<small class="chosen-mark" hidden></small></button>`).join('');
  drawComparison();
  const active=$('optionList').querySelector('[aria-pressed="true"]');
  if(active)$('optionList').scrollTop=active.offsetTop;
}
function drawComparison(){
  const c=comparing,p=state.bundle.private;
  const {index,entries,team,m,path}=c.rows.find(x=>x.index===c.index);
  const old=p.dancers.find(t=>t.id===team.id),current=createWaltzRules(p.size).routeMetrics(old);
  for(const b of $('optionList').children)b.setAttribute('aria-pressed',String(+b.dataset.optionIndex===index));
  $('optionTeams').innerHTML=`<strong>${entries.length>1?'联动方案，逐队查看':'对比舞队'}</strong>`+
    entries.map(x=>`<button data-option-team="${x.team.id}" aria-pressed="${x.team.id===team.id}">${teamLabel(x.team.id)}</button>`).join('');
  $('optionBoards').innerHTML=optionCard(p,old,current,'当前路线',path&&current.score===c.best.get(team.id),'before')+
    optionCard(p,team,m,`方案 ${index+1}`,path&&m.score===c.best.get(team.id),'after');
  // Clicking the diagram and its own button have exactly the same effect.
  for(const id of ['keepTeam','addTeam']){
    const button=$(id),card=button.closest('.option-card');
    card.onclick=e=>{
      if(!e.target.closest('button')&&!window.getSelection()?.toString())button.click();
    };
  }
  const entry=entries.find(x=>x.team.id===team.id);
  $('optionImpact').textContent='方案 '+(index+1)+' 将'+entry.detail+'。'+
    (entries.length>1?'图上的选择只影响本队。整套选用会同时更换上方列出的 '+entries.length+' 组。':'');
  drawPicks();
}
async function submitOption(action){
  const reason=optionBlock();if(reason)throw Error(reason);
  let data={questionId:state.questionId};
  if(action==='choose'){
    const c=comparing;
    if(!c||c.revision!==state.revision||c.questionId!==state.questionId||!optionList()[c.index])throw Error('题目已更新，请重新查看备选路线。');
    const {picks,issues}=checkSelection(c);
    if(!picks.length||issues.length||!$('replacePicks').hidden)throw Error(issues.join(' ')||'请先确认要应用的清单。');
    data.picks=picks;$('dialog').close();
  }else if(currentSelection().picks.size&&!window.confirm('重新搜索成功后，当前未应用的清单会清空。继续搜索吗？'))return;
  optionSending=true;renderOptions();
  try{await start(action,data);}
  catch(e){
    if(action==='choose'&&currentSelection().picks.size){currentSelection().error=e.message;saveSelection();}
    if(e.code==='STALE_QUESTION')remoteStale=true;
    if(e.code==='REVALIDATION_REQUIRED')state.needsRevalidation=true;
    throw e;
  }finally{optionSending=false;render();}
}
$('viewOptions').onclick=run(openOptions);
$('searchOptions').onclick=run(()=>submitOption('options'));
$('dialog').addEventListener('close',()=>{$('dialog').classList.remove('options-dialog');comparing=null;});
function modal(title,html){$('dialogTitle').textContent=title;$('dialogContent').innerHTML=html;$('dialog').showModal();}
$('closeDialog').onclick=()=>$('dialog').close();$('dialog').onclose=()=>{$('dialog').classList.remove('overview-dialog');clearInterval(playTimer);playTimer=null;};
function evidence(tree,n,arrows){
  if(!tree)return '';
  if(tree.chain){const a=arrows.slice();let html='';for(const step of tree.chain){html+=`推导 ${cell(step.cell,n)} ${ARROWS[step.dir]}：`+step.rejected.map(x=>{const b=a.slice();b[step.cell]=x.dir;return `假设 ${ARROWS[x.dir]}，${evidence(x.tree,n,b)}`;}).join('；')+'<br>';a[step.cell]=step.dir;}return html+evidence(tree.end,n,a);}
  if(tree.branches)return `对 ${cell(tree.cell,n)} 的四个方向分别假设：<ul>`+tree.branches.map((b,i)=>{const a=arrows.slice();a[tree.cell]=i;return `<li>${ARROWS[i]}：${evidence(b,n,a)}</li>`;}).join('')+'</ul>';
  const p=state.bundle.private,t=p.dancers[tree.team-1];
  if(!t)return '详见完整证明树';if(tree.step>inferenceLimit(p))return '该证据超出本难度允许的推理步数，请重新验证';
  const short={...t,points:t.points.slice(0,tree.step+1),moves:t.moves.slice(0,tree.step),split:t.split.slice(0,Math.floor(tree.step/3)),exitDir:undefined};
  const trace=createWaltzRules(n).submissionTrace({...p,arrows},short),reason=trace.failure?.reason||trace.error;
  const valid=trace.failure&&['blocked','sweep'].includes(trace.failure.type)&&trace.failure.step===tree.step;
  return `引用 ${String(tree.team).padStart(2,'0')}号舞队第 ${tree.step} 步：${valid?esc(reason):'当前已知信息下未复核到指定碰撞，请重新验证题目。'+esc(reason||'')}`;
}
$('proof').onclick=()=>{
  const {private:p,report:r}=state.bundle,path=r.proof?.path;
  if(!Array.isArray(path)||!r.depthCounts||path.some(s=>!Number.isInteger(s.cell)||!Array.isArray(s.rejected))){
    modal('旧版推理报告','<p>此报告未取得四档证明或格式已过期，请选择明确难度重新验证。下面仅展示原始记录。</p><pre>'+esc(JSON.stringify(r.proof,null,2))+'</pre>');return;
  }
  if(path.length===0&&p.givens.length===p.size*p.size){
    modal('逐格推理','<p>全部 '+p.givens.length+' 格箭头已公开，无需推理。</p>');return;
  }
  const known=Array(p.size*p.size).fill(-1);for(const [i,d]of p.givens)known[i]=d;
  const cards=path.map((s,i)=>{
    const context=known.slice();
    const rejected=s.rejected.map(x=>{const trial=context.slice();trial[s.cell]=x.dir;return `<p>假设 ${cell(s.cell,p.size)} 为 ${ARROWS[x.dir]}：${evidence(x.tree,p.size,trial)}</p>`;}).join('');
    const dependencies=Array.isArray(s.parents)?(s.parents.length?s.parents.map(c=>cell(c,p.size)).join('、'):'无需引用其他已知箭头'):'旧报告未记录，请重新验证';
    known[s.cell]=s.dir;
    return `<details data-proof-cell="${s.cell}"><summary>${String(i+1).padStart(2,'0')} · ${cell(s.cell,p.size)} <b>${ARROWS[s.dir]}</b> · ${s.depth}层推理</summary><div class="proof-card"><p>依赖已知格：${dependencies}</p>${rejected}<p>排除其他三个方向，确定 ${cell(s.cell,p.size)} 为 <b>${ARROWS[s.dir]}</b>。</p><details><summary>查看完整证明树</summary><pre>${esc(JSON.stringify(s,null,2))}</pre></details></div></details>`;
  }).join('');
  modal(`逐格推理 · 仅引用前${inferenceLimit(p)}步`,`<p>共 ${path.length} 个推导格；单层 ${r.depthCounts[1]}，双层 ${r.depthCounts[2]}，三层 ${r.depthCounts[3]}。每条回放只使用公开箭头、此前结论和当前假设。</p>`+cards);
};
function routeChangeDetails(report){
  const changes=report.routeChanges??report.adjustment?.routeChanges;
  if(!changes)return report.adjustment?'<p>这次调整未记录完整的进出场变化。</p>':'';
  if(!changes.length)return '<p>此次调整未改变行进、点地及进出场。</p>';
  return '<h3>舞队变化</h3>'+changes.map(t=>`<p>${String(t.id).padStart(2,'0')}号：${[t.pathChanged?'行进改变':'',t.splitChanged?'点地改变':'',t.entryChanged?'入场改变':'',t.exitChanged?'离场改变':''].filter(Boolean).join('、')}。${t.entryChanged?'入场 '+JSON.stringify(t.before.entry)+' → '+JSON.stringify(t.after.entry)+'。':''}${t.exitChanged?'离场 '+point(t.before.lastCell,state.bundle.private.size)+' '+ARROWS[t.before.exitDir]+' → '+point(t.after.lastCell,state.bundle.private.size)+' '+ARROWS[t.after.exitDir]+'。':''}</p>`).join('');
}
$('details').onclick=()=>{const r=state.bundle.report;modal('校验与舞步详情',`${state.needsRevalidation?'<p class="warn">尚未通过当前版本复核；以下为旧报告，不能用于正式导出。</p>':`<p class="pass">✓ 前${inferenceLimit()}步全盘唯一解 · ✓ 全盘覆盖 · ✓ 完整舞步及进出场扫碰校验</p>`}${r.exactSolver?`<p>精确求解器：${esc(r.exactSolver.backend)} ${esc(r.exactSolver.backendVersion)}；状态 ${esc(r.exactSolver.status)}；候选 ${r.exactSolver.candidateRoutes} 条，耗时 ${r.exactSolver.wallTimeMs} 毫秒。结论仅针对本次候选池，最终题已通过独立复核。</p>`:''}<p>实际步数：${r.travel.steps.map((v,i)=>`${i+1}队 ${v}步`).join(' / ')}</p><p>${state.needsRevalidation?'旧报告':`前${inferenceLimit()}步`}证据最后引用步数：${esc(JSON.stringify(r.lastEvidenceStep))}</p><p>开局直接确定：${r.openingCells.map(i=>cell(i,state.bundle.private.size)).join('、')||'无'}</p>${motionDetails(state.bundle.private,r.motionSearch)}<p>替代舞步检查：${r.choreographyCheck?esc(r.choreographyCheck.summary)+' 候选路线 '+r.choreographyCheck.routeCandidates+' 条，已复核可用方案 '+r.choreographyCheck.verifiedCandidates+' 套，用时 '+r.choreographyCheck.elapsedMs+' 毫秒。':'此报告未执行主动替代检查；自动出题或红点调整后会执行。'}</p>${routeChangeDetails(r)}<p>以上是本次搜索与当前编排的结果，不代表全局数学最大值。</p><details><summary>完整校验 JSON</summary><pre>${esc(JSON.stringify(r,null,2))}</pre></details>`);};
$('dance').onclick=()=>{const p=state.bundle.private,t=p.dancers[+$('team').value],trace=createWaltzRules(p.size).submissionTrace(p,t);if(trace.failure||trace.error){status(trace.failure?.reason||trace.error,true);return;}const events=[trace.initial,...trace.steps.flatMap(s=>[s.land,s.split,s.exit].filter(Boolean))];let index=0;modal(`${String(t.id).padStart(2,'0')}号舞队 · 舞步校验`, '<p>落脚触发箭头 → 每3步双分点地 → 激光平移 → 收腿 → 离场。以下逐事件查看校验状态。</p><div class="step-strip"><button id="play">自动播放</button><button id="prevEvent">上一事件</button><button id="nextEvent">下一事件</button><span id="eventLabel"></span></div><div id="playback" class="playback-svg"></div>');
  const draw=()=>{$('eventLabel').textContent=`第 ${events[index].step} 步 · ${{start:'盘外待入场',land:'落脚及平移完成',split:'双分点地平移完成',exit:'离场'}[events[index].kind]} · ${index+1}/${events.length}`;$('playback').innerHTML=boardSVG(p,{mode:'dots',team:+$('team').value,event:events[index]});};
  $('prevEvent').onclick=()=>{index=Math.max(0,index-1);draw();};$('nextEvent').onclick=()=>{index=Math.min(events.length-1,index+1);draw();};$('play').onclick=()=>{if(playTimer){clearInterval(playTimer);playTimer=null;$('play').textContent='自动播放';}else{$('play').textContent='暂停';playTimer=setInterval(()=>{index=(index+1)%events.length;draw();},850);}};draw();};
function questionFilename(puzzle, kind, dots = puzzle.dots) {
  const suffix = {private: '', contestant: '-选手配置', stage: '-舞台配置', edit: '-编辑配置'}[kind];
  return `1-${dots.length}红点${puzzle.givens.length}箭头${suffix}.json`;
}
function download(blob,name){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
$('portable').onclick=run(()=>{
  ensure();
  if(remoteStale||state.job?.status==='running')throw Error('请等待计算完成并确认当前题目。');
  const file={format:'waltz-edit/1',private:state.bundle.private};
  if(pendingEdits())file.edit={dots:draft.dots,dancers:draft.dancers,target:$('target').value,explicit:targetExplicit,team:+$('team').value};
  parseTransfer(file);
  download(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}),questionFilename(file.private, 'edit', file.edit?.dots));
  status('已保存编辑配置，含标准答案。换设备后点击「导入配置」继续修改。');
});
function checkExport(){
  const routes=routeReview();
  if(routes.warning)throw Error(routes.warning);
  if(routes.count!==20||state.bundle?.report?.distinctRouteCount!==20)throw Error('请先通过全部20组路线查重，再导出。');
  if(remoteStale)throw Error('题目已在其他页面更新，请刷新确认后导出。');
  if(state.needsRevalidation)throw Error('请先点击“验证并使用”，通过当前版本复核后再导出。');
  if(targetPending())throw Error('目标红点数尚未应用，请先调整并重编');
  if(!state.approved||pendingEdits()||legacyDifficulty()||state.job?.status==='running')throw Error('请先验证并使用当前题目');
}
function exportContext(){checkExport();return {questionId:state.questionId,revision:state.revision,puzzle:clone(state.bundle.private),style:$('routeStyle').value};}
function assertLocalExport(context){checkExport();if(context.questionId!==state.questionId||context.revision!==state.revision)throw Error('页面题目已变化，请重新导出。');}
const exportQuery=context=>new URLSearchParams({questionId:context.questionId,revision:String(context.revision)});
async function exportResponse(response){
  if(response.ok)return response;
  const error=await response.json();if(error.code==='STALE_QUESTION'){remoteStale=true;render();}
  if(error.code==='REVALIDATION_REQUIRED'){state.needsRevalidation=true;state.approved=false;render();}
  throw Error(error.error||'导出失败');
}
async function validateExport(context){
  assertLocalExport(context);
  const response=await exportResponse(await localFetch('/api/export-check?'+exportQuery(context)));
  const actual=await response.json();
  if(actual.questionId!==context.questionId||actual.revision!==context.revision)throw Error('导出校验身份不一致，已停止。');
  assertLocalExport(context);
}
async function exportJSON(kind){
  const context=exportContext(),query=exportQuery(context);query.set('kind',kind);
  const response=await exportResponse(await localFetch('/api/export?'+query)),record=await response.json();
  if(record.questionId!==context.questionId||record.revision!==context.revision)throw Error('导出内容与页面题目不一致，已停止。');
  await validateExport(context);
  download(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}),questionFilename(context.puzzle, kind));
}
async function exportPNG(renderSVG,suffix){
  const context=exportContext();await validateExport(context);
  const blob=await png(renderSVG(context));await validateExport(context);
  download(blob,`${context.questionId}-r${context.revision}-${suffix}.png`);
}
async function png(svg){const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));try{const img=new Image();img.src=url;await img.decode();const c=document.createElement('canvas');const box=svg.match(/viewBox="([0-9. ]+)"/)[1].split(' ').map(Number);c.width=1432;c.height=Math.round(1432*box[3]/box[2]);const ctx=c.getContext('2d');ctx.drawImage(img,0,0,c.width,c.height);return await new Promise((ok,bad)=>c.toBlob(b=>b?ok(b):bad(Error('图片导出失败')),'image/png'));}finally{URL.revokeObjectURL(url);}}
function routeSvg(team,all=false,context=exportContext()){
  const p=context.puzzle,pure=context.style==='pure';
  return boardSVG(p,{mode:all?'all':'team',team,pure:true,steps:!pure,title:all?'命运华尔兹 · 全部舞队路径':`命运华尔兹 · ${String(team+1).padStart(2,'0')}号舞队 · ${pure?'纯路径':'步序路径'}`,exporting:true,identity:context});
}
$('exportPrivate').onclick=run(()=>exportJSON('private'));$('exportStage').onclick=run(()=>exportJSON('stage'));$('exportContestant').onclick=run(()=>exportJSON('contestant'));
$('exportPublic').onclick=run(()=>exportPNG(c=>boardSVG(c.puzzle,{mode:'public',title:'命运华尔兹 · 选手观看盘面',exporting:true,identity:c}),'选手盘面'));
$('exportAll').onclick=run(()=>exportPNG(c=>routeSvg(0,true,c),'全部路径'));
$('exportTeam').onclick=run(()=>{const team=+$('team').value;return exportPNG(c=>routeSvg(team,false,c),`${team+1}号路径`);});
$('exportZip').onclick=run(async()=>{
  const context=exportContext(),files=[];$('exportZip').disabled=true;
  try{
    await validateExport(context);
    for(let i=0;i<20;i++){
      assertLocalExport(context);if(i>0&&i%5===0)await validateExport(context);
      status(`正在导出分队路径 ${i+1}/20…`);
      files.push({name:`${context.questionId}-r${context.revision}/${String(i+1).padStart(2,'0')}号舞队.png`,data:new Uint8Array(await(await png(routeSvg(i,false,context))).arrayBuffer())});
    }
    await validateExport(context);download(WaltzRouteZip(files),`${context.questionId}-r${context.revision}-分队路径.zip`);status('20组分队路径已打包。');
  }finally{render();}
});
$('team').innerHTML=Array.from({length:20},(_,i)=>`<option value="${i}">${String(i+1).padStart(2,'0')}号舞队</option>`).join('');
window.addEventListener('beforeunload',e=>{if(pendingEdits()){e.preventDefault();e.returnValue='';}});
run(async()=>{await refresh();fillSettings(state.preferences);if(state.job?.status==='running')watch();else if(state.difficultyNotice)status(state.difficultyNotice);else if(legacyDifficulty())status('旧题未分档，请选择四档难度重新出题；原题文件保留。');else if(state.needsRevalidation)status(state.revalidationNotice);else if(state.lastNotice)status(state.lastNotice);else status(state.bundle?'已恢复上次保存的有效题。':'工作台已就绪。可自动出题、导入配置或载入样题。');})();
