'use strict';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function compare(before,after){
  return after.flatMap((team,i)=>{
    const old=before[i],pathChanged=!same(team.points.slice(1),old.points.slice(1)),splitChanged=!same(team.split,old.split),entryChanged=!same(team.points.slice(0,2),old.points.slice(0,2)),exitChanged=team.exitDir!==old.exitDir;
    if(!pathChanged&&!splitChanged&&!entryChanged&&!exitChanged)return [];
    return [{id:team.id,pathChanged,splitChanged,entryChanged,exitChanged,
      before:{entry:old.points.slice(0,2),exitDir:old.exitDir,lastCell:old.points.at(-1)},
      after:{entry:team.points.slice(0,2),exitDir:team.exitDir,lastCell:team.points.at(-1)}}];
  });
}
module.exports={compare};
