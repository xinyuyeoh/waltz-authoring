'use strict';
// Alternatives always belong to one exact board and cast. Store the changed
// teams together so that a joint substitution cannot be applied only in part.
const movement=t=>JSON.stringify([t.points,t.split,t.exitDir]);
const same=(a,b)=>a===b||movement(a)===movement(b);
const byId=(cast,changes)=>{
  const next=cast.slice(),seen=new Set();
  for(const t of changes){
    if(!Number.isInteger(t.id)||t.id<1||t.id>cast.length||seen.has(t.id))throw Error('备选舞队编号无效');
    seen.add(t.id);next[t.id-1]=t;
  }
  return next;
};
function footprint(r,t){
  return new Set([...t.points.slice(1),...t.split.flatMap((a,i)=>r.splitFeet(t.points[3*i+3],a))].map(([x,y])=>x+y*r.N));
}

// Enumerate legal continuations from the last observed landing. Yield across
// teams fairly, including shorter exits even when a longer continuation exists.
function* tails(p,t,r,I,deadline){
  const first=I.observed(t,p),trace=r.submissionTrace(p,first),last=trace.steps.at(-1);
  if(!last||trace.error||trace.failure)return;
  const stack=[{t:first,dots:new Set((last.split??last.land).dots)}];
  while(stack.length&&Date.now()<deadline){
    const {t:a,dots}=stack.pop(),at=a.points.at(-1),n=a.moves.length;
    const exits=n>=p.minSteps?r.ports(at,dots):[];
    yield exits.length?{...a,exitDir:exits.includes(t.exitDir)?t.exitDir:exits[0]}:null;
    if(n>=p.maxSteps)continue;
    const next=[];
    for(let d=0;d<4;d++){
      const land=r.land(p,dots,at,d);if(land.reason)continue;
      const points=[...a.points,land.dest];if(I.pacingError(points))continue;
      for(const axis of (n+1)%3?[null]:[0,1,2,3]){
        const step=axis===null?land:r.pointSplit(p,land.dots,land.dest,axis);
        if(step.reason)continue;
        const team={id:t.id,points,moves:[...a.moves,d],split:axis===null?a.split:[...a.split,axis]};
        next.push({t:team,dots:step.dots,score:r.routeMetrics(team).score,order:Math.random()});
      }
    }
    stack.push(...next.sort((a,b)=>a.score-b.score||a.order-b.order));
  }
}

