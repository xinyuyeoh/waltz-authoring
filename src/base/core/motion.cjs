'use strict';

// Improve the performance after the question has passed the ordinary verifier.
// Every team retains its numbered, observed prefix. Only legal tails compete.
const compare=(a,b)=>b.score-a.score||b.span-a.span||b.cells-a.cells;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function rank(rows){
  let score=0,minimum=Infinity,span=0,cells=0;
  for(const t of rows){
    score+=t.score;minimum=Math.min(minimum,t.score);
    span+=t.span;cells+=t.cells;
  }
  return {score:score+3*minimum,span,cells};
}

// Grow all teams one beat at a time. Keep multiple endpoints at each depth
// so one attractive corner cannot crowd every other continuation out.
function collect(p,r,I,bits,deadline){
  const bit=([x,y])=>bits[y*p.size+x];
  function row(t,mask){
    const m=r.routeMetrics(t);
    return {t,mask,key:r.routeKey(t),score:m.score,span:Math.round(10*m.span),cells:m.cells};
  }
  function footprint(t){
    let mask=0n;
    for(const q of t.points.slice(1))mask|=bit(q);
    t.split.forEach((axis,i)=>{
      for(const q of r.splitFeet(t.points[3*i+3],axis))mask|=bit(q);
    });
    return mask;
  }
  const initial=p.dancers.map(t=>row(t,footprint(t)));
  const prefixes=p.dancers.map(t=>I.observed(t,p));
  const masks=prefixes.map(footprint);
  const full=bits.reduce((m,b)=>masks.filter(x=>x&b).length===I.maxVisitors?m|b:m,0n);
  const pools=initial.map(a=>new Map([[a.key+'/'+a.mask,a]]));
  const fronts=prefixes.map((t,i)=>{
    const last=r.submissionTrace(p,t).steps.at(-1);
    return [{t,mask:masks[i],dots:new Set((last.split??last.land).dots)}];
  });
  for(let n=I.proofLimit(p);n<=p.maxSteps&&fronts.some(q=>q.length);n++){
    for(let i=0;i<fronts.length;i++){
      const next=[],forbidden=full&~masks[i],prior=initial[i].t.exitDir;
      for(const {t,mask,dots} of fronts[i]){
        if(Date.now()>=deadline)return {initial,pools};
        const at=t.points.at(-1);
        const exits=n>=p.minSteps?r.ports(at,dots):[];
        if(exits.length){
          const candidate=row({...t,exitDir:exits.includes(prior)?prior:exits[0]},mask);
          // Equal landings may have different foot coverage. Those are
          // distinct scheduling choices, but may never coexist in one cast.
          const key=candidate.key+'/'+mask;
          if(!pools[i].has(key))pools[i].set(key,candidate);
        }
        if(n===p.maxSteps)continue;
        for(let d=0;d<4;d++){
          const land=r.land(p,dots,at,d);
          if(land.reason||(bit(land.dest)&forbidden))continue;
          const points=[...t.points,land.dest];
          if(I.pacingError(points))continue;
          for(const axis of (n+1)%3?[null]:[0,1,2,3]){
            const step=axis===null?land:r.pointSplit(p,land.dots,land.dest,axis);
            if(step.reason)continue;
            let visited=mask|bit(land.dest);
            if(axis!==null)for(const q of r.splitFeet(land.dest,axis))visited|=bit(q);
            if(visited&forbidden)continue;
            const team={id:t.id,points,moves:[...t.moves,d],split:axis===null?t.split:[...t.split,axis]};
            next.push({t:team,mask:visited,dots:step.dots,...r.routeMetrics(team)});
          }
        }
      }
      next.sort(compare);
      const endpoints=new Set(),wide=[],rest=[];
      for(const a of next){
        const q=bit(a.t.points.at(-1));
        (endpoints.has(q)?rest:wide).push(a);
        endpoints.add(q);
      }
      fronts[i]=wide.concat(rest).slice(0,80);
    }
  }
  return {initial,pools};
}

