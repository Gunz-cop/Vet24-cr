import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=resolve(process.argv[2]);
const groups=process.argv.slice(3);
const {mutants}=await import(pathToFileURL(join(root,'docs/admin/auditorias/h37-mutacion.mjs')));
const old=JSON.parse(readFileSync(join(root,'docs/admin/auditorias/h37-mutacion-resultado.json'),'utf8'));
const quote=s=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');

for(const id of groups){
  const [, ,file,find,replace,tests]=mutants.find(m=>m[0]===id);
  const archived=old.results.find(r=>r.id===id);
  const source=join(root,file);
  const original=readFileSync(source,'utf8');
  assert.equal(original.split(find).length-1,1);
  const names=id==='D15'?['S08 D15']:archived.killedBy;
  const testFiles=id==='D15'?[new URL('./sondas.test.mjs',import.meta.url).pathname]:tests.map(x=>'tests/unit/'+x+'.test.ts');
  const run=()=>spawnSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern='+names.map(quote).join('|'),...testFiles],
    {cwd:root,encoding:'utf8',maxBuffer:8<<20,timeout:100000});
  const baseline=run();
  assert.equal(baseline.status,0,baseline.stdout+baseline.stderr);
  assert.ok(names.some(n=>baseline.stdout.includes(n)));
  let result;
  try{
    writeFileSync(source,original.replace(find,()=>replace));
    result=run();
  }finally{writeFileSync(source,original);}
  const fail=[...result.stdout.matchAll(/^not ok \d+ - (.*)$/gm)].map(m=>m[1]);
  assert.equal(result.status,1,result.stdout+result.stderr);
  assert.ok(fail.some(n=>names.some(name=>n.includes(name))),result.stdout+result.stderr);
  console.log(JSON.stringify({id,baseline:'pass',mutant:'killed',fail}));
}
