// Full-route candidates and joint repairs. Proof helpers never read past step5.
(function(root){
  function candidates(p,deadline,stats={}){
    const I=root.WaltzInference,S=root.WaltzShort,r=createWaltzRules(p.size),pool=[],seen=new Set();
    let prefixes=0,tailNodes=0,entryCap=Infinity,entryUntil=deadline;
    const signature=t=>JSON.stringify([t.points.slice(0,I.proofLimit(p)+1),t.split.slice(0,1)]);
    function children(t,dots,consume,mode){
      const pos=t.points.at(-1),options=[];
      const occupied=new Set([...t.points.slice(1),...t.split.flatMap((axis,j)=>r.splitFeet(t.points[3*j+3],axis))].map(String));
      for(const d of S.shuffle([0,1,2,3])){
        if(Date.now()>=entryUntil)return;
        const land=r.land(p,dots,pos,d);if(land.reason)continue;
        const points=[...t.points,land.dest],moves=[...t.moves,d];if(I.pacingError(points))continue;
        for(const axis of moves.length%3?[null]:S.shuffle([0,1,2,3])){
          const next=axis===null?land:r.pointSplit(p,land.dots,land.dest,axis);if(next.reason)continue;
          const feet=[land.dest,...(axis===null?[]:r.splitFeet(land.dest,axis))];
          const cost=feet.filter(q=>!occupied.has(String(q))).length;
          options.push({team:{...t,points,moves,split:axis===null?t.split:[...t.split,axis]},dots:next.dots,cost});
        }
      }
      if(mode==='compact')options.sort((a,b)=>a.cost-b.cost);
      if(mode==='wide'){
        for(const a of options)a.score=r.routeMetrics(a.team).score;
        options.sort((a,b)=>b.score-a.score);
      }
      for(const {team,dots:next} of options)if(consume(team,next))return true;
      return false;
    }
    function prefix(t,dots){
      if(Date.now()>=entryUntil||prefixes>=entryCap||pool.length>=2400)return;
      if(t.moves.length===I.proofLimit(p)){
        const key=signature(t);if(seen.has(key))return;seen.add(key);prefixes++;
        // Keep compact tails for crowded boards, and independently explore
        // wider tails. A legal exit does not preclude a longer legal dance.
        const sampled=new Set();
        for(const mode of ['compact','wide']){
          let budget=250,found=0;
          function tail(team,state){
            if(--budget<0||Date.now()>=entryUntil||pool.length>=2400)return true;
            tailNodes++;
            if(team.moves.length>=(p.minSteps??5)){
              const exits=r.ports(team.points.at(-1),state);
              if(exits.length){
                const k=JSON.stringify([team.points,team.split]);
                if(!sampled.has(k)){
                  sampled.add(k);pool.push({...team,exitDir:exits[0]});
                  if(++found>=2)return true;
                }
              }
            }
            if(team.moves.length>=p.maxSteps)return false;
            return children(team,state,tail,mode);
          }
          tail(t,dots);
        }
        return;
      }
      children(t,dots,(team,state)=>{prefix(team,state);return false;});
    }
    const entries=[];
    for(let y=0;y<p.size;y++)for(let x=0;x<p.size;x++)for(const port of r.ports([x,y],new Set(p.dots)))entries.push({cell:[x,y],port});
    for(const [index,{cell,port}] of S.shuffle(entries).entries()){
      entryCap=prefixes+24;entryUntil=Math.min(deadline,Date.now()+Math.max(5,(deadline-Date.now())/(entries.length-index)));
      if(Date.now()>=deadline)break;
      const from=r.outside(cell,port),d=(port+2)%4,land=r.land(p,new Set(p.dots),from,d);
      if(!land.reason)prefix({points:[from,cell],moves:[d],split:[]},land.dots);
    }
    stats.prefixes=prefixes;stats.tailNodes=tailNodes;stats.routeCandidates=pool.length;
    return pool;
  }
  function cluePlanner(p){
    const I=root.WaltzInference,S=root.WaltzShort,r=createWaltzRules(p.size),cache=new Map(),n=p.size*p.size;
    function witnesses(team){
      const short=I.observed(team,p),key=JSON.stringify([short.points,short.split]);if(cache.has(key))return cache.get(key);
      const cells=[...new Set([...short.points.slice(1),...short.split.flatMap((axis,j)=>r.splitFeet(short.points[3*j+3],axis))].map(([x,y])=>x+y*p.size))],out=[];
      for(const c of cells)for(let d=0;d<4;d++){
        if(d===p.arrows[c])continue;
        const arrows=p.arrows.slice();arrows[c]=d;
        const failed=()=>{const h=r.submissionTrace({dots:p.dots,arrows},short).failure;return h&&h.type!=='missing';};
        if(!failed())continue;
        const deps=[];
        for(const j of cells)if(j!==c){arrows[j]=-1;if(!failed()){arrows[j]=p.arrows[j];deps.push(j);}}
        // Discard arrows outside this observation entirely before using it.
        const known=new Set([c,...deps]);for(let i=0;i<n;i++)if(!known.has(i))arrows[i]=-1;
        if(failed())out.push({cell:c,dir:d,deps});
      }
      cache.set(key,out);return out;
    }
    const choose=function(candidate,count,pinned=[]){
      const rules=candidate.dancers.flatMap(witnesses);
      const union=new Set(rules.map(w=>4*w.cell+w.dir));
      const mandatory=p.arrows.flatMap((d,i)=>[0,1,2,3].some(x=>x!==d&&!union.has(4*i+x))?[i]:[]);
      const cells=[...new Set([...pinned,...mandatory])];if(cells.length>count)return null;
      const frequency=Array(4*n).fill(0);for(const w of rules)frequency[4*w.cell+w.dir]++;
      const publicScore=c=>[0,1,2,3].filter(d=>d!==p.arrows[c]).reduce((v,d)=>v+1/Math.sqrt(frequency[4*c+d]||.01),0);
      const pad=shown=>{const rest=S.shuffle(Array.from({length:n},(_,i)=>i).filter(i=>!shown.includes(i)));rest.sort((a,b)=>publicScore(b)-publicScore(a));return shown.concat(rest.slice(0,count-shown.length));};
      function closure(shown){
        const known=new Set(shown),masks=Array(n).fill(0);
        for(;;){
          let changed=false;
          for(const w of rules)if(!known.has(w.cell)&&w.deps.every(c=>known.has(c)))masks[w.cell]|=1<<w.dir;
          for(let i=0;i<n;i++)if(!known.has(i)&&masks[i]===(15^(1<<p.arrows[i]))){known.add(i);changed=true;}
          if(!changed)return known;
        }
      }
      let states=[{cells,known:closure(cells)}];
      const key=shown=>shown.slice().sort((a,b)=>a-b).join(',');
      while(states[0].cells.length<count){
        const seen=new Set(),next=[];
        for(const state of states){
          for(const c of S.shuffle(Array.from({length:n},(_,i)=>i).filter(i=>!state.cells.includes(i)&&!state.known.has(i)))){
            const shown=[...state.cells,c],k=key(shown);if(seen.has(k))continue;seen.add(k);
            const known=closure(shown);
            if(known.size===n)return pad(shown);
            next.push({cells:shown,known});
          }
        }
        if(!next.length)return states[0].known.size===n?pad(states[0].cells):null;
        S.shuffle(next);next.sort((a,b)=>b.known.size-a.known.size);
        const remaining=count-next[0].cells.length;
        states=next.slice(0,remaining<=2?n:16);
      }
      return states.find(s=>s.known.size===n)?.cells??null;
    };
    choose.witnesses=witnesses;
    choose.order=(teams,cells)=>{
      const rules=teams.flatMap(witnesses),known=new Map(cells.map(c=>[c,0])),mask=Array(n).fill(0);let round=0;
      for(;;){let changed=false;round++;
        for(const w of rules)if(!known.has(w.cell)&&w.deps.every(c=>known.has(c)))mask[w.cell]|=1<<w.dir;
        for(let i=0;i<n;i++)if(!known.has(i)&&mask[i]===(15^(1<<p.arrows[i]))){known.set(i,round);changed=true;}
        if(!changed)return known;
      }
    };
    return choose;
  }
  function repair(p,pool,count,deadline,pinned=[],stats={},onCandidate=null){
    const I=root.WaltzInference,S=root.WaltzShort,r=createWaltzRules(p.size),choose=cluePlanner(p);
    const foot=t=>new Set([...t.points.slice(1),...t.split.flatMap((axis,j)=>r.splitFeet(t.points[3*j+3],axis))].map(([x,y])=>x+y*p.size));
    const prefix=t=>JSON.stringify([t.points.slice(0,I.proofLimit(p)+1),t.split.slice(0,1)]);
    const rows=pool.map(t=>({t,cells:foot(t),prefix:prefix(t),key:r.routeKey(t)}));
    const initial=choose(p,count,pinned);let current=p,needed=count,shown=initial;
    if(!shown)for(needed=count+1;needed<p.size*p.size&&Date.now()<deadline;needed++){shown=choose(p,needed,pinned);if(shown)break;}
    if(!shown)return null;
    stats.method='joint-proof-repair';stats.routeCandidates=pool.length;stats.replacements=0;
    while(needed>count&&Date.now()<deadline){
      const counts=I.traffic(p.size,current.dancers).cells.map(s=>s.size);let improved=false;
      outer:for(const i of S.shuffle(Array.from({length:20},(_,i)=>i))){
        const occupied=new Set(current.dancers.filter((_,j)=>j!==i).map(r.routeKey));
        const old=current.dancers[i],cells=foot(old),seen=new Set([prefix(old)]);cells.forEach(c=>counts[c]--);
        for(const a of S.shuffle(rows.slice())){
          if(Date.now()>=deadline)break;
          if(occupied.has(a.key)||seen.has(a.prefix)||[...a.cells].some(c=>counts[c]>=I.maxVisitors)||[...cells].some(c=>!counts[c]&&!a.cells.has(c)))continue;
          seen.add(a.prefix);stats.attempts=(stats.attempts??0)+1;
          const candidate={...current,dancers:current.dancers.map((t,j)=>i===j?{...a.t,id:j+1}:t)};
          const cellsNext=choose(candidate,needed-1,pinned);if(!cellsNext)continue;
          current=candidate;shown=cellsNext;needed--;stats.replacements++;onCandidate?.({...current,givens:shown.map(i=>[i,p.arrows[i]])},needed);improved=true;break outer;
        }
        cells.forEach(c=>counts[c]++);
      }
      if(!improved)break;
    }
    stats.remainingClues=needed;if(needed!==count)return null;
    const candidate={...current,givens:shown.map(i=>[i,p.arrows[i]])};
    const q=I.verify(candidate,p.difficulty,deadline).puzzle;
    return q&&q.arrows.every((d,i)=>d===p.arrows[i])?q:null;
  }
  // Replace complete suffixes, releasing their former capacity reservations.
  // The first five observations, board, clues and exact grade stay unchanged.
  function vary(p,deadline,stats={}){
    const I=root.WaltzInference,S=root.WaltzShort;
    const ids=S.shuffle(p.dancers.map(t=>t.id));let best=p;
    stats.method='suffix-reservation-release';stats.attempts=0;stats.changedTeams=[];
    for(const id of ids){
      if(Date.now()>=deadline||stats.changedTeams.length>=4)break;
      const old=best.dancers[id-1],first=I.observed(old,p);
      for(let attempt=0;attempt<3&&Date.now()<deadline;attempt++){
        stats.attempts++;
        const target=(p.minSteps??5)+Math.floor(Math.random()*(p.maxSteps-(p.minSteps??5)+1));
        const draft={...best,minSteps:target,dancers:best.dancers.map(t=>t.id===id?first:t)};
        const extended=S.extend(draft,Math.min(deadline,Date.now()+120),true,new Set([id]));
        const team=extended.dancers[id-1];
        if(team.moves.length<(p.minSteps??5)||JSON.stringify([team.points,team.split])===JSON.stringify([old.points,old.split]))continue;
        const q=I.verify({...extended,minSteps:p.minSteps??5},p.difficulty,Math.min(deadline,Date.now()+600)).puzzle;
        if(q&&q.arrows.every((d,i)=>d===p.arrows[i])){best=q;stats.changedTeams.push(id);break;}
      }
    }
    return {...best,density:p.density};
  }
  root.WaltzLong={candidates,cluePlanner,repair,vary};
})(globalThis);