function inspect(record,config,onProgress=()=>{},budgetMs=3500,pool=[],joint=[],restore=null){
  const api=require('./index.cjs'),{WaltzInference:I,WaltzDots:D,WaltzGraded:G,WaltzLong:L}=api.engine;
  const p={...record,...config},r=api.engine.createWaltzRules(p.size),cast=p.dancers;
  const start=Date.now(),deadline=start+budgetMs,options=[],seen=new Set(),baseKeys=cast.map(r.routeKey);
  const prefix=t=>JSON.stringify([t.points.slice(0,I.proofLimit(p)+1),t.split.slice(0,1)]);
  const prefixes=cast.map(prefix),foot=cast.map(t=>footprint(r,t)),counts=I.traffic(p.size,cast).cells.map(c=>c.size);
  const quality=cast.map(t=>r.routeMetrics(t).score),opening=G.opening(p).direct.length;
  const signature=teams=>JSON.stringify(teams.map(r.routeKey).sort());
  seen.add(signature(cast));
  const stats={performed:true,budgetMs,options,routeCandidates:0,verifiedCandidates:0};
  onProgress('正在逐队查找备选路线，比较落脚格数和跨度，并核对整题…');

  function consider(teams,returnToOriginal=false){
    const sig=signature(teams);
    if(seen.has(sig)||r.routeConflicts(teams).length)return;
    const changed=teams.flatMap((t,i)=>same(t,cast[i])?[]:[i]);
    if(!changed.some(i=>r.routeKey(teams[i])!==baseKeys[i]))return;
    let verified;
    try{
      if(changed.every(i=>prefix(teams[i])===prefixes[i])){
        // Arrows, dots, clues and every observation are identical to the
        // certified base. Recheck the full cast and replay every changed tail.
        const full=I.prepare(p.size,teams.map(t=>t.points),teams.map(t=>t.split),p.maxSteps,p.minSteps);
        if(full.error)return;
        verified=cast.slice();
        for(const i of changed){
          const {id,points,moves,split}=full.dancers[i],exitDir=teams[i].exitDir;
          if(![0,1,2,3].includes(exitDir))return;
          const t={id,points,moves,split,exitDir},trace=r.submissionTrace(p,t);
          if(trace.error||trace.failure)return;
          verified[i]=t;
        }
      }else{
        const out=api.compile(config,{...record,dancers:teams});
        if(!returnToOriginal&&out.report.openingCells.length<opening)return;
        verified=out.private.dancers;
      }
    }catch{return;}
    const changes=verified.filter((t,i)=>!same(t,cast[i]));
    const gain=changes.reduce((sum,t)=>sum+r.routeMetrics(t).score-quality[t.id-1],0);
    seen.add(sig);options.push({changes,gain});stats.verifiedCandidates++;
  }
  if(restore)consider(restore,true);
  for(const teams of joint)consider(teams);

  // Single-team capacity and coverage checks include both split feet.
  const slots=foot.map((old,i)=>({
    must:[...old].filter(c=>counts[c]===1),
    blocked:new Set(counts.flatMap((n,c)=>n>=I.maxVisitors&&!foot[i].has(c)?[c]:[]))
  }));
  const fits=(i,cells)=>slots[i].must.every(c=>cells.has(c))&&![...cells].some(c=>slots[i].blocked.has(c));
  const replace=(i,t)=>byId(cast,[{...t,id:i+1}]);
  const blocked=cast.map(()=>[]),tried=cast.map(()=>new Set());
  function single(i,t,cells,keepBlocked=false){
    const key=r.routeKey(t);
    if(key===baseKeys[i]||baseKeys.includes(key))return;
    const variant=JSON.stringify([t.points,t.split]);
    if(tried[i].has(variant))return;
    tried[i].add(variant);stats.routeCandidates++;
    if(fits(i,cells))consider(replace(i,t));
    else if(keepBlocked)blocked[i].push({t,cells,key,score:r.routeMetrics(t).score});
  }
  const it=cast.map(t=>tails(p,t,r,I,start+budgetMs*.40));
  while(it.length&&Date.now()<start+budgetMs*.40){
    for(let j=it.length-1;j>=0;j--){
      const {value:t,done}=it[j].next();
      if(done)it.splice(j,1);
      else if(t)single(t.id-1,t,footprint(r,t),true);
    }
  }

  // A pair may free each other's crowded cells or preserve coverage jointly.
  // Try wide paths first and test the combined cast, never independent halves.
  for(const list of blocked)list.sort((a,b)=>b.score-a.score);
  const pairs=[];
  for(let i=0;i<cast.length;i++)for(let j=i+1;j<cast.length;j++){
    if(blocked[i].length&&blocked[j].length)pairs.push([i,j]);
  }
  const pairEnd=Math.min(deadline,Date.now()+budgetMs*.16);
  for(let k=0;pairs.length&&Date.now()<pairEnd;k++){
    for(let n=pairs.length-1;n>=0&&Date.now()<pairEnd;n--){
      const [i,j]=pairs[n],a=blocked[i],b=blocked[j];
      if(k>=a.length*b.length){pairs.splice(n,1);continue;}
      const x=a[Math.floor(k/b.length)],y=b[k%b.length];
      if(x.key===y.key)continue;
      if(counts.some((c,h)=>{const v=c-foot[i].has(h)-foot[j].has(h)+x.cells.has(h)+y.cells.has(h);return v<1||v>I.maxVisitors;}))continue;
      consider(byId(cast,[{...x.t,id:i+1},{...y.t,id:j+1}]));
    }
  }

  // Also look beyond the original inference prefixes. Pool rows may predate
  // densification, so no route inherits validity from the solver input.
  const samples=[...pool,...L.candidates(p,Math.min(deadline,Date.now()+budgetMs*.09))];
  const ranked=samples.map(t=>({t,cells:footprint(r,t),score:r.routeMetrics(t).score}))
    .sort((a,b)=>b.score-a.score);
  const order=quality.map((_,i)=>i).sort((a,b)=>quality[a]-quality[b]);
  const queues=order.map(i=>({i,rows:ranked.filter(a=>fits(i,a.cells)),at:0}));
  while(queues.length&&Date.now()<start+budgetMs*.82){
    for(let j=queues.length-1;j>=0&&Date.now()<start+budgetMs*.82;j--){
      const q=queues[j],a=q.rows[q.at++];
      if(!a)queues.splice(j,1);else single(q.i,a.t,a.cells);
    }
  }
  if(Date.now()<deadline){
    const alternative=D.replan(p,deadline,{},D.quality(p));
    if(alternative)consider(alternative.dancers);
  }
  options.sort((a,b)=>b.gain-a.gain||a.changes.length-b.changes.length);
  stats.found=options.length>0;
  stats.alternativeRoutes=options[0]?.changes??[];
  stats.changedTeams=stats.alternativeRoutes.map(t=>t.id);
  if(stats.found)stats.validation='完整校验通过';
  stats.elapsedMs=stats.searchMs=Date.now()-start;
  stats.status=stats.found?'verified-alternative':Date.now()>=deadline?'time-limit':'candidate-search-ended';
  stats.summary='本次找到 '+options.length+' 套可用替换方案。搜索受时间和候选范围限制，可重新搜索。';
  return stats;
}

function review(record,option,onProgress=()=>{},previousOptions=[]){
  const api=require('./index.cjs'),r=api.engine.createWaltzRules(record.size);
  const cast=record.dancers,chosen=option?byId(cast,option.changes):cast;
  onProgress('正在复核整题的路线、难度、唯一解、激光和进出场…');
  let out;
  try{
    out=api.compile(record.settings,{...record,dancers:chosen});
  }catch(error){
    if(!option)throw error;
    const ids=option.changes.map(t=>t.id).join('、');
    throw Error('第 '+ids+' 组的组合未通过整题复核，原编排已保留。'+error.message);
  }
  const prior=[];
  // Preserve previously offered alternatives on another search. After choosing,
  // keep independent substitutions when they are still compatible.
  for(const other of previousOptions){
    // Older reports may supply search seeds only. Never copy their proof,
    // approval or changes straight into the new report. inspect rechecks them
    // against the freshly compiled board and reconstructs canonical moves.
    if(!Array.isArray(other?.changes)||!other.changes.length||other.changes.length>cast.length)continue;
    try{
      const next=byId(out.private.dancers,other.changes);
      if(other.changes.some(t=>!Array.isArray(t.points)||!Array.isArray(t.split)||
        t.split.length!==Math.floor((t.points.length-1)/3)))continue;
      if(!r.selectionIssues(next).length)prior.push(next);
    }catch{/* Ignore damaged legacy entries without losing the current question. */}
  }
  out.report.routeChanges=require('./route-changes.cjs').compare(cast,out.private.dancers);
  out.report.choreographyCheck=inspect(out.private,record.settings,onProgress,5000,[],prior,option?cast:null);
  return out;
}
module.exports={inspect,review};
