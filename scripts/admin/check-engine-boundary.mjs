#!/usr/bin/env node
// H36 (F4.0, Bloque 3; H35 O-3) — the public runtime must never import or reach the engine.
//
// Source mode (default): starts from every runtime entry point (every module under src/ plus
// astro.config.mjs) and follows EVERY import edge transitively: static `import`/`export … from`,
// side-effect `import 'x'`, dynamic `import('x')`, `require('x')` and Vite's `import.meta.glob`.
// Fails if any reachable module is under a forbidden prefix (the engine in scripts/, tests/,
// docs/), if a relative import does not resolve (fail closed) or if a dynamic import/glob is not
// a string literal (it could not be checked).
//
// Bundle mode (`--bundle <dir>`): scans the built artifact for engine markers derived
// AUTOMATICALLY from the engine sources (its `vet24:` domain labels and distinctive fixed codes),
// minus any literal the runtime itself legitimately contains. Fails if one is present.
//
// `--root <dir>` runs against another tree (used by the negative controls). No network, no build.
import {existsSync,readFileSync,readdirSync,statSync} from 'node:fs';
import {dirname,join,relative,resolve,sep} from 'node:path';

const argv=process.argv.slice(2);
const opt=(name)=>{const i=argv.indexOf(name);return i>=0?argv[i+1]:undefined;};
const root=resolve(opt('--root')??process.cwd());
const bundle=opt('--bundle');

const ENGINE=['scripts/'];
const FORBIDDEN=[...ENGINE,'tests/','docs/'];
const CODE=/\.(?:ts|tsx|mts|cts|js|mjs|cjs|jsx|astro)$/;
const SKIP=new Set(['node_modules','.git','dist','.astro','.wrangler']);
const rel=(p)=>relative(root,p).split(sep).join('/');

