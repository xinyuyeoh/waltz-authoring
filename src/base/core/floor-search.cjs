'use strict';
// Floor changes are proposals only. A new board never inherits a certificate.
function neighbors(i,width){
  return [i%width?i-1:-1,(i+1)%width?i+1:-1,i-width,i+width];
}
function links(dots,width){
  const set=new Set(dots);
  return i=>neighbors(i,width).reduce((n,j)=>n+Number(set.has(j)),0);
}
function motionStats(p){
  const r=require('./index.cjs').engine.createWaltzRules(p.size);
  const stats=p.dancers.map(t=>r.routeMetrics(t)),n=stats.length;
  const total=k=>stats.reduce((a,m)=>a+m[k],0);
  const minimum=Math.min(...stats.map(m=>m.score));
  return {avgSpan:+(total('span')/n).toFixed(3),avgCells:total('cells')/n,
    minimum,score:total('score')+3*minimum};
}
function better(a,b){
  return a.score>b.score||a.score===b.score&&
    (a.avgSpan>b.avgSpan||a.avgSpan===b.avgSpan&&a.avgCells>b.avgCells);
}
// Pad only as far as required. Prefer low-contact additions which leave
// the sample dances feasible. CP can replace affected teams if necessary.
function reachFloor(board,minDots,deadline){
  if(board.dots.length>=minDots)return board;
  const {WaltzDots:D,WaltzShort:S}=require('./index.cjs').engine;
  const width=board.size+1,dots=board.dots.slice();
  const free=S.shuffle(Array.from({length:width*width},(_,i)=>i).filter(i=>!dots.includes(i)));
  while(dots.length<minDots&&free.length){
    const degree=links(dots,width);
    free.sort((a,b)=>degree(a)-degree(b));
    let j=0;
    for(let k=0;k<free.length&&Date.now()<deadline;k++){
      if(D.safe(board,[...dots,free[k]])){j=k;break;}
    }
    dots.push(free.splice(j,1)[0]);
  }
  return {...board,dots};
}
// Opening strength, observed uniqueness, official grade, answers, ports and
// all 20 current dances must survive every accepted removal. Removing dots
// only opens physical paths, so the same-prefix motion optimizer can still
// use the original cast. Try connected points first to free more crossings.
function openFloor(bundle,deadline,onProgress=()=>{}){
  const api=require('./index.cjs'),{WaltzShort:S}=api.engine;
  const initial=bundle.private,s=initial.settings,width=s.size+1;
  const minimum=s.minDots,opening=bundle.report.openingCells.length;
  let best=bundle,tested=0,verified=0;
  if(initial.dots.length<=minimum)return {bundle,tested,verified};
  onProgress('正在尝试减少阻挡，保留开局推理和原难度，红点不少于 '+minimum+' 个…');
  const remaining=S.shuffle(initial.dots.slice());
  // Batches give dense boards a chance to open up even on slower devices.
  // Failed batches are split and retried. No unverified trial is returned.
  function attempt(drop){
    if(!drop.length||Date.now()>=deadline)return;
    const p=best.private,dots=p.dots.filter(i=>!drop.includes(i));
    if(dots.length<minimum||dots.length===p.dots.length)return;
    tested++;
    try{
      const out=api.compile(s,{...p,dots});
      if(out.report.openingCells.length>=opening){
        best=out;verified++;return;
      }
    }catch{/* A removed laser may have been needed to rule out another arrow. */}
    if(drop.length>1){
      const mid=Math.floor(drop.length/2);
      attempt(drop.slice(0,mid));attempt(drop.slice(mid));
    }
  }
  while(remaining.length&&best.private.dots.length>minimum&&Date.now()<deadline){
    const degree=links(best.private.dots,width);
    remaining.sort((a,b)=>degree(b)-degree(a));
    attempt(remaining.splice(0,Math.min(3,best.private.dots.length-minimum)));
  }
  return {bundle:best,tested,verified};
}

// The final alternatives search may find a better performance too. Promote
// the highest scoring fully verified cast and express all other choices
// relative to it. Retain the original cast as an undoable alternative.
function preferBest(bundle,check){
  const api=require('./index.cjs'),base=bundle.private,cast=base.dancers;
  const r=api.engine.createWaltzRules(base.size);
  const candidates=[cast,...check.options.map(o=>{
    const next=cast.slice();
    for(const t of o.changes)next[t.id-1]=t;
    return next;
  })];
  let top=cast,stats=motionStats(base);
  for(const dancers of candidates.slice(1)){
    const next=motionStats({...base,dancers});
    if(better(next,stats)){top=dancers;stats=next;}
  }
  if(top===cast)return {bundle,check};
  const out=api.compile(base.settings,{...base,dancers:top});
  const selected=out.private.dancers;
  const movement=t=>JSON.stringify([t.points,t.split,t.exitDir]);
  const scores=selected.map(t=>r.routeMetrics(t).score),keys=selected.map(movement);
  const options=candidates.filter(ts=>ts!==top).map(ts=>{
    const changes=ts.filter((t,i)=>movement(t)!==keys[i]);
    const gain=changes.reduce((n,t)=>n+r.routeMetrics(t).score-scores[t.id-1],0);
    return {changes,gain};
  }).sort((a,b)=>b.gain-a.gain||a.changes.length-b.changes.length);
  const alternativeRoutes=options[0].changes;
  return {bundle:out,check:{...check,options,alternativeRoutes,changedTeams:alternativeRoutes.map(t=>t.id)}};
}
module.exports={motionStats,better,reachFloor,openFloor,preferBest};
