'use strict';
const engine=require('./load.cjs');
const {WaltzInference:I,WaltzDifficulty:D,WaltzGraded:G}=engine;
const {isDeepStrictEqual:same}=require('node:util');
const format='waltz-question/1',source='766ae7f';
function check(ok,message){if(!ok)throw new Error(message);}
function unwrap(result){
  if(result.puzzle)return result.puzzle;
  // 备选题可能改变公开数量，绝不自动采用。
  throw Object.assign(new Error(result.error),{code:result.code,retry:result.retry,alternative:result.alternative});
}
function settings(input={}){
  check(input&&typeof input==='object'&&!Array.isArray(input),'设置须为对象');
  const s={size:5,minSteps:5,maxSteps:10,teamCount:20,clueCount:1,difficulty:'intro',pinCenter:false,disperse:false,retry:false};
  for(const k of Object.keys(input))check(Object.hasOwn(s,k)||k==='centerDir'||k==='minDots','未知设置 '+k);
  Object.assign(s,input);
  check(Number.isInteger(s.size)&&s.size>=5&&s.size<=16,'边长须为 5–16');
  const floor=s.size===7?30:2,slots=(s.size+1)**2;
  if(s.minDots===undefined)s.minDots=floor;
  check(Number.isSafeInteger(s.minDots)&&s.minDots>=floor&&s.minDots<=slots,'红点下限须为 '+floor+'–'+slots+' 的整数');
  check(s.teamCount===20&&Number.isSafeInteger(s.maxSteps)&&s.maxSteps>=5,'需要 20 组，步数上限至少 5');
  check(Number.isSafeInteger(s.minSteps)&&s.minSteps>=5&&s.minSteps<=s.maxSteps,'舞步下限须为至少 5 的整数，且不能超过上限');
  check(Number.isInteger(s.clueCount)&&s.clueCount>=0&&s.clueCount<=s.size**2,
    '公开箭头数须为 0–'+s.size**2+' 的整数，每格可公开一个箭头。');
  check(['intro','easy','medium','hard'].includes(s.difficulty),'请选择入门、简单、中等或困难；不限难度已停用，旧题须按明确难度重新校验。');
  for(const k of ['pinCenter','disperse','retry'])check(typeof s[k]==='boolean',k+' 须为布尔值');
  if(s.centerDir!==undefined){check([0,1,2,3].includes(s.centerDir),'中心方向须为 0–3');s.pinCenter=true;}
  check(!s.pinCenter||s.clueCount>0,'指定中心格至少须公开一格');
  return s;
}

