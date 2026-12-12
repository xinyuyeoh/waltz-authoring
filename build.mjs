import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const read=f=>fs.readFileSync(f,'utf8');
const out='dist',lib='node_modules/cp-sat-wasm';
fs.mkdirSync(out,{recursive:true});
const scripts=['rules','early','short-routes','propagation','generator','difficulty','level-layouts','dot-search','long-routes','graded','proof-engine'];
const engine=scripts.map(n=>read('src/base/core/engine/'+n+'.js')+(n==='rules'?'\nglobalThis.createWaltzRules=createWaltzRules;':'')).join('\n;\n');
const adapters={name:'browser-adapters',setup(b){
  b.onResolve({filter:/^(node:crypto|node:util|\.\.\/solver\/runtime\.cjs)$/},()=>({path:path.resolve('src/browser-utils.cjs')}));
  b.onResolve({filter:/^cp-sat-wasm$/},()=>({path:'./vendor/browser/cp-sat.js',external:true}));
  b.onResolve({filter:/^\.\/solver\.js$/},()=>({path:'./solver.js',external:true}));
}};
const bundle=(name,extra={})=>build({entryPoints:['src/'+name+'.js'],outfile:out+'/'+name+'.js',bundle:true,format:'esm',platform:'browser',target:'es2022',plugins:[adapters],...extra});
await bundle('engine-worker',{banner:{js:engine}});
await bundle('solver');
const version=crypto.createHash('sha256').update(read('dist/engine-worker.js')).update(read('dist/solver.js')).update(read('src/local-api.js')).update(read('pnpm-lock.yaml')).digest('hex');
fs.cpSync('src/base/public',out,{recursive:true});
fs.copyFileSync('src/sample.json',out+'/sample.json');
fs.writeFileSync(out+'/local-api.js',read('src/local-api.js').replaceAll('__WALTZ_VERIFIER_BUILD__',version));
// Keep the page, verification worker and solver on the same release even
// when a static host caches individual JS files across deployments.
const release=crypto.createHash('sha256').update(version).update(read(out+'/app.js')).update(read(out+'/route-overview.js')).update(read(out+'/style.css')).update(read(out+'/index.html')).digest('hex').slice(0,16);
for(const [file,deps] of Object.entries({
  'index.html':['rules.js','app.js','style.css','route-overview.js'],
  'app.js':['local-api.js'],
  'local-api.js':['engine-worker.js'],
  'engine-worker.js':['solver.js']
})){
  let code=read(out+'/'+file);
  for(const dep of deps)code=code.replaceAll('./'+dep,'./'+dep+'?v='+release);
  fs.writeFileSync(out+'/'+file,code);
}
for(const d of ['browser','wasm'])fs.cpSync(lib+'/build/javascript/'+d,out+'/vendor/'+d,{recursive:true,filter:f=>!f.endsWith('.map')});
fs.copyFileSync(lib+'/LICENSE',out+'/vendor/LICENSE.txt');
fs.writeFileSync(out+'/robots.txt','User-agent: *\nDisallow: /\n');
for(const file of ['index.html','engine-worker.js','local-api.js','solver.js','app.js','vendor/wasm/cp_sat_runtime.wasm','vendor/wasm/cp_sat_runtime_asyncify.wasm']){
 if(!fs.statSync(out+'/'+file).size)throw Error('Missing '+file);
}
console.log('Built browser edition',version.slice(0,12));
