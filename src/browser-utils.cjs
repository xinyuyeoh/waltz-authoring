// Only JSON-shaped records reach the verifier. Compare key sets independent
// of insertion order without dropping undefined, holes or non-finite values.
function isDeepStrictEqual(a,b){
  if(Object.is(a,b))return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a)&&a.length!==b.length)return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&isDeepStrictEqual(a[k],b[k]));
}
function randomInt(lo,hi){
  if(hi===undefined){hi=lo;lo=0;}
  const n=hi-lo;if(!Number.isSafeInteger(n)||n<=0||n>2**32)throw Error('随机范围过大，请缩小舞步范围');
  const v=new Uint32Array(1),limit=2**32-(2**32%n);
  do{crypto.getRandomValues(v);}while(v[0]>=limit);
  return lo+v[0]%n;
}
module.exports={isDeepStrictEqual,randomInt,PROTOCOL:'waltz-exact/1'};
