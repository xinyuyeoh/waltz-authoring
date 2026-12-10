// Keep the answer and published arrows fixed when editing an existing floor.
// Only the five landing observations enter the proof, even on a longer dance.
(function(root){
  const I=root.WaltzInference,{shuffle}=root.WaltzShort;
  const seq=n=>Array.from({length:n},(_,i)=>i);
  const dirs=[0,1,2,3];
  // During a trial the arrows and on-board paths are fixed. Query the
  // original lattice through the cumulative translation instead of copying
  // every dot for every beat. Accepted boards still undergo full replay.
  function preferPorts(p,team,prior){
    const next={...team,exitDir:prior?.exitDir??team.exitDir};
    if(!team.points?.[1]||!prior?.points?.[1]||String(team.points[1])!==String(prior.points[1]))return next;
    const r=createWaltzRules(p.size),cell=team.points[1];
    const port=r.deltas.findIndex(([x,y])=>prior.points[0][0]===cell[0]+x&&prior.points[0][1]===cell[1]+y);
    if(r.ports(cell,new Set(p.dots)).includes(port)){
      next.points=[prior.points[0],...team.points.slice(1)];
      next.moves=[(port+2)%4,...(team.moves??[]).slice(1)];
    }
    return next;
  }
  function safe(p,dots){
    const r=createWaltzRules(p.size),L=p.size+1,initial=new Set(dots),dancers=[];
    const arrow=([x,y])=>p.arrows[x+y*p.size];
    for(const t of p.dancers){
      let dx=0,dy=0;
      const shifted={has:i=>initial.has((i%L+L-dx)%L+L*((Math.floor(i/L)+L-dy)%L))};
      const move=d=>{
        dx=(dx+r.deltas[d][0]+L)%L;
        dy=(dy+r.deltas[d][1]+L)%L;
      };
      const entries=r.ports(t.points[1],initial);
      const priorEntry=r.deltas.findIndex(([x,y])=>t.points[0][0]===t.points[1][0]+x&&t.points[0][1]===t.points[1][1]+y);
      const entry=entries.includes(priorEntry)?priorEntry:entries[0];
      if(entry===undefined)return null;
      for(let i=1;i<t.points.length;i++){
        const q=t.points[i],d=arrow(q);
        if(i>1&&r.blocked(shifted,t.points[i-1],t.moves[i-1]))return null;
        if(r.sweepsLanding(shifted,q,d))return null;
        move(d);
        if(i%3===0){
          const axis=t.split[i/3-1];
          if(r.splitBlock(shifted,q,axis)||r.splitSweep(shifted,q,axis,p.arrows))return null;
          for(const foot of r.splitFeet(q,axis))move(arrow(foot));
        }
      }
      const exits=r.ports(t.points.at(-1),shifted);
      const exitDir=exits.includes(t.exitDir)?t.exitDir:exits[0];
      if(exitDir===undefined)return null;
      const points=[r.outside(t.points[1],entry),...t.points.slice(1)];
      dancers.push({...t,points,moves:[(entry+2)%4,...t.moves.slice(1)],exitDir});
    }
    return {...p,dots,dancers};
  }
  function certify(p,deadline){
    if(!p||Date.now()>=deadline)return null;
    const result=I.verify(p,p.difficulty,deadline).puzzle;
    return result&&result.arrows.every((d,i)=>d===p.arrows[i])?result:null;
  }
  // Preserve multiple opening cells and the requested proof complexity.
  function quality(p){
    const plan=root.WaltzGraded.planner(p),s=plan.single(p.givens.map(([i])=>i));
    const c=p.grade?.counts;
    return {direct:s.early.direct.length,single:s.rounds.size,
      triple:c?c[3]:null,nested:c?c[2]+c[3]:null};
  }
  function preserves(a,b){
    return b.direct>=a.direct&&b.single>=a.single&&
      (a.triple===null||b.triple!==null&&b.triple<=a.triple&&b.nested<=a.nested);
  }
  const vacancies=p=>seq((p.size+1)**2).filter(i=>!p.dots.includes(i));
  function assess(candidate,floor,deadline){
    if(!candidate)return {reason:'blocked'};
    if(Date.now()>=deadline)return {reason:'unknown'};
    const result=I.verify(candidate,candidate.difficulty,deadline);
    const q=result.puzzle;
    if(!q){
      if(result.code==='level'||result.code==='depth'&&!result.inconclusive)return {reason:'difficulty'};
      return {reason:'unknown'};
    }
    if(!q.arrows.every((d,i)=>d===candidate.arrows[i])||floor.triple!==null&&!q.grade)
      return {reason:'unknown'};
    if(!preserves(floor,quality(q)))return {reason:'difficulty'};
    return {puzzle:q};
  }

  // Explore different orders, including removing one old point to make room
  // for several new ones. Intermediate sets need only be physically legal:
  // two additions together can pass a grade that either alone would miss.
  function dense(p,deadline){
    const floor=quality(p),free=vacancies(p),seen=new Set(),sets=[];
    let best=p,rounds=0;
    const searchUntil=Date.now()+Math.max(0,deadline-Date.now())*.60;
    function grow(base,slots){
      rounds++;
      let current=base;
      for(const i of slots){
        if(Date.now()>=searchUntil)break;
        const next=safe(p,[...current,i]);
        if(!next)continue;
        current=next.dots;
        if(current.length<=p.dots.length)continue;
        const key=current.slice().sort((a,b)=>a-b).join(',');
        if(!seen.has(key)){seen.add(key);sets.push(current);}
      }
    }
    // An obstruction persists under addition on a fixed dance, so only
    // retest rejected positions after a removal.
    const viable=[];
    for(const i of shuffle(free.slice())){
      if(Date.now()>=searchUntil)break;
      if(safe(p,[...p.dots,i]))viable.push(i);
    }
    const drops=shuffle(p.dots.slice());
    for(let pass=0;pass<Math.max(16,drops.length)&&Date.now()<searchUntil;pass++){
      if(viable.length)grow(p.dots,shuffle(viable.slice()));
      if(pass<drops.length)grow(p.dots.filter(i=>i!==drops[pass]),shuffle(free.slice()));
    }
    for(const dots of sets.sort((a,b)=>b.length-a.length)){
      if(Date.now()>=deadline)break;
      const q=assess(safe(p,dots),floor,deadline).puzzle;
      if(q){best=q;break;}
    }
    return {...best,density:{start:p.dots.length,rounds}};
  }

  // Run on the actual final choreography, after any extensions and changes
  // to team order. Restart after each accepted addition. Only a full pass
  // with no unresolved positions warrants saying no single point fits.
  function finish(p){
    const start=p.density?.start??p.dots.length;
    const obstructed=new Set();
    let rounds=p.density?.rounds??0,current=p;
    for(;;){
      rounds++;
      const floor=quality(current),counts={blocked:0,difficulty:0,unknown:0};
      let added=false;
      const free=vacancies(current);
      for(const [index,i] of free.entries()){
        if(index%4===0)I.progress?.(`当前 ${current.dots.length} 个红点，正在逐个检查剩余空位（${index+1} / ${free.length}）。`);
        // Once physically blocked, adding more points cannot reopen a path.
        // Recheck grade failures because their deductions can change.
        if(obstructed.has(i)){counts.blocked++;continue;}
        const candidate=safe(current,[...current.dots,i]);
        if(!candidate)obstructed.add(i);
        const result=assess(candidate,floor,Date.now()+3500);
        if(result.puzzle){current=result.puzzle;added=true;break;}
        counts[result.reason]++;
      }
      if(!added)return {...current,density:{start,rounds,...counts,complete:counts.unknown===0}};
    }
  }

  // A single changed arrow that survives every prefix proves non-uniqueness.
  // Use those counterexamples to choose replacement routes. Passing this fast
  // screen is never sufficient: certify() independently proves the whole board.
  function constraints(p){
    const r=createWaltzRules(p.size),known=new Map(p.givens),wanted=[];
    const slot=([x,y])=>x+p.size*y;
    for(const i of seq(p.size**2))if(!known.has(i))
      for(const d of dirs)if(d!==p.arrows[i])wanted.push(4*i+d);
    function row(team){
      const short=I.observed(team,p),cells=t=>new Set([...t.points.slice(1),
        ...t.split.flatMap((a,j)=>r.splitFeet(t.points[3*j+3],a))].map(slot));
      const rejects=[],arrows=p.arrows.slice();
      for(const i of cells(short))if(!known.has(i)){
        for(const d of dirs)if(d!==p.arrows[i]){
          arrows[i]=d;
          if(r.submissionTrace({dots:p.dots,arrows},short).failure)rejects.push(4*i+d);
        }
        arrows[i]=p.arrows[i];
      }
      const path=team.points.slice(1);
      return {team,cells:[...cells(team)],rejects,key:[path.join('/'),path.reverse().join('/')].sort()[0]};
    }
    return {wanted,row};
  }
  function routes(p,deadline,consume){
    const r=createWaltzRules(p.size),initial=new Set(p.dots);
    let nodes=0;
    function walk(t,dots){
      if(++nodes>((p.minSteps??5)>5?300:Infinity)||Date.now()>=deadline)return false;
      const pos=t.points.at(-1),n=t.moves.length;
      let foundExit=false;
      if(n>=(p.minSteps??5)&&r.ports(pos,dots).length){consume(t);foundExit=true;}
      if(n>=Math.min(p.maxSteps,Math.max(p.minSteps??5,5+2*p.size)))return foundExit;
      for(const d of shuffle(dirs.slice())){
        const land=r.land(p,dots,pos,d);
        if(land.reason)continue;
        const q=land.dest,points=[...t.points,q],moves=[...t.moves,d];
        if(I.pacingError(points))continue;
        for(const axis of moves.length%3?[null]:shuffle(dirs.slice())){
          const result=axis===null?land:r.pointSplit(p,land.dots,q,axis);
          if(result.reason)continue;
          const found=walk({points,moves,split:axis===null?t.split:[...t.split,axis]},result.dots);
          if(n>=(p.minSteps??5)&&found)return true;
        }
      }
      return foundExit;
    }
    for(const i of shuffle(seq(p.size**2))){
      const cell=[i%p.size,Math.floor(i/p.size)];
      for(const port of r.ports(cell,initial)){
        const from=r.outside(cell,port),d=(port+2)%4,land=r.land(p,initial,from,d);
        nodes=0;
        if(!land.reason)walk({points:[from,cell],moves:[d],split:[]},land.dots);
      }
    }
  }
  // Try blocked teams first, then progressively unlock safe teams. Every
  // attempt fills original slots so kept teams never change identity/order.
  function replaceBlocked(p,kept,floor,deadline,stats={},candidates=null){
    Object.assign(stats,{routeCandidates:0,attempts:0,unlockedSafeTeams:0,stages:[],found:false});
    if(kept.length===I.maxTeams)return replan({...p,dancers:kept},deadline,stats,floor);
    const {row,wanted}=constraints(p),r=createWaltzRules(p.size),initial=new Set(p.dots);
    const keptById=new Map(kept.map(t=>[t.id,t])),locked=new Map(),pool=[],seen=new Set();
    const required=[...seq(p.size**2),...wanted.map(k=>~k)],evidence=a=>[...a.cells,...a.rejects.map(k=>~k)];
    const add=t=>{const k=JSON.stringify([t.points,t.split]);if(!seen.has(k)){seen.add(k);pool.push(row(t));}};
    p.dancers.forEach((t,i)=>{if(keptById.has(t.id)){const legal=keptById.get(t.id),a=row(legal);locked.set(i,a);add(legal);}});
    const start=Date.now(),poolUntil=Math.min(deadline,start+Math.max(25,(deadline-start)*.15));
    if(candidates)for(const t of candidates)add(t);else routes(p,poolUntil,add);stats.routeCandidates=pool.length;
    const by=new Map(required.map(i=>[i,[]]));
    for(const a of pool)for(const k of evidence(a))by.get(k).push(a);
    // This only proves absence from the sampled pool, not mathematical absence.
    if(required.some(k=>!by.get(k).length))return null;
    const tally=new Map();for(const a of locked.values())for(const k of evidence(a))tally.set(k,(tally.get(k)||0)+1);
    const safeSlots=[...locked.keys()].sort((a,b)=>{
      const cost=i=>evidence(locked.get(i)).filter(k=>tally.get(k)===1).length;
      return cost(a)-cost(b)||a-b;
    });
    const plans=[{released:[],weight:.18}];
    for(const slot of safeSlots)plans.push({released:[slot],weight:.34/Math.max(1,safeSlots.length)});
    const widths=[];for(let k=2;k<safeSlots.length;k*=2)widths.push(k);
    if(safeSlots.length>1)widths.push(safeSlots.length);
    for(const k of widths)plans.push({released:safeSlots.slice(0,k),weight:.48/widths.length});
    const remaining=Math.max(0,deadline-Date.now()),phaseStart=Date.now(),totalWeight=plans.reduce((sum,plan)=>sum+plan.weight,0);let share=0;
    const fitSlot=(a,slot)=>({...preferPorts(p,a.team,p.dancers[slot]),id:slot+1});
    for(const plan of plans){
      share+=plan.weight;
      const until=Math.min(deadline,phaseStart+remaining*Math.min(1,share/totalWeight));
      if(Date.now()>=deadline)break;
      const release=new Set(plan.released),cast=Array(I.maxTeams).fill(null),hits=new Map(),used=new Map();
      const free=seq(I.maxTeams).filter(i=>!locked.has(i)||release.has(i));
      const note={releasedTeams:plan.released.map(i=>p.dancers[i].id),openSlots:free.map(i=>i+1),nodes:0};stats.stages.push(note);stats.unlockedSafeTeams=Math.max(stats.unlockedSafeTeams,release.size);
      function mark(a,d){for(const k of evidence(a))hits.set(k,(hits.get(k)||0)+d);used.set(a.key,(used.get(a.key)||0)+d);}
      for(const [i,a]of locked)if(!release.has(i)){cast[i]=a;mark(a,1);}
      function fits(a){return !used.get(a.key)&&a.cells.every(i=>(hits.get(i)||0)<I.maxVisitors);}
      function search(depth){
        if(Date.now()>=until)return null;note.nodes++;
        const missing=required.filter(k=>!hits.get(k));
        if(depth===free.length){
          if(missing.length)return null;
          stats.attempts++;
          const candidate={...p,dancers:cast.map((a,i)=>fitSlot(a,i))};
          return floor?assess(candidate,floor,until).puzzle:certify(candidate,until);
        }
        let choices=null;
        for(const k of missing){
          const options=by.get(k).filter(fits);if(!options.length)return null;
          if(choices===null||options.length<choices.length)choices=options;
        }
        choices??=pool.filter(fits);
        const slot=free[depth],prior=p.dancers[slot];
        const gain=a=>evidence(a).filter(k=>!hits.get(k)).length;
        const ranked=shuffle(choices.slice()).sort((a,b)=>gain(b)-gain(a)||Number(String(b.team.points[1])===String(prior.points[1]))-Number(String(a.team.points[1])===String(prior.points[1]))||a.team.moves.length-b.team.moves.length);
        for(const a of ranked){
          if(Date.now()>=until)break;
          cast[slot]=a;mark(a,1);const result=search(depth+1);if(result)return result;mark(a,-1);cast[slot]=null;
        }
        return null;
      }
      const result=search(0);if(result){stats.found=true;result.choreographyRepair=stats;return result;}
    }
    return null;
  }
  function expand(p,deadline){
    while(Date.now()<deadline){
      const floor=quality(p),options=[];
      for(const i of shuffle(vacancies(p))){
        if(Date.now()>=deadline)break;
        const dots=[...p.dots,i],kept=[];
        for(const t of p.dancers){
          const legal=safe({...p,dancers:[t]},dots);
          if(legal)kept.push(legal.dancers[0]);
        }
        options.push({dots,kept});
      }
      let next;
      for(const {dots,kept} of options.sort((a,b)=>b.kept.length-a.kept.length)){
        if(Date.now()>=deadline)break;
        next=replaceBlocked({...p,dots},kept,floor,Math.min(deadline,Date.now()+400));
        if(next)break;
      }
      if(!next)break;
      p={...next,density:{...p.density,start:p.density?.start??p.dots.length,rounds:(p.density?.rounds??0)+1}};
    }
    return p;
  }
  function replan(p,deadline,stats={},floor=null){
    Object.assign(stats,{routeCandidates:0,replacementAttempts:0,verifiedCandidates:0,found:false});
    const {row,wanted}=constraints(p),base=p.dancers.map(row),pool=[];
    const sameRoute=(a,b)=>JSON.stringify([a.team.points,a.team.split])===JSON.stringify([b.team.points,b.team.split]);
    const seen=new Set();
    routes(p,Math.min(deadline,Date.now()+450),t=>{
      const key=JSON.stringify([t.points,t.split]);
      if(!seen.has(key)){seen.add(key);pool.push(row(t));}
    });
    stats.routeCandidates=pool.length;
    const union=new Set([...pool,...base].flatMap(x=>x.rejects));
    if(wanted.some(k=>!union.has(k)))return null;
    for(let pass=0;pass<12&&Date.now()<deadline;pass++){
      const cast=base.slice(),counts=seq(p.size**2).fill(0),hits=seq(4*p.size**2).fill(0);
      function mark(a,d){for(const i of a.cells)counts[i]+=d;for(const k of a.rejects)hits[k]+=d;}
      cast.forEach(a=>mark(a,1));
      for(let turn=0;turn<24&&Date.now()<deadline;turn++){
        let choice,best=-Infinity;
        const missing=wanted.filter(k=>!hits[k]);
        const target=shuffle(missing)[0],options=target===undefined?pool:pool.filter(a=>a.rejects.includes(target));
        for(const [i,old] of cast.entries()){
          mark(old,-1);
          const lost=old.rejects.filter(k=>!hits[k]).length;
          for(const a of options){
            if(sameRoute(a,old)||a.cells.some(c=>counts[c]>=I.maxVisitors)||
              old.cells.some(c=>!counts[c]&&!a.cells.includes(c))||cast.some((b,j)=>j!==i&&a.key===b.key))continue;
            const gain=a.rejects.filter(k=>!hits[k]).length-lost;
            const score=(old.team.moves.length<(p.minSteps??5)?10000:0)+gain*100+Math.random()*8-a.team.moves.length;
            if(score>best){best=score;choice={i,a};}
          }
          mark(old,1);
        }
        if(!choice)break;
        const {i,a}=choice;mark(cast[i],-1);cast[i]=a;mark(a,1);stats.replacementAttempts++;
        if(cast.every(a=>a.team.moves.length>=(p.minSteps??5))&&wanted.every(k=>hits[k])){
          stats.verifiedCandidates++;
          const candidate={...p,dancers:cast.map((a,i)=>preferPorts(p,a.team,p.dancers[i]))},until=Math.min(deadline,Date.now()+900);
          const q=floor?assess(candidate,floor,until).puzzle:certify(candidate,until);
          if(q){stats.found=true;return q;}
        }
      }
    }
    return null;
  }
  function reduce({puzzle:p,count,remove=[],difficulty=p.difficulty,maxSteps=p.maxSteps}){
    const unique=new Set(remove),available=p.dots.filter(i=>!unique.has(i));
    if(!Number.isInteger(count)||count<2||count>=p.dots.length||count>available.length||
       unique.size!==p.dots.length-available.length)return {error:'请从当前盘面减少红点，至少保留两个。'};
    const deadline=Date.now()+11000,seen=new Set(),fallback=[];
    // Exhaust single deletions, sample larger subsets, and honor every marked deletion.
    for(let j=0;j<100&&Date.now()<deadline-2500;j++){
      const dots=available.length===count?available.slice():available.length===count+1?
        available.filter((_,i)=>i!==available.length-1-j):shuffle(available.slice()).slice(0,count);
      if(dots.length!==count)break;
      const key=dots.slice().sort().join();if(seen.has(key)){if(available.length===count)break;continue;}seen.add(key);
      const q={...p,dots,difficulty,maxSteps};
      const {row,wanted}=constraints(q),covered=new Set(q.dancers.flatMap(t=>row(t).rejects));
      const missing=wanted.filter(k=>!covered.has(k)).length;
      fallback.push({q,missing});
      if(!missing){
        const result=certify(q,Math.min(deadline,Date.now()+(available.length===count?5500:2100)));
        if(result)return {puzzle:result};
      }
    }
    for(const {q} of fallback.sort((a,b)=>a.missing-b.missing)){
      if(Date.now()>=deadline)break;
      const result=replan(q,Math.min(deadline,Date.now()+1800));
      if(result)return {puzzle:result,replanned:true};
    }
    return {error:'减点后未找到符合当前难度、前 5 步唯一解和完整展演规则的编排。原题已保留。可以少删几个点、换个位置，或只填数量让程序选择。'};
  }
  root.WaltzDots={dense,finish,reduce,safe,expand,replaceBlocked,replan,quality,preferPorts};
})(globalThis);
