'use strict';
// Review alternative choreography on the same dots, arrows and givens. The
// accepted puzzle is left in place; every reported alternative is compiled.
function inspect(record,config,onProgress=()=>{},budgetMs=2000){
  const api=require('./index.cjs'),D=api.engine.WaltzDots;
  const input={...record,minSteps:config.minSteps,maxSteps:config.maxSteps,difficulty:config.difficulty};
  const start=Date.now(),deadline=start+budgetMs,stats={performed:true,budgetMs};
  onProgress?.(`正在主动搜索其他可用舞步，并复核推理难度、前${api.engine.WaltzInference.proofLimit(config.difficulty)}步唯一解和完整展演…`);
  const alternative=D.replan(input,deadline,stats,D.quality(input));
  stats.searchMs=Date.now()-start;
  stats.changedTeams=[];stats.alternativeRoutes=[];
  if(alternative){
    try{
      const {private:p}=api.compile(config,alternative);
      const changed=p.dancers.filter((t,i)=>JSON.stringify([t.points,t.split])!==JSON.stringify([record.dancers[i].points,record.dancers[i].split]));
      stats.found=changed.length>0;
      if(stats.found){stats.changedTeams=changed.map(t=>t.id);stats.alternativeRoutes=changed;stats.validation='完整校验通过';}
    }catch(e){stats.found=false;stats.validationError=e.message;}
  }
  stats.elapsedMs=Date.now()-start;
  stats.status=stats.found?'verified-alternative':Date.now()>=deadline?'time-limit':'candidate-search-ended';
  stats.summary=stats.found?`找到可替代编排，涉及 ${stats.changedTeams.length} 组舞队；原编排保留。`:'本次搜索未找到通过完整校验的替代编排，不代表不存在其他舞步。';
  return stats;
}
module.exports={inspect};
