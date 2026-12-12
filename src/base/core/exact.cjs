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
 // Extra public arrows preserve a single-layer proof. Use them as a warm
 // start only, leaving opening deductions hidden where possible.
 if(config.clueCount===config.size**2){
  p.givens=Array.from(p.arrows,(dir,i)=>[i,dir]);
 }else if(config.difficulty==='intro'&&p.givens?.length<config.clueCount){
  const G=api.engine.WaltzGraded,cells=p.givens.map(([i])=>i),center=I.centerIndex(config.size);
  if(config.pinCenter&&!cells.includes(center))cells.push(center);
  const direct=new Set(G.opening(p).direct.map(x=>x.cell));
  while(cells.length<config.clueCount){
   const choices=S.shuffle(Array.from({length:config.size**2},(_,i)=>i).filter(i=>!cells.includes(i)));
   const cost=i=>{
    const d=G.distribution(config.size,[...cells,i],config.clueCount);
    return Number(direct.has(i))*1000+(config.disperse?100*d.excess+d.crowd:0);
   };
   const next=config.disperse
    ? choices.map(i=>({i,score:cost(i)})).sort((a,b)=>a.score-b.score)[0].i
    : choices.find(i=>!direct.has(i))??choices[0];
   cells.push(next);
  }
  p.givens=cells.map(i=>[i,p.arrows[i]]);
 }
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
 // Check the seed before sampling tails, which can consume the entire
 // preparation budget on a slower browser.
 let validSeed=false;
 if(teams.length===20&&p.givens?.length===config.clueCount&&(!config.pinCenter||p.givens.some(([i])=>i===I.centerIndex(config.size)))){
  const valid=I.verify(p,config.difficulty,Math.min(deadline,Date.now()+1500)).puzzle;
  validSeed=!!valid&&same(Array.from(valid.arrows),Array.from(p.arrows));
 }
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
 if(validSeed){
  const indices=p.dancers.map(t=>lookup.get(JSON.stringify([t.points,t.split])));
  if(indices.every(i=>i!==undefined)&&new Set(indices).size===20){
   hints={selectedRows:indices,publicCells:p.givens.map(([i])=>i)};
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
 if(s.clueCount===s.size**2&&s.difficulty!=='intro'){
  throw Error('全部箭头已公开，待推理格数为 0。此设置仅适用于入门难度。');
 }
 const solve=options.solve||((input)=>Runtime.solve(input,{signal:options.signal,onProgress}));
 if(!options.solve&&!Runtime.status().ready)throw Object.assign(Error(Runtime.status().message),{code:'SOLVER_NOT_READY'});
 const budget=options.budgetMs??(s.retry?150000:115000),deadline=Date.now()+budget,start=Date.now(),scope=I.proofLimit(s.difficulty);
 let layouts=L.filter(l=>l.size===s.size&&l.level===s.difficulty);
 if(!layouts.length)layouts=L.filter(l=>l.size===s.size);
 const compatible=l=>l.routes.every(t=>t[1].length>=s.minSteps&&t[1].length<=s.maxSteps);
 const F=require('./floor-search.cjs'),M=require('./motion.cjs'),C=require('./choreography.cjs');
 // Keep several different starting floors in contention. A good proof template
 // is useful, but dot density is never a reward.
 const shortfall=l=>Math.max(0,s.minDots-l.dots.length);
 const prioritized=S.shuffle(layouts.slice()).sort((a,b)=>
   Number(b.proofSteps===scope)-Number(a.proofSteps===scope)||
   Number(compatible(b))-Number(compatible(a))||Number(b.exact===true)-Number(a.exact===true)||
   shortfall(a)-shortfall(b)||
   (s.difficulty==='intro'?Number(a.requiredCells.length>s.clueCount)-Number(b.requiredCells.length>s.clueCount):0)||
   Math.abs(a.requiredCells.length-s.clueCount)-Math.abs(b.requiredCells.length-s.clueCount));
 const attempts=[];let lastReason='候选不足',boardAttempts=0,winner=null,until=deadline,feasible=0;
 const seeds=[];
 for(const layout of prioritized){
  // Also try opening up dense templates BEFORE asking for long routes.
  // Keep the original as a fallback if the sparser board loses proof evidence.
  if(layout.dots.length>s.minDots+8&&s.minSteps>=10&&!compatible(layout))seeds.push({layout,thin:true});
  seeds.push({layout,thin:false});
 }
 for(const {layout,thin} of seeds){
  if(Date.now()>=until-1500||boardAttempts>=16||feasible>=2)break;
  if(options.signal?.aborted)throw Object.assign(Error('已取消'),{code:'SOLVER_CANCELLED'});
  let p;
  for(const transform of S.shuffle([0,1,2,3,4,5,6,7])){
   const q=S.transform(layout,transform%4,transform>=4);
   if(s.centerDir===undefined||q.arrows[I.centerIndex(s.size)]===s.centerDir){p=q;break;}
  }
  if(!p)continue;
  if(thin)p.dots=S.shuffle(p.dots.slice()).slice(0,Math.ceil((s.minDots+p.dots.length)/2));
  p=F.reachFloor(p,s.minDots,Math.min(until,Date.now()+220));
  p.givens=p.requiredCells.map(i=>[i,p.arrows[i]]);
  boardAttempts++;
  onProgress((winner?'已有合格题，继续比较其他盘面。':'')+'正在检查第 '+boardAttempts+' 个盘面，'+p.dots.length+' 个红点，前 '+scope+' 步推理。');
  let input;
  try{input=prepare(s,p,Math.min(until-700,Date.now()+6000));}
  catch(e){
   // An optional comparison must not lose an already verified result.
   if(!winner)throw e;
   onProgress('额外盘面未能完成比较，保留已复核的编排。');
   break;
  }
  if(input.rows.length<20){attempts.push({candidateRoutes:input.rows.length,status:'INSUFFICIENT_POOL'});continue;}
  const exclusions=[];input.routeExclusions=input.hints?[input.hints.selectedRows]:[];
  for(let retry=0;retry<5&&Date.now()<until-400;retry++){
   input.exclusions=exclusions;input.maxTimeSeconds=Math.max(.1,Math.min(options.perSolveSeconds??30,winner?4:30,(until-Date.now()-300)/1000));
   const canKeepProof=s.difficulty==='intro'&&input.hints&&!input.fixedFamilyCounts;
   if(canKeepProof)input.maxTimeSeconds=Math.min(4,input.maxTimeSeconds);
   onProgress('精确联合求解，比较 '+input.rows.length+' 条完整路线的跨度和不同落脚格数，选择 20 队和 '+s.clueCount+' 个公开格。');
   let result;
   try{result=await solve(input);}catch(e){
    if(!winner||e.code==='SOLVER_CANCELLED'||options.signal?.aborted)throw e;
    break;
   }
   attempts.push({...result.solver});
   if(!result.selection&&canKeepProof){
    const chosen=new Set(input.hints.selectedRows);
    input.fixedPublicCells=input.hints.publicCells;
    input.fixedFamilyCounts=Object.fromEntries(input.families.map((f,j)=>[j,f.rows.filter(i=>chosen.has(i)).length]));
    onProgress('保留已复核的前四步和公开格，继续比较各队后续舞步。');
    continue;
   }
   if(!result.selection&&input.routeExclusions.length&&result.solver.status==='INFEASIBLE'){input.routeExclusions=[];onProgress('已检查可替代完整路线，当前池未找到新组合，继续复核可行编排…');continue;}
   if(!result.selection){lastReason=result.solver.status==='INFEASIBLE'?'当前采样候选组合不可行':'本轮求解时限内未取得可用结果';break;}
   const {selectedRows,publicCells}=result.selection;
   try{
    if(selectedRows.length!==20||publicCells.length!==s.clueCount||new Set(selectedRows).size!==20)throw Error('求解器返回的数量不符');
    const dancersFor=indices=>indices.map((j,i)=>({...input.rows[j].team,id:i+1}));
    const candidate={...p,dancers:dancersFor(selectedRows),givens:publicCells.map(i=>[i,p.arrows[i]])};
    onProgress(`已取得精确编排，正在独立复核前${scope}步唯一解、${s.difficulty}难度和完整激光变化…`);
    const initial=api.compile(s,candidate),before=F.motionStats(initial.private);
    const floor=F.openFloor(initial,Math.min(deadline,Date.now()+2000),onProgress);
    const optimized=M.optimize(floor.bundle,Math.min(deadline,Date.now()+1800),onProgress);
    const after=F.motionStats(optimized.bundle.private);
    if(F.better(before,after))throw Error('舞步优化得分回退');
    feasible++;
    const alternatives=[...optimized.alternatives];
    if(result.selection.originalRows)alternatives.push(dancersFor(result.selection.originalRows));
    const next={bundle:optimized.bundle,after,alternatives,pool:input.rows.map(row=>row.team),
      solver:{...result.solver,used:true,rejectedCandidates:exclusions.length,independentlyVerified:true,solverDotCount:p.dots.length},
      search:{minDots:s.minDots,startDots:p.dots.length,finalDots:optimized.bundle.private.dots.length,
        templateDots:layout.dots.length,before,after,tested:floor.tested,verified:floor.verified}};
    if(!winner||F.better(after,winner.after)||
       (!F.better(winner.after,after)&&next.search.finalDots<winner.search.finalDots))winner=next;
    // A second board is optional. Bound its cost even when the first proof
    // was found immediately. Never throw away a good question on timeout.
    until=Math.min(until,Date.now()+8500);
    break;
   }catch(e){lastReason=e.message;exclusions.push(result.selection);onProgress('该组合未通过独立难度或规则复核，排除后继续精确搜索…');}
  }
 }
 if(winner){
  const check=C.inspect(winner.bundle.private,s,onProgress,3500,winner.pool,winner.alternatives);
  const best=F.preferBest(winner.bundle,check),out=best.bundle;
  out.report.choreographyCheck=best.check;
  out.report.motionSearch={...winner.search,after:F.motionStats(out.private),boardsTried:boardAttempts,boardsCompared:feasible};
  out.report.exactSolver={...winner.solver,attempts:attempts.length,elapsedMs:Date.now()-start,
    finalDotCount:out.private.dots.length,postprocessed:out.private.dots.length!==winner.solver.solverDotCount};
  return out;
 }
 throw Object.assign(Error(`精确搜索未找到同时满足当前设置、至少${s.minDots}个红点、每格最多5组和前${scope}步推理的合格题。${lastReason}；原题已保留。采样范围内不可行或超时，不表示所有编排都无解。`),{code:'EXACT_SEARCH_EXHAUSTED',attempts});
}
module.exports={generate,prepare};