// 手工编题和导入也走同一条校验路径。只接受明确给出的点地轴，拒绝自动补轴。
function compile(config,board){
  const s=settings(config),{size,minSteps,maxSteps,difficulty}=s;
  const {dots,givens,dancers}=board;
  check(Array.isArray(dots)&&Array.isArray(givens)&&givens.length===s.clueCount,'红点或公开格数量不符');
  // Automatic generation passes normalized settings. Preserve the original
  // absence of this field when replaying a question created before dot limits.
  if(config?.minDots===undefined)delete s.minDots;
  else check(dots.length>=s.minDots,'当前有 '+dots.length+' 个红点，低于本题红点下限 '+s.minDots+'。');
  check(Array.isArray(dancers)&&dancers.length===20,'需要 20 组完整舞步');
  for(const [i,t] of dancers.entries()){
    check(Array.isArray(t?.points)&&t.points.every(a=>Array.isArray(a)&&a.length===2&&a.every(Number.isInteger)),'坐标格式错误，组号 '+(i+1));
    check(Array.isArray(t.split)&&t.split.length===Math.floor((t.points.length-1)/3)&&t.split.every(d=>[0,1,2,3].includes(d)),'双分点地数量或方向错误，组号 '+(i+1));
  }
  const p=unwrap(I.verify({size,minSteps,maxSteps,dots,givens,dancers},difficulty,Date.now()+30000));
  const center=new Map(p.givens).get(I.centerIndex(size));
  check(!s.pinCenter||center!==undefined,'缺少指定的中心格');
  check(s.centerDir===undefined||center===s.centerDir,'中心箭头与设置不符');
  // 无论分档证明是否成功，额外执行一次只读公开信息的搜索，发现第二解即失败。
  const limit=I.proofLimit(difficulty),first=p.dancers.map(t=>I.observed(t,difficulty));
  const solved=I.validatePrefix(size,first.map(t=>t.points),dots,Date.now()+30000,first.map(t=>t.split),givens,undefined,limit);
  check(!solved.error,solved.error);
  check(same(structuredClone(solved.arrows),structuredClone(p.arrows)),'规定步数内的唯一解搜索与推理结果不一致');
  if(board.arrows!==undefined)check(same(structuredClone(board.arrows),structuredClone(p.arrows)),'提交的标准箭头与重算结果不一致');
  const grade=p.grade,opening=G.opening(p),cells=givens.map(([i])=>i);
  const spread=G.distribution(size,cells),single=G.planner(p).single(cells);
  const report={
    dotCount:dots.length,dotSlots:(size+1)**2,travel:I.travel(p.dancers),
    distinctRouteCount:p.distinctRouteCount,maxVisitors:I.traffic(size,p.dancers).peak,distribution:spread,
    openingCells:opening.direct.map(x=>x.cell),openingTeams:opening.teams,
    singleLayerTotal:single.rounds.size,level:grade?.level??null,depthCounts:grade?.counts??null,
    lastEvidenceStep:grade?Object.fromEntries(D.lastUsed(grade)):null,
    proofSteps:limit,uniqueWithinProofLimit:true,uniqueFromFirstFive:true,...(limit===4?{uniqueFromFirstFour:true}:{}),fullReplayPassed:true,
    warnings:[...(size**2-cells.length>=2&&opening.direct.length<2?['开局直推不足两格']:[]),
      ...(s.disperse&&spread.excess?['分布目标未完全满足']:[]),
      ...(!grade?[`未取得分档证明，已通过前${limit}步唯一解搜索`]:[])],
    proof:grade??I.explain(p)
  };
  // 按接收端逐字段构造。禁止把原对象展开到面向选手或舞台的文件中。
  const publicCells=givens.map(([i,d])=>[i,d]);
  const routes=p.dancers.map(t=>({id:t.id,points:t.points.map(([x,y])=>[x,y]),moves:[...t.moves],split:[...t.split],exitDir:t.exitDir}));
  const common={format,ruleVersion:I.ruleVersion,size,givens:publicCells};
  const stage={...common,dots:[...dots],dancers:routes};
  const privateData={...stage,source,settings:s,arrows:[...p.arrows]};
  return {private:structuredClone(privateData),stage:structuredClone(stage),
    contestant:structuredClone(common),report:structuredClone(report)};
}
function verify(record){
  check(record?.format===format&&record.ruleVersion===I.ruleVersion,'文件格式或规则版本不符');
  const out=compile(record.settings,record);
  const expected=structuredClone(record);if(expected.settings.minSteps===undefined)expected.settings.minSteps=5;
  check(same(out.private,expected),'后台文件与规范化重算结果不符，请检查版本、请求设置、组号、舞步及离场方向');
  return out;
}
function generate(config,onProgress,options){return require('./exact.cjs').generate(config,onProgress,options);}
// 已审核的新编排可以转成候选记录，供扩充 level-layouts.js。再次出题仍须复核。
function toLayout(record){
  const {private:p,report}=verify(record);
  return {size:p.size,dots:p.dots,arrows:p.arrows.join(''),level:report.level??'free',proofSteps:report.proofSteps,
    requiredCells:p.givens.map(([i])=>i),dispersed:p.settings.disperse,
    routes:p.dancers.map(t=>[t.points[0],t.moves.join(''),t.split.join('')])};
}
module.exports={generate,compile,verify,toLayout,settings,engine};
