'use strict';
// The CP model is exact for the sampled route pool, never a claim that every
// possible board/choreography has been enumerated. JS remains the verifier.
const {randomInt}=require('node:crypto');
const Runtime=require('../solver/runtime.cjs');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function prepare(config,board,deadline){
 const api=require('./index.cjs'),{WaltzInference:I,WaltzLong:Long,WaltzShort:S}=api.engine,r=api.engine.createWaltzRules(config.size);
 const p={...board,difficulty:config.difficulty,minSteps:config.minSteps,maxSteps:config.maxSteps},teams=[],seen=new Set();
 let certifiedPrefix=false;
 if(config.difficulty!=='intro'&&p.givens?.length<=config.clueCount){
  const cells=p.givens.map(([i])=>i),known=new Set(cells);
  const direct=S.shuffle([...api.engine.WaltzGraded.planner(p).single(cells).rounds.keys()]);
  if(config.pinCenter&&!known.has(I.centerIndex(config.size))&&cells.length<config.clueCount){const c=I.centerIndex(config.size);cells.push(c);known.add(c);}
  for(const c of direct)if(cells.length<config.clueCount&&!known.has(c)){cells.push(c);known.add(c);}
  if(cells.length===config.clueCount){
   p.givens=cells.map(i=>[i,p.arrows[i]]);
   const certificate=I.verify({...p,minSteps:5,maxSteps:Math.max(...p.dancers.map(t=>t.moves.length))},config.difficulty,Math.min(deadline,Date.now()+2000)).puzzle;
   certifiedPrefix=!!certificate&&same(Array.from(certificate.arrows),Array.from(p.arrows));
  }
 }

 function add(t){
  if(t.moves.length<config.minSteps||t.moves.length>config.maxSteps||I.pacingError(t.points))return;
  const trace=r.submissionTrace(p,{...t,exitDir:undefined}),last=trace.steps?.at(-1);
  if(trace.error||trace.failure||!last)return;
  const exits=r.ports(t.points.at(-1),new Set((last.split??last.land).dots));if(!exits.length)return;
  const key=JSON.stringify([t.points,t.split]);if(seen.has(key))return;seen.add(key);
  teams.push({...t,exitDir:exits.includes(t.exitDir)?t.exitDir:exits[0]});
 }
 p.dancers.forEach(add);
 const prefixes=p.dancers.map(t=>I.observed(t,p));
 for(const t of S.shuffle(p.dancers.slice())){
  if(Date.now()>=deadline)break;
  const desired=config.minSteps+randomInt(config.maxSteps-config.minSteps+1);
  const draft={...p,minSteps:desired,dancers:prefixes};
  const variant=api.engine.WaltzShort.extend(draft,Math.min(deadline,Date.now()+60),true,new Set([t.id]));
  add(variant.dancers[t.id-1]);
 }

 // Multiple short samples diversify both entry positions and legal suffixes.
 for(let pass=0;pass<3&&Date.now()<deadline;pass++)for(const t of Long.candidates(p,Math.min(deadline,Date.now()+900)))add(t);
 const choose=Long.cluePlanner(p),families=[],byPrefix=new Map(),lookup=new Map();
 const rows=teams.map((team,i)=>{
  const t=I.observed(team,p),key=JSON.stringify([t.points,t.split]);
  if(!byPrefix.has(key)){byPrefix.set(key,families.length);families.push({rows:[],witnesses:choose.witnesses(team)});}
  families[byPrefix.get(key)].rows.push(i);lookup.set(JSON.stringify([team.points,team.split]),i);
  const cells=[...new Set([...team.points.slice(1),...team.split.flatMap((axis,j)=>r.splitFeet(team.points[3*j+3],axis))].map(([x,y])=>x+y*p.size))];
  return {team,cells,score:r.routeMetrics(team).score};
 });
 let hints;
 if(p.givens?.length===config.clueCount&&(!config.pinCenter||p.givens.some(([i])=>i===I.centerIndex(config.size)))){
  const indices=p.dancers.map(t=>lookup.get(JSON.stringify([t.points,t.split])));
  if(indices.every(i=>i!==undefined)&&new Set(indices).size===20){
   const valid=I.verify({...p,minSteps:config.minSteps,maxSteps:config.maxSteps},config.difficulty,Math.min(deadline,Date.now()+1500)).puzzle;
   if(valid&&same(Array.from(valid.arrows),Array.from(p.arrows)))hints={selectedRows:indices,publicCells:p.givens.map(([i])=>i)};
  }
 }
 let fixed={};
 if(config.difficulty!=='intro'&&(hints||certifiedPrefix)&&!config.disperse){
  const desired=prefixes.map(t=>byPrefix.get(JSON.stringify([t.points,t.split])));
  if(desired.every(i=>i!==undefined))fixed={fixedPublicCells:p.givens.map(([i])=>i),fixedFamilyCounts:Object.fromEntries(families.map((_,j)=>[j,desired.filter(i=>i===j).length]))};
 }
 return {protocol:Runtime.PROTOCOL,settings:config,board:p,rows,families,hints,...fixed,seed:randomInt(1,2147483647),maxTimeSeconds:25};
}
async function generate(config,onProgress=()=>{},options={}){
 const api=require('./index.cjs'),s=api.settings(config),{WaltzInference:I,WaltzShort:S,WaltzLevelLayouts:L}=api.engine;
 const solve=options.solve||((input)=>Runtime.solve(input,{signal:options.signal,onProgress}));
 if(!options.solve&&!Runtime.status().ready)throw Object.assign(Error(Runtime.status().message),{code:'SOLVER_NOT_READY'});
 const budget=options.budgetMs??(s.retry?150000:115000),deadline=Date.now()+budget,start=Date.now(),scope=I.proofLimit(s.difficulty);
 let layouts=L.filter(l=>l.size===s.size&&l.level===s.difficulty);
 if(!layouts.length)layouts=L.filter(l=>l.size===s.size);
 const compatible=l=>l.routes.every(t=>t[1].length>=s.minSteps&&t[1].length<=s.maxSteps);
 const prioritized=S.shuffle(layouts.slice()).sort((a,b)=>Number(b.proofSteps===scope)-Number(a.proofSteps===scope)||Number(compatible(b))-Number(compatible(a))||Number(b.exact===true)-Number(a.exact===true)||Math.abs(a.requiredCells.length-s.clueCount)-Math.abs(b.requiredCells.length-s.clueCount));
 const attempts=[];let lastReason='候选不足',boardAttempts=0;
 for(const layout of prioritized.slice(0,10)){
  if(Date.now()>=deadline-2500)break;
  if(options.signal?.aborted)throw Object.assign(Error('已取消'),{code:'SOLVER_CANCELLED'});
  const transform=randomInt(8),p=S.transform(layout,transform%4,transform>=4);p.givens=p.requiredCells.map(i=>[i,p.arrows[i]]);
  if(s.centerDir!==undefined&&p.arrows[I.centerIndex(s.size)]!==s.centerDir)continue;
  boardAttempts++;
  onProgress(`正在准备第${boardAttempts}组完整舞步候选；本难度仅使用前${scope}步推理…`);
  const input=prepare(s,p,Math.min(deadline-1500,Date.now()+6000));
  if(input.rows.length<20){attempts.push({candidateRoutes:input.rows.length,status:'INSUFFICIENT_POOL'});continue;}
  const exclusions=[];input.routeExclusions=input.hints?[input.hints.selectedRows]:[];
  for(let retry=0;retry<5&&Date.now()<deadline-1500;retry++){
   input.exclusions=exclusions;input.maxTimeSeconds=Math.max(.1,Math.min(options.perSolveSeconds??30,(deadline-Date.now()-1200)/1000));
   onProgress(`精确联合求解：${input.rows.length}条完整路线，选择20队和${s.clueCount}个公开格；前${scope}步推理。`);
   const result=await solve(input);attempts.push({...result.solver});
   if(!result.selection&&input.routeExclusions.length&&result.solver.status==='INFEASIBLE'){input.routeExclusions=[];onProgress('已检查可替代完整路线，当前池未找到新组合，继续复核可行编排…');continue;}
   if(!result.selection){lastReason=result.solver.status==='INFEASIBLE'?'当前采样候选组合不可行':'本轮求解时限内未取得可用结果';break;}
   const {selectedRows,publicCells}=result.selection;
   try{
    if(selectedRows.length!==20||publicCells.length!==s.clueCount||new Set(selectedRows).size!==20)throw Error('求解器返回的数量不符');
    const dancersFor=indices=>indices.map((j,i)=>({...input.rows[j].team,id:i+1}));
    const candidate={...p,dancers:dancersFor(selectedRows),givens:publicCells.map(i=>[i,p.arrows[i]])};
    onProgress(`已取得精确编排，正在独立复核前${scope}步唯一解、${s.difficulty}难度和完整激光变化…`);
    let out=api.compile(s,candidate);
    const solvedDots=out.private.dots.length;
    try{
     onProgress('独立复核通过，正在保留开局推理效果的前提下尝试红点增密…');
     const dense=api.engine.WaltzDots.dense({...out.private,minSteps:s.minSteps,maxSteps:s.maxSteps,difficulty:s.difficulty,grade:out.report.proof},Date.now()+900);
     if(dense.dots.length>out.private.dots.length){out=api.compile(s,dense);out.report.density=dense.density;}
    }catch{/* The already certified CP candidate remains usable. */}

    out.report.exactSolver={...result.solver,used:true,attempts:attempts.length,rejectedCandidates:exclusions.length,elapsedMs:Date.now()-start,independentlyVerified:true,solverDotCount:solvedDots,finalDotCount:out.private.dots.length,postprocessed:out.private.dots.length!==solvedDots};
    const alternatives=result.selection.originalRows?[dancersFor(result.selection.originalRows)]:[];
    out.report.choreographyCheck=require('./choreography.cjs').inspect(out.private,s,onProgress,3500,input.rows.map(row=>row.team),alternatives);
    out.report.exactSolver.elapsedMs=Date.now()-start;
    return out;
   }catch(e){lastReason=e.message;exclusions.push(result.selection);onProgress('该组合未通过独立难度或规则复核，排除后继续精确搜索…');}
  }
 }
 throw Object.assign(Error(`精确搜索未找到同时满足当前设置、每格最多5组和前${scope}步推理的合格题。${lastReason}；原题已保留。采样范围内不可行或超时，不表示所有编排都无解。`),{code:'EXACT_SEARCH_EXHAUSTED',attempts});
}
module.exports={generate,prepare};
