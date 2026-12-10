// An edit file carries one independently verifiable base and optional untrusted
// changes. Only restore editable fields; never reuse an imported approval.
export function parseTransfer(file){
  if(file?.format!=='waltz-edit/1'){
    if(!file?.settings||!file?.arrows||!file?.dancers)throw Error('请选择「保存编辑配置」或「导出判题配置」生成的 JSON。选手和舞台文件不含完整答案。');
    return {base:file};
  }
  const base=file.private,edit=file.edit;
  if(!base?.settings||!base.arrows)throw Error('文件缺少完整的原题配置。');
  if(!edit)return {base};
  const n=base.size,slots=(n+1)**2;
  const check=ok=>{if(!ok)throw Error('编辑配置中的草稿数据不完整或越界。');};
  const int=(v,max,min=0)=>Number.isInteger(v)&&v>=min&&v<=max;
  const dir=v=>int(v,3);
  check(int(n,16,5)&&Array.isArray(edit.dots)&&edit.dots.every(i=>int(i,slots-1))&&new Set(edit.dots).size===edit.dots.length);
  check(typeof edit.target==='string'&&/^\d{0,8}$/.test(edit.target)&&Array.isArray(edit.dancers)&&edit.dancers.length===20);
  const dancers=edit.dancers.map((t,i)=>{
    check(t?.id===i+1&&Array.isArray(t.points)&&t.points.length<=Math.min(2*n*n+1,base.settings.maxSteps+1));
    check(t.points.every((q,j)=>Array.isArray(q)&&q.length===2&&q.every(v=>j===0?int(v,n,-1):int(v,n-1))));
    check(Array.isArray(t.moves)&&t.moves.length===Math.max(0,t.points.length-1)&&t.moves.every(dir));
    check(Array.isArray(t.split)&&t.split.length===Math.floor(t.moves.length/3)&&t.split.every(dir));
    check(t.exitDir===undefined||dir(t.exitDir));
    return {id:i+1,points:t.points,moves:t.moves,split:t.split,...(dir(t.exitDir)?{exitDir:t.exitDir}:{})};
  });
  return {base,edit:{dots:edit.dots,dancers,target:edit.target,explicit:!!edit.explicit,team:int(edit.team,19)?edit.team:0}};
}
