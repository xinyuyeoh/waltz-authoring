'use strict';
const api=require('./index.cjs');
const {WaltzDots:D}=api.engine;
function adjust(record,{count,add=[],remove=[]},progress=()=>{},history=[]){
  const settings=api.settings(record.settings),base={...record,minSteps:settings.minSteps,maxSteps:settings.maxSteps,difficulty:settings.difficulty};
  const slots=(base.size+1)**2,has=new Set(base.dots);
  function accept(board){
    const candidate={...board,dancers:board.dancers.map((t,i)=>D.preferPorts(board,t,base.dancers[i]))};
    const out=api.compile(record.settings,candidate),next=out.private;
    const changes=require('./route-changes.cjs').compare(base.dancers,next.dancers);
    out.report.routeChanges=changes;
    out.report.adjustment={before:base.dots.length,after:next.dots.length,
      added:next.dots.filter(i=>!base.dots.includes(i)),removed:base.dots.filter(i=>!next.dots.includes(i)),
      reroutedTeams:changes.map(t=>t.id),routeChanges:changes};
    if(board.choreographyRepair)out.report.choreographyRepair=structuredClone(board.choreographyRepair);
    return out;
  }
  if(!Number.isInteger(count)||count<settings.minDots||count>slots)throw Error('本题红点下限为 '+settings.minDots+'，目标红点数须为 '+settings.minDots+'–'+slots+' 的整数');
  for(const a of [add,remove])if(!Array.isArray(a)||new Set(a).size!==a.length||a.some(i=>!Number.isInteger(i)||i<0||i>=slots))throw Error('点选交点格式错误');
  if(add.some(i=>has.has(i))||remove.some(i=>!has.has(i)))throw Error('点选约束与原有效题不一致，请重新点选');
  const kept=base.dots.filter(i=>!remove.includes(i));
  if(count<add.length||count>slots-remove.length)throw Error('目标数量与指定点位冲突');
  const matches=dots=>dots.length===count&&add.every(i=>dots.includes(i))&&remove.every(i=>!dots.includes(i));
  // Recently certified boards also provide exact reversible candidates.
  for(const old of [record,...history])if(old.size===base.size&&JSON.stringify(old.arrows)===JSON.stringify(base.arrows)&&JSON.stringify(old.givens)===JSON.stringify(base.givens)&&matches(old.dots)){
    try{return accept(old);}catch{}
  }
  const deadline=Date.now()+18000,seen=new Set(),fallback=[];
  const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
  const required=new Set(add),vacant=Array.from({length:slots},(_,i)=>i).filter(i=>!has.has(i)&&!required.has(i)&&!remove.includes(i));
  for(let trial=0;trial<100&&Date.now()<deadline-6500;trial++){
    let dots;
    if(count<=kept.length+add.length)dots=[...add,...shuffle(kept.slice()).slice(0,count-add.length)];
    else{
      dots=[...kept,...add];
      for(const i of shuffle(vacant.slice())){
        if(dots.length===count)break;
        if(D.safe(base,[...dots,i]))dots.push(i);
      }
      if(dots.length!==count){dots=[...kept,...add,...shuffle(vacant.slice()).slice(0,count-kept.length-add.length)];}
    }
    if(!matches(dots))continue;
    const key=dots.slice().sort((a,b)=>a-b).join(',');if(seen.has(key))continue;seen.add(key);
    progress('调整红点 '+base.dots.length+' → '+count+'，正在复核候选 '+seen.size);
    const q={...base,dots},safe=D.safe(base,dots);
    if(safe){try{return accept(safe);}catch(e){fallback.push({q,reason:e.message});}}
    else fallback.push({q,reason:'原舞步与新增红点或激光发生冲突'});
  }
  // A legal cast can still lack prefix evidence. Replan it just like a cast
  // whose movement became blocked; legality is not a reason to freeze it.
  const ordered=fallback.sort((a,b)=>Number(!D.safe(base,a.q.dots))-Number(!D.safe(base,b.q.dots)));
  for(const {q} of ordered){
    if(Date.now()>=deadline)break;
    progress('保留指定点位，正在重新编排舞队路线…');
    const cast=q.dancers.flatMap(t=>D.safe({...q,dancers:[t]},q.dots)?.dancers??[]);
    const until=Math.min(deadline,Date.now()+6000);
    const next=cast.length===20?D.replan({...q,dancers:cast},until):D.replaceBlocked(q,cast,null,until);
    if(next){try{return accept(next);}catch{}}
  }
  throw Error('本次搜索未找到满足目标数量及点选约束的编排。'+(fallback[0]?.reason??'候选不足')+'；原有效题已保留。可调整数量或点位后重试。');
}
module.exports={adjust};
