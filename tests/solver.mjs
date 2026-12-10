// node tests/solver.mjs [--native] [--generate]
// Optional parity check uses the desktop Python solver in the sibling checkout.
import assert from 'node:assert/strict';
import {terminateLoadedRuntimeThreads} from 'cp-sat-wasm';
import {solve, PROTOCOL} from '../src/solver.js';

const native=process.argv.includes('--native') ? (await import('../../出题端/solver/runtime.cjs')).default : null;
const ids=n=>Array.from({length:n},(_,i)=>i);
function fixture(){
  // Synthetic constraints test the selector alone. The --generate test below
  // exercises actual dance trajectories and the independent rule verifier.
  const publicCells=ids(23), selectedRows=ids(20);
  return {
    protocol:PROTOCOL, seed:7, maxTimeSeconds:4,
    board:{size:5, arrows:ids(25).map(()=>0)},
    settings:{size:5,difficulty:'intro',minSteps:5,maxSteps:7,clueCount:23},
    rows:selectedRows.map(i=>({key:String(i), cells:[i,(i+5)%25], team:{moves:ids(5),points:ids(6),split:[0]}})),
    families:selectedRows.map(i=>({rows:[i],witnesses:i<2?[1,2,3].map(dir=>({cell:23+i,dir,deps:[i?23:0]})):[]})),
    hints:{selectedRows,publicCells}
  };
}
async function compare(name, change, feasible){
  const data=fixture();
  change(data);
  const results=[await solve(data)];
  if(native)results.push(await native.solve(data));
  for(const r of results){
    assert.equal(r.protocol,PROTOCOL);
    assert.equal(r.solver.proofSteps,data.settings.difficulty==='intro'?4:5);
    assert.ok(feasible?['OPTIMAL','FEASIBLE'].includes(r.solver.status):r.solver.status==='INFEASIBLE',name+' '+r.solver.status);
    assert.equal(!!r.selection,feasible,name);
    if(feasible){
      assert.equal(r.selection.selectedRows.length,20);
      assert.deepEqual(r.selection.publicCells,ids(23));
    }
  }
  console.log('ok',name);
}
const cycle=d=>{d.families[0].witnesses[0].deps=[24];};
try{
  await compare('intro dependency chain',()=>{},true);
  await compare('intro rejects cyclic evidence',cycle,false);
  await compare('non-intro delegates grading to verifier',d=>{cycle(d);d.settings.difficulty='medium';},true);
  await compare('missing exclusion',d=>d.families[0].witnesses.pop(),false);
  await compare('route exclusion',d=>{d.routeExclusions=[ids(20)];},false);
  await compare('full assignment exclusion',d=>{d.exclusions=[d.hints];},false);
  await compare('same path reversed',d=>{d.rows[1].key=d.rows[0].key;},false);
  await compare('uncovered cell',d=>{d.rows[19].cells=[19];},false);
  await compare('six teams in a cell',d=>{for(const row of d.rows.slice(1,6))row.cells.push(0);},false);
  await compare('repeat visits count once',d=>{d.rows[0].cells.push(0,0,0,0,0);},true);
  await compare('center and spread',d=>{Object.assign(d.settings,{disperse:true,pinCenter:true,centerDir:0});},true);
  await compare('fixed clues and prefix multiplicities',d=>{
    d.fixedPublicCells=ids(23);d.fixedFamilyCounts=Object.fromEntries(ids(20).map(i=>[i,1]));
  },true);
  await compare('reject incompatible multiplicities',d=>{d.fixedFamilyCounts={0:2};},false);
  await compare('alternate suffix within prefix',d=>{
    d.rows.push({...d.rows[0],key:'alternate'});d.families[0].rows.push(20);d.routeExclusions=[ids(20)];
  },true);
  await compare('alternate prefix requires free selection',d=>{
    d.rows.push({...d.rows[1],key:'alternate'});d.families.push({...d.families[1],rows:[20]});d.routeExclusions=[ids(20)];
  },true);
  await assert.rejects(solve({...fixture(),protocol:'wrong'}),/协议/);
  await assert.rejects(solve({...fixture(),settings:{size:7,clueCount:21}}),/越界/);
  const wrongCenter=fixture();wrongCenter.settings.centerDir=1;
  await assert.rejects(solve(wrongCenter),/中心/);
  if(process.argv.includes('--generate')){
    const api=(await import('../../出题端/core/index.cjs')).default;
    const output=await api.generate({size:7,minSteps:10,maxSteps:15,teamCount:20,clueCount:20,difficulty:'intro'},console.log,{solve,perSolveSeconds:10});
    assert.equal(output.report.exactSolver.used,true);
    const checked=api.verify(output.private);
    assert.equal(checked.report.proofSteps,4);
    assert.equal(checked.report.uniqueFromFirstFour,true);
    assert.equal(checked.report.fullReplayPassed,true);
    assert.ok(checked.report.maxVisitors<=5);
    console.log('ok real question',output.report.exactSolver);
  }
} finally { await terminateLoadedRuntimeThreads(); }
