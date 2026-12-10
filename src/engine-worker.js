import api from './base/core/index.cjs';
import changes from './base/core/route-changes.cjs';
import adjustment from './base/core/adjust.cjs';
import choreography from './base/core/choreography.cjs';

const progress=text=>postMessage({type:'progress',text});
self.onmessage=async({data:{action,data}})=>{
  try{
    let result;
    if(action==='generate'){
      progress('正在加载浏览器求解器，首次使用需要下载计算模块…');
      const {solve}=await import('./solver.js');
      result=await api.generate(data.settings,progress,{solve,perSolveSeconds:12});
    }else if(action==='import'){
      progress('正在根据完整路线重新推理并核对配置…');
      result=api.verify(data.record);
    }else if(action==='options'||action==='choose'){
      result=await choreography.review(data.record,data.option,progress,data.previousOptions);
    }else if(action==='verify'){
      const prior=data.preferredCast??data.record.dancers;
      const record={...data.record,dancers:data.record.dancers.map((t,i)=>api.engine.WaltzDots.preferPorts(data.record,t,prior[i]))};
      result=data.recheckOptions?.length?choreography.review(record,null,progress,data.recheckOptions):api.compile(record.settings,record);
      result.report.routeChanges=changes.compare(prior,result.private.dancers);
    }else if(action==='adjust'){
      result=adjustment.adjust(data.record,data.edit,progress,data.history);
      result.report.choreographyCheck=choreography.inspect(result.private,result.private.settings,progress);
    }else throw Error('未知操作');
    postMessage({type:'done',result});
  }catch(e){postMessage({type:'error',error:e.message||String(e),code:e.code});}
};
