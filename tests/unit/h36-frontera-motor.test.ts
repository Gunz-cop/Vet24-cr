import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';

// H36 (F4.0, Bloque 3; H35 O-3) — the engine boundary gate and its NEGATIVE controls: each
// forbidden way of importing or reaching the engine from the public runtime must make it fail.
const root=new URL('../../',import.meta.url).pathname;
const checker=join(root,'scripts/admin/check-engine-boundary.mjs');
const gate=(dir:string,...args:string[])=>spawnSync(process.execPath,[checker,'--root',dir,...args],{encoding:'utf8',cwd:dir});
function fixture(files:Record<string,string>){
 const dir=mkdtempSync(join(tmpdir(),'vet24-h36-boundary-'));
 const base:Record<string,string>={
  'scripts/clinics/private-dossier.ts':"export const marker='vet24:dossier:row:v1';export const code='pool_not_catalog_x';",
  'scripts/clinics/dossier/core.ts':"export const a='vet24:freeze:pool:v4';",
  'src/lib/ok.ts':"export const ok=1;",
  'src/pages/index.astro':"---\nimport {ok} from '../lib/ok.ts';\n---\n<p>{ok}</p>",
 };
 for(const [path,text] of Object.entries({...base,...files})){mkdirSync(dirname(join(dir,path)),{recursive:true});writeFileSync(join(dir,path),text);}
 return dir;
}
const withFixture=(files:Record<string,string>,fn:(dir:string)=>void)=>{const dir=fixture(files);try{fn(dir);}finally{rmSync(dir,{recursive:true,force:true});}};

test('H36 frontera: el árbol real pasa (fuentes) y el control es significativo',()=>{
 const r=spawnSync(process.execPath,[checker],{encoding:'utf8',cwd:root});
 assert.equal(r.status,0,r.stderr);
 assert.match(r.stdout,/engine boundary PASS \(\d+ entry points, \d+ reachable modules\)/);
 const reachable=Number(/(\d+) reachable/.exec(r.stdout)![1]);
 assert.ok(reachable>50,'the walk really follows the runtime graph');
});

test('H36 frontera: un fixture limpio pasa',()=>withFixture({},dir=>{
 const r=gate(dir);
 assert.equal(r.status,0,r.stderr);
}));

const REACH=/motor alcanzable desde el runtime/,NOLIT=/no literal/,GLOB=/glob hacia zona prohibida/,MISS=/sin resolver/;
const violations:[string,Record<string,string>,RegExp][]=[
 ['importación directa',{'src/lib/bad.ts':"import {marker} from '../../scripts/clinics/private-dossier.ts';export const x=marker;",'src/pages/a.ts':"import {x} from '../lib/bad.ts';"},REACH],
 ['importación transitiva en tres saltos',{'src/pages/a.ts':"import {b} from '../lib/b.ts';",'src/lib/b.ts':"export {c as b} from './c.ts';",
  'src/lib/c.ts':"import '../../scripts/clinics/dossier/core.ts';export const c=1;"},REACH],
 ['importación de solo tipos',{'src/lib/t.ts':"import type {X} from '../../scripts/clinics/private-dossier.ts';export type Y=X;"},REACH],
 ['export … from',{'src/lib/re.ts':"export * from '../../scripts/clinics/private-dossier.ts';"},REACH],
 ['importación dinámica literal',{'src/lib/dyn.ts':"export const load=()=>import('../../scripts/clinics/private-dossier.ts');"},REACH],
 ['importación dinámica no literal',{'src/lib/dyn.ts':"const p='../../scripts/clinics/'+'private-dossier.ts';export const load=()=>import(p);"},NOLIT],
 ['require',{'src/lib/req.cjs':"module.exports=require('../../scripts/clinics/private-dossier.ts');"},REACH],
 ['frontmatter de .astro',{'src/pages/x.astro':"---\nimport {marker} from '../../scripts/clinics/private-dossier.ts';\n---\n<p>{marker}</p>"},REACH],
 ['script de cliente en .astro',{'src/components/C.astro':"<script>\nimport '../../scripts/clinics/dossier/core.ts';\n</script>"},REACH],
 ['import.meta.glob',{'src/lib/g.ts':"export const all=import.meta.glob('../../scripts/clinics/*.ts',{eager:true});"},REACH],
 ['import.meta.glob con lista',{'src/lib/g.ts':"export const all=import.meta.glob(['../../scripts/clinics/*.ts'],{eager:true});"},REACH],
 ['import.meta.glob sin coincidencias hoy',{'src/lib/g.ts':"export const all=import.meta.glob('../../scripts/futuro/**/*.ts');"},GLOB],
 ['ruta absoluta desde la raíz',{'src/lib/abs.ts':"import '/scripts/clinics/private-dossier.ts';"},REACH],
 ['importación relativa sin resolver',{'src/lib/miss.ts':"import './no-existe.ts';"},MISS],
 ['astro.config.mjs',{'astro.config.mjs':"import {marker} from './scripts/clinics/private-dossier.ts';export default {marker};"},REACH],
 ['salto transitivo por un módulo fuera de src/',{'src/lib/a.ts':"import {s} from '../../shared/puente.ts';export const a=s;",
  'shared/puente.ts':"import '../scripts/clinics/dossier/core.ts';export const s=1;"},REACH],
 ['pruebas o documentación',{'src/lib/t.ts':"import '../../tests/unit/h31-fixture.ts';",'tests/unit/h31-fixture.ts':"export {};"},REACH],
];
for(const [name,files,reason] of violations)test('H36 frontera (control negativo): '+name+' hace fallar el gate',()=>withFixture(files,dir=>{
 const r=gate(dir);
 assert.equal(r.status,1,name+'\n'+r.stdout+r.stderr);
 assert.match(r.stderr,/engine boundary FAIL/);
 assert.match(r.stderr,reason,'it fails for the intended reason');
}));