function walk(dir,out=[]){
 if(!existsSync(dir))return out;
 for(const name of readdirSync(dir)){
  if(SKIP.has(name))continue;
  const full=join(dir,name),st=statSync(full);
  if(st.isDirectory())walk(full,out);else out.push(full);
 }
 return out;
}
const stripComments=(text)=>text.replace(/\/\*[\s\S]*?\*\//g,' ').replace(/(^|[^:\\'"`])\/\/[^\n]*/g,'$1');

/** Every import edge of a module: {spec, kind, literal}. */
export function edgesOf(text){
 const t=stripComments(text),edges=[];
 const add=(re,kind)=>{for(const m of t.matchAll(re))edges.push({spec:m[1]??null,kind,literal:m[1]!==undefined});};
 add(/\bimport\s+(?:type\s+)?[\w${}\s,*]*?\s*from\s*['"]([^'"]+)['"]/g,'import');
 add(/\bexport\s+(?:type\s+)?[\w${}\s,*]*?\s*from\s*['"]([^'"]+)['"]/g,'export');
 add(/\bimport\s*['"]([^'"]+)['"]/g,'side_effect');
 add(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,'require');
 add(/\bimport\s*\(\s*['"`]([^'"`$]+)['"`]\s*[,)]/g,'dynamic');
 add(/\bimport\.meta\.glob\s*\(\s*['"`]([^'"`$]+)['"`]/g,'glob');
 add(/\bimport\.meta\.glob\s*\(\s*\[\s*['"`]([^'"`$]+)['"`]/g,'glob');
 // Non-literal forms cannot be resolved: they are reported, never silently allowed.
 for(const m of t.matchAll(/\bimport\s*\(\s*(?!['"`][^'"`$]*['"`]\s*[,)])([^)]{0,80})/g))edges.push({spec:m[1].trim(),kind:'dynamic',literal:false});
 for(const m of t.matchAll(/\brequire\s*\(\s*(?!['"][^'"]*['"]\s*\))([^)]{0,80})/g))edges.push({spec:m[1].trim(),kind:'require',literal:false});
 for(const m of t.matchAll(/\bimport\.meta\.glob\s*\(\s*(?!\[?\s*['"`][^'"`$]*['"`])([^)]{0,80})/g))edges.push({spec:m[1].trim(),kind:'glob',literal:false});
 return edges;
}

const EXTS=['','.ts','.tsx','.mts','.js','.mjs','.cjs','.jsx','.astro','.json','/index.ts','/index.js','/index.mjs','/index.astro'];
function resolveSpec(from,spec){
 if(spec.startsWith('/'))return resolveFile(join(root,spec));
 if(!spec.startsWith('.'))return {external:true};
 return resolveFile(resolve(dirname(from),spec));
}
function resolveFile(base){
 for(const ext of EXTS){const p=base+ext;if(existsSync(p)&&statSync(p).isFile())return {file:p};}
 return {missing:true};
}
/** Minimal glob expansion for Vite patterns (*, **, {a,b}); returns the matching files. */
function expandGlob(from,pattern){
 const abs=pattern.startsWith('/')?join(root,pattern):resolve(dirname(from),pattern);
 const fixed=abs.split(/[*{]/)[0];
 const baseDir=fixed.endsWith(sep)?fixed:dirname(fixed);
 const toRe=(g)=>new RegExp('^'+g.split(sep).join('/').replace(/[.+^$()|[\]\\]/g,'\\$&').replace(/\{([^}]+)\}/g,(_,a)=>'('+a.split(',').join('|')+')')
  .replace(/\*\*\//g,'\u0000').replace(/\*/g,'[^/]*').replace(/\u0000/g,'(?:.*/)?')+'$');
 const re=toRe(abs);
 // A glob reaching a forbidden prefix is reported even if it matches nothing today.
 return {files:walk(baseDir).filter(f=>re.test(f.split(sep).join('/'))),baseDir};
}
const forbidden=(p)=>FORBIDDEN.some(prefix=>rel(p)===prefix.slice(0,-1)||rel(p).startsWith(prefix));

export function checkSources(){
 const entries=[...walk(join(root,'src')).filter(f=>CODE.test(f)),...['astro.config.mjs','astro.config.ts'].map(f=>join(root,f)).filter(existsSync)];
 const violations=[],parent=new Map(),seen=new Set(entries),queue=[...entries];
 const chain=(f)=>{const out=[rel(f)];let p=parent.get(f);while(p){out.unshift(rel(p));p=parent.get(p);}return out.join(' -> ');};
 while(queue.length){
  const file=queue.shift();
  if(!CODE.test(file))continue;
  for(const edge of edgesOf(readFileSync(file,'utf8'))){
   if(!edge.literal){violations.push(`${rel(file)}: ${edge.kind} no literal (${edge.spec}) — no verificable`);continue;}
   let targets=[];
   if(edge.kind==='glob'){
    const {files,baseDir}=expandGlob(file,edge.spec);
    if(forbidden(baseDir)||forbidden(join(baseDir,'x')))violations.push(`${rel(file)}: glob hacia zona prohibida (${edge.spec})`);
    targets=files;
   }else{
    const r=resolveSpec(file,edge.spec);
    if(r.external)continue;
    if(r.missing){violations.push(`${rel(file)}: importación relativa sin resolver (${edge.spec})`);continue;}
    targets=[r.file];
   }
   for(const t of targets){
    if(!seen.has(t)){seen.add(t);parent.set(t,file);queue.push(t);}
    if(forbidden(t))violations.push(`motor alcanzable desde el runtime: ${chain(file)} -> ${rel(t)}`);
   }
  }
 }
 return {violations:[...new Set(violations)],reachable:seen.size,entries:entries.length};
}

/** Markers derived from the engine sources: `vet24:` domain labels and long fixed codes that the
 * runtime itself never contains. */
export function engineMarkers(){
 const engineFiles=ENGINE.flatMap(p=>walk(join(root,p))).filter(f=>/\.(?:ts|mjs)$/.test(f)&&!/check-(?:engine|runtime)-boundary\.mjs$/.test(f));
 const literals=new Set();
 for(const f of engineFiles)for(const m of stripComments(readFileSync(f,'utf8')).matchAll(/['"`](vet24:[a-z0-9][a-z0-9:._-]{4,}|[a-z]+(?:_[a-z]+){2,})['"`]/g))literals.add(m[1]);
 const runtime=walk(join(root,'src')).filter(f=>CODE.test(f)).map(f=>readFileSync(f,'utf8')).join('\n');
 return [...literals].filter(l=>!runtime.includes(l)).sort();
}
export function checkBundle(dir){
 const abs=resolve(root,dir);
 const files=walk(abs).filter(f=>/\.(?:m?js|cjs|json|html|map|txt|md|xml|css|wasm)$/.test(f));
 if(!files.length)return {violations:[`artefacto inexistente o vacío: ${dir}`],markers:0,files:0};
 const markers=engineMarkers();
 if(markers.length<10)return {violations:[`marcadores del motor insuficientes (${markers.length}): el control no sería significativo`],markers:markers.length,files:files.length};
 const violations=[];
 for(const f of files){
  const text=readFileSync(f,'utf8');
  const hit=markers.find(m=>text.includes(m));
  if(hit)violations.push(`marcador del motor en el bundle: ${rel(f)} contiene «${hit}»`);
 }
 return {violations,markers:markers.length,files:files.length};
}

if(import.meta.url===`file://${process.argv[1]}`||process.argv[1]?.endsWith('check-engine-boundary.mjs')){
 const result=bundle?checkBundle(bundle):checkSources();
 if(result.violations.length){
  for(const v of result.violations)console.error('FAIL '+v);
  console.error(`engine boundary FAIL (${result.violations.length})`);
  process.exit(1);
 }
 console.log(bundle?`engine boundary PASS (bundle: ${result.files} files, ${result.markers} markers)`:`engine boundary PASS (${result.entries} entry points, ${result.reachable} reachable modules)`);
}