// The masks count each team only once per cell, including both split feet.
// They also identify precisely which cells a joint replacement must repair.
function exchange(current,pools,bits,limit,deadline){
  const owners=new Map(current.map((a,i)=>[a.key,i]));
  const load=Array(limit+1).fill(0n);
  for(const b of bits)load[current.filter(a=>a.mask&b).length]|=b;
  const choices=pools.map((pool,i)=>pool.filter(a=>a!==current[i]).map(a=>{
    const add=a.mask&~current[i].mask,drop=current[i].mask&~a.mask;
    const owner=owners.get(a.key);
    return {a,add,drop,needDrop:add&load[limit],needAdd:drop&load[1],
      conflict:owner!==undefined&&owner!==i?owner:-1};
  }));
  let best=current,value=rank(current);
  function consider(i,a,j,b){
    const rows=current.slice();
    rows[i]=a;
    if(b)rows[j]=b;
    const score=rank(rows);
    if(compare(score,value)<0){best=rows;value=score;}
  }
  for(let i=0;i<current.length;i++){
    for(const a of choices[i]){
      if(a.conflict>=0||a.needAdd||a.needDrop)continue;
      consider(i,a.a);
      break; // For a fixed remainder the individual ranking is monotone.
    }
  }
  // Take cheap single improvements first, then look for coordinated moves
  // that may be impossible individually (including swaps of saturated cells).
  if(best!==current)return best;
  for(let i=0;i<current.length;i++)for(let j=i+1;j<current.length;j++){
    for(const a of choices[i]){
      if(Date.now()>=deadline)return best;
      if((a.conflict>=0&&a.conflict!==j)||(a.needDrop&~current[j].mask)||(a.needAdd&current[j].mask))continue;
      for(const b of choices[j]){
        if((b.conflict>=0&&b.conflict!==i)||a.a.key===b.a.key)continue;
        if((a.needDrop&~b.drop)||(b.needDrop&~a.drop)||(a.needAdd&~b.add)||(b.needAdd&~a.add))continue;
        if((a.add&b.add&load[limit-1])||(a.drop&b.drop&load[2]))continue;
        consider(i,a.a,j,b.a);
        break;
      }
    }
  }
  return best;
}

function optimize(bundle,deadline,onProgress=()=>{}){
  const api=require('./index.cjs'),I=api.engine.WaltzInference;
  const original=bundle.private,s=api.settings(original.settings),p={...original,...s};
  const alternatives=[original.dancers],start=Date.now(),budget=deadline-start;
  if(budget<=0||s.maxSteps<=I.proofLimit(s))return {bundle,alternatives};
  onProgress('正在保留推理舞步，寻找落脚更分散、移动跨度更大的路线…');
  const r=api.engine.createWaltzRules(s.size);
  const bits=Array.from({length:s.size*s.size},(_,i)=>1n<<BigInt(i));
  const {initial,pools}=collect(p,r,I,bits,start+budget*.57);
  const sorted=pools.map(pool=>[...pool.values()].sort(compare));
  const until=deadline-Math.min(120,budget*.14);
  let current=initial;
  while(Date.now()<until){
    const next=exchange(current,sorted,bits,I.maxVisitors,until);
    if(next===current)break;
    if(current!==initial)alternatives.push(current.map(a=>a.t));
    current=next;
  }
  if(current!==initial){
    try{
      const candidate=api.compile(original.settings,{...original,dancers:current.map(a=>a.t)});
      const q=candidate.private;
      if(same(q.dots,original.dots)&&same(q.givens,original.givens)&&same(q.arrows,original.arrows)&&
        q.dancers.every((t,i)=>same(I.observed(t,s),I.observed(original.dancers[i],s))&&
          same(t,current[i].t))&&compare(rank(current),rank(initial))<0){
        return {bundle:candidate,alternatives};
      }
    }catch{/* A failed or inconclusive independent check leaves the certified original intact. */}
  }
  return {bundle,alternatives};
}

module.exports={optimize};
