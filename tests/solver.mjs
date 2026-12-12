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
    rows:selectedRows.map(i=>({key:String(i), cells:[i,(i+5)%25], team:{moves:ids(5),points:[[-1,0],...ids(5).map(j=>[(j+i%5)%5,Math.floor(i/5)])],split:[0]}})),
    families:selectedRows.map(i=>({rows:[i],witnesses:i<2?[1,2,3].map(dir=>({cell:23+i,dir,deps:[i?23:0]})):[]})),
    hints:{selectedRows,publicCells}
  };
}
async function compare(name, change, feasible, inspect=()=>{}){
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
      assert.deepEqual(r.selection.publicCells,ids(data.settings.clueCount));
      inspect(r,data);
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
  await compare('same ordered landings despite different port and split',d=>{
    d.rows[1].team.points=[[0,-1],...d.rows[0].team.points.slice(1)];
    d.rows[1].team.split=[2];
  },false);
  await compare('reverse order is allowed',d=>{
    d.rows[1].team.points=[[5,0],...d.rows[0].team.points.slice(1).reverse()];
  },true);
  await compare('uncovered cell',d=>{d.rows[19].cells=[19];},false);
  await compare('six teams in a cell',d=>{for(const row of d.rows.slice(1,6))row.cells.push(0);},false);
  await compare('repeat visits count once',d=>{d.rows[0].cells.push(0,0,0,0,0);},true);
  await compare('center and spread',d=>{Object.assign(d.settings,{disperse:true,pinCenter:true,centerDir:0});},true);
  await compare('fixed clues and prefix multiplicities',d=>{
    d.fixedPublicCells=ids(23);d.fixedFamilyCounts=Object.fromEntries(ids(20).map(i=>[i,1]));
  },true);
  await compare('reject incompatible multiplicities',d=>{d.fixedFamilyCounts={0:2};},false);
  await compare('alternate suffix within prefix',d=>{
    const alt=structuredClone(d.rows[0]);alt.team.points[5]=[4,1];d.rows.push(alt);d.families[0].rows.push(20);d.routeExclusions=[ids(20)];
  },true);
  await compare('alternate prefix requires free selection',d=>{
    const alt=structuredClone(d.rows[1]);alt.team.points[5]=[4,1];d.rows.push(alt);d.families.push({...d.families[1],rows:[20]});d.routeExclusions=[ids(20)];
  },true);
  await compare('improve motion while keeping spread, team order and exclusions',d=>{
    d.settings.disperse=true;
    d.fixedFamilyCounts=Object.fromEntries(ids(20).map(i=>[i,1]));
    d.rows.forEach(a=>a.score=100);
    d.rows[0].score=30;
    for(const score of [130,160]){
      const alt=structuredClone(d.rows[0]);alt.score=score;alt.team.points[5]=[4,d.rows.length-19];
      d.families[0].rows.push(d.rows.length);d.rows.push(alt);
    }
    d.routeExclusions=[[21,...ids(20).slice(1)]];
  },true,r=>{
    const pref=r.solver.routePreference;
    assert.equal(pref.status,'OPTIMAL');
    assert.equal(pref.after.total,2030);
    assert.ok(pref.after.objective>=pref.before.objective);
    assert.ok(r.selection.selectedRows.includes(20));
    if(r.selection.originalRows){
      assert.deepEqual(r.selection.originalRows,ids(20));
      assert.deepEqual(r.selection.selectedRows,[20,...ids(20).slice(1)]);
    }
  });
  await compare('prefer relieving the most cramped team over a small total gain',d=>{
    d.rows.forEach(a=>a.score=100);
    d.rows[0].score=30;d.rows[1].score=170;
    for(const i of [0,1]){
      const alt=structuredClone(d.rows[i]);alt.score=95;alt.team.points[5]=[4,1];
      d.families[i].rows.push(d.rows.length);d.rows.push(alt);
    }
    d.fixedFamilyCounts=Object.fromEntries(ids(20).map(i=>[i,1]));
    d.routeExclusions=[[20,1,...ids(20).slice(2)],[0,21,...ids(20).slice(2)]];
  },true,r=>{
    assert.equal(r.solver.routePreference.after.minimum,95);
    assert.equal(r.solver.routePreference.after.total,1990);
    assert.ok(r.selection.selectedRows.includes(20)&&r.selection.selectedRows.includes(21));
  });
  await assert.rejects(solve({...fixture(),protocol:'wrong'}),/协议/);
  function sevenBySeven(d, count) {
    d.board = {size:7, arrows:Array(49).fill(0)};
    Object.assign(d.settings, {size:7, clueCount:count});
    d.hints.publicCells = ids(count);
    d.rows.forEach((row,i) => { row.cells = ids(49).filter(cell => cell % 20 === i); });
    d.families.forEach((family,i) => {
      family.witnesses = d.rows[i].cells.filter(cell => cell >= count)
        .flatMap(cell => [1,2,3].map(dir => ({cell, dir, deps:[]})));
    });
  }
  for (const count of [0,21,49]) {
    await compare(`7x7 with ${count} public arrows`, d => sevenBySeven(d,count), true);
  }
  for (const count of [-1,21.5,50]) {
    const d=fixture();
    sevenBySeven(d,0);
    d.settings.clueCount=count;
    await assert.rejects(solve(d),/越界/);
    if(native) await assert.rejects(native.solve(d),/越界/);
  }
  const wrongCenter=fixture();wrongCenter.settings.centerDir=1;
  await assert.rejects(solve(wrongCenter),/中心/);
  if(process.argv.includes('--generate')){
    const api=(await import('../../出题端/core/index.cjs')).default;
    const output=await api.generate({size:7,minSteps:10,maxSteps:15,teamCount:20,clueCount:30,difficulty:'intro'},console.log,{solve,perSolveSeconds:10});
    assert.equal(output.private.givens.length,30);
    assert.equal(output.report.exactSolver.used,true);
    assert.equal(output.private.settings.minDots,30);
    assert.ok(output.private.dots.length>=30&&output.private.dots.length<=output.report.exactSolver.solverDotCount);
    assert.ok(output.report.motionSearch.after.score>=output.report.motionSearch.before.score);
    const checked=api.verify(output.private);
    assert.equal(checked.report.proofSteps,4);
    assert.equal(checked.report.uniqueFromFirstFour,true);
    assert.equal(checked.report.fullReplayPassed,true);
    assert.ok(checked.report.maxVisitors<=5);
    assert.equal(new Set(output.private.dancers.map(t=>JSON.stringify(t.points.slice(1)))).size,20);
    assert.ok(output.report.exactSolver.routePreference.after.objective>=output.report.exactSolver.routePreference.before.objective);
    console.log('ok real question',output.report.exactSolver);
  }
} finally { await terminateLoadedRuntimeThreads(); }