test('H36 frontera (control negativo, H35 O-3): la importación de H35 en src/lib/schedule.ts falla el gate nuevo y no el antiguo',()=>{
 const dir=mkdtempSync(join(tmpdir(),'vet24-h36-real-'));
 try{
  for(const p of ['src','scripts','astro.config.mjs','package.json','wrangler.toml'])cpSync(join(root,p),join(dir,p),{recursive:true});
  assert.equal(gate(dir).status,0,'the copy is clean before the injection');
  const target=join(dir,'src/lib/schedule.ts');
  writeFileSync(target,"import '../../scripts/clinics/private-dossier.ts';\n"+readFileSync(target,'utf8'));
  const r=gate(dir);
  assert.equal(r.status,1);
  assert.match(r.stderr,/motor alcanzable desde el runtime: .*src\/lib\/schedule\.ts -> scripts\/clinics\/private-dossier\.ts/);
  // The pre-existing runtime boundary check still does not look at imports (that was O-3).
  const old=spawnSync(process.execPath,[join(dir,'scripts/admin/check-runtime-boundary.mjs')],{encoding:'utf8',cwd:dir});
  assert.equal(old.status,0,old.stderr);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('H36 frontera bundle: un marcador del motor en el artefacto falla; un artefacto limpio pasa; uno vacío falla',()=>withFixture({},dir=>{
 // The fixture engine has too few markers for a meaningful scan: copy the real engine instead.
 cpSync(join(root,'scripts/clinics'),join(dir,'scripts/clinics'),{recursive:true});
 mkdirSync(join(dir,'dist/server'),{recursive:true});
 writeFileSync(join(dir,'dist/server/entry.mjs'),"export default {fetch(){return new Response('ok')}};");
 assert.equal(gate(dir,'--bundle','dist').status,0);
 for(const marker of ['vet24:dossier:row:v1','vet24:freeze:pool:v3','deny_list_only_not_a_semantic_proof','catalog_with_authorized_exclusions']){
  writeFileSync(join(dir,'dist/server/chunk.mjs'),`const x=${JSON.stringify(marker)};`);
  const r=gate(dir,'--bundle','dist');
  assert.equal(r.status,1,marker);
  assert.match(r.stderr,/marcador del motor en el bundle: dist\/server\/chunk\.mjs/);
 }
 rmSync(join(dir,'dist'),{recursive:true,force:true});
 mkdirSync(join(dir,'dist'),{recursive:true});
 assert.equal(gate(dir,'--bundle','dist').status,1,'an empty artifact proves nothing');
}));

test('H36 frontera bundle: con un motor sin marcadores suficientes el control no es significativo y falla',()=>withFixture({},dir=>{
 mkdirSync(join(dir,'dist/server'),{recursive:true});
 writeFileSync(join(dir,'dist/server/entry.mjs'),"export default {fetch(){return new Response('ok')}};");
 const r=gate(dir,'--bundle','dist');
 assert.equal(r.status,1);
 assert.match(r.stderr,/marcadores del motor insuficientes/);
}));
