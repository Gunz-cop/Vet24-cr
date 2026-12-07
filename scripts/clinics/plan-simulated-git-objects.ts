import {createHash} from 'node:crypto';

const hex40=/^[a-f0-9]{40}$/;
const hex64=/^[a-f0-9]{64}$/;
const maxEntries=8192,maxPathBytes=1024,maxDepth=32;
export type GitTreeEntry={path:string;mode:'100644'|'100755'|'120000'|'160000';sha:string};
type TreeNode={files:Map<string,GitTreeEntry>;dirs:Map<string,TreeNode>};
const node=():TreeNode=>({files:new Map(),dirs:new Map()});
const hash=(type:'tree'|'commit'|'blob',bytes:Uint8Array)=>createHash('sha1').update(type+' '+bytes.byteLength+'\0').update(bytes).digest('hex');
const sha256=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const segmentOK=(s:string)=>s!==''&&s!=='.'&&s!=='..'&&s.toLowerCase()!=='.git'&&!/[\x00-\x1f\x7f\\]/.test(s)&&Buffer.from(s,'utf8').toString('utf8')===s;
const modes=new Set(['100644','100755','120000','160000']);
/** Reconstruct a SHA-1 Git tree from complete, flat leaf entries. Empty trees,
 * non-UTF8 names, unsupported modes and truncated manifests are not supported.
 * Hash of the reconstructed base must match its committed root. No Git writes. */
function buildTree(entries:readonly GitTreeEntry[],objects?:Map<string,Uint8Array>):string|null{
 if(!Array.isArray(entries)||entries.length>maxEntries)return null;
 const root=node();
 for(const e of entries){
  if(!e||typeof e.path!=='string'||Buffer.byteLength(e.path)>maxPathBytes||!modes.has(e.mode)||typeof e.sha!=='string'||!hex40.test(e.sha))return null;
  const parts=e.path.split('/');
  if(parts.length>maxDepth||parts.some((s:string)=>!segmentOK(s)))return null;
  let current=root;
  for(const part of parts.slice(0,-1)){
   if(current.files.has(part))return null;
   if(!current.dirs.has(part))current.dirs.set(part,node());
   current=current.dirs.get(part)!;
  }
  const leaf=parts[parts.length-1];
  if(current.files.has(leaf)||current.dirs.has(leaf))return null;
  current.files.set(leaf,e);
 }
 function visit(n:TreeNode):string{
  const rows=[...Array.from(n.files,([name,e])=>({name,mode:e.mode as string,sha:e.sha,sort:name})),
   ...Array.from(n.dirs,([name,d])=>({name,mode:'40000',sha:visit(d),sort:name+'/'}))];
  rows.sort((a,b)=>Buffer.compare(Buffer.from(a.sort),Buffer.from(b.sort)));
  const bytes=Buffer.concat(rows.flatMap(e=>[Buffer.from(e.mode+' '+e.name+'\0'),Buffer.from(e.sha,'hex')]));
  const sha=hash('tree',bytes);
  objects?.set(sha,bytes);
  return sha;
 }
 return visit(root);
}
type Input={
 snapshot:{slug:string;baseCommit:string;blobSha:string};
 baseCommitBytes:Uint8Array;
 baseEntries:readonly GitTreeEntry[];
 projected:{status:'ready_for_simulated_blob';path:string;bytes:Uint8Array;blobSha:string;sha256:string};
 simulatedBlobSha:string;
};
/** Fixture-only object planning. The caller must first revalidate the private
 * intent and prove the journal's simulated blob outcome. This function checks
 * object integrity, not Git ref freshness, provenance, authority or privacy.
 * No subprocess, network, private envelope, sidecar or remote side effect. */
export function planSimulatedGitObjects(input:Input):
 {status:'planned';baseTreeSha:string;treeSha:string;commitSha:string;commitBytes:Uint8Array;changedPath:string;trees:ReadonlyMap<string,Uint8Array>}|
 {status:'hold';reason:'snapshot'|'base_commit'|'base_tree'|'projected_blob'|'target'|'tree'|'invalid'}{
 try{
  const {snapshot,baseEntries,projected}=input;
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(snapshot.slug)||snapshot.slug.length>160||!hex40.test(snapshot.baseCommit)||!hex40.test(snapshot.blobSha))return {status:'hold',reason:'snapshot'};
  if(!(input.baseCommitBytes instanceof Uint8Array)||input.baseCommitBytes.byteLength>256*1024)return {status:'hold',reason:'base_commit'};
  const baseBytes=Uint8Array.from(input.baseCommitBytes);
  const baseTreeLine=/^tree ([a-f0-9]{40})\n/.exec(Buffer.from(baseBytes).toString('utf8'));
  if(!baseTreeLine||hash('commit',baseBytes)!==snapshot.baseCommit)return {status:'hold',reason:'base_commit'};
  // Copy plain entries before using them; never mutate the base manifest.
  if(!Array.isArray(baseEntries)||baseEntries.length>maxEntries)return {status:'hold',reason:'base_tree'};
  const entries=baseEntries.map(e=>({path:e.path,mode:e.mode,sha:e.sha}));
  const baseTreeSha=buildTree(entries);
  if(!baseTreeSha||baseTreeSha!==baseTreeLine[1])return {status:'hold',reason:'base_tree'};
  const path='src/content/clinicas/'+snapshot.slug+'.md';
  const original=entries.find(e=>e.path===path);
  if(!original||original.mode!=='100644'||original.sha!==snapshot.blobSha)return {status:'hold',reason:'target'};
  if(projected.status!=='ready_for_simulated_blob'||projected.path!==path||!(projected.bytes instanceof Uint8Array)||
   projected.bytes.byteLength>256*1024||!hex40.test(projected.blobSha)||!hex64.test(projected.sha256))return {status:'hold',reason:'projected_blob'};
  const bytes=Uint8Array.from(projected.bytes);
  if(projected.blobSha===original.sha||input.simulatedBlobSha!==projected.blobSha||
   hash('blob',bytes)!==projected.blobSha||sha256(bytes)!==projected.sha256)return {status:'hold',reason:'projected_blob'};
  const updated=entries.map(e=>e.path===path?{...e,sha:projected.blobSha}:e);
  const trees=new Map<string,Uint8Array>();
  const treeSha=buildTree(updated,trees);
  if(!treeSha||treeSha===baseTreeSha)return {status:'hold',reason:'tree'};
  // Fixed synthetic identity/time/message. Never include private approval,
  // actor, findings, evidence or an arbitrary caller-controlled message.
  const commitBytes=Buffer.from('tree '+treeSha+'\nparent '+snapshot.baseCommit+
   '\nauthor Vet24 Simulation <simulation@example.invalid> 0 +0000\ncommitter Vet24 Simulation <simulation@example.invalid> 0 +0000\n\nSimulated link-only change\n','utf8');
  return {status:'planned',baseTreeSha,treeSha,commitSha:hash('commit',commitBytes),commitBytes,changedPath:path,trees};
 }catch{return {status:'hold',reason:'invalid'};}
}

/** Verify committed source and cache against a complete SHA-1 Git manifest.
 * This does not prove where or when the manifest or ref was obtained. */
export function verifyCommittedLinkInputs(input:{
 snapshot:Input['snapshot'];baseCommitBytes:Uint8Array;baseEntries:readonly GitTreeEntry[];
 sourceBytes:Uint8Array;cacheBytes:Uint8Array;
}):boolean{
 try{
  const {snapshot,baseEntries}=input;
  if(typeof snapshot.slug!=='string'||snapshot.slug.length>160||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(snapshot.slug)||
   !hex40.test(snapshot.baseCommit)||!hex40.test(snapshot.blobSha)||
   !(input.baseCommitBytes instanceof Uint8Array)||input.baseCommitBytes.byteLength>256*1024||
   !(input.sourceBytes instanceof Uint8Array)||input.sourceBytes.byteLength>256*1024||
   !(input.cacheBytes instanceof Uint8Array)||input.cacheBytes.byteLength>256*1024||
   !Array.isArray(baseEntries)||baseEntries.length>maxEntries)return false;
  const base=Uint8Array.from(input.baseCommitBytes),entries=baseEntries.map(e=>({path:e.path,mode:e.mode,sha:e.sha}));
  const tree=/^tree ([a-f0-9]{40})\n/.exec(Buffer.from(base).toString('utf8'));
  if(!tree||hash('commit',base)!==snapshot.baseCommit||buildTree(entries)!==tree[1])return false;
  const source=entries.find(e=>e.path==='src/content/clinicas/'+snapshot.slug+'.md');
  const cache=entries.find(e=>e.path==='src/linkzip-cache.json');
  return source?.mode==='100644'&&source.sha===snapshot.blobSha&&hash('blob',input.sourceBytes)===source.sha&&
   cache?.mode==='100644'&&hash('blob',input.cacheBytes)===cache.sha;
 }catch{return false;}
}

/** Authenticate the bytes read from the fixture's live base ref and canonical path. */
export function verifyCommittedClinic(input:Pick<Input,'snapshot'|'baseCommitBytes'|'baseEntries'>&{bytes:Uint8Array}):boolean{
 const {snapshot,baseCommitBytes,baseEntries,bytes}=input;
 const path='src/content/clinicas/'+snapshot.slug+'.md';
 const tree=/^tree ([a-f0-9]{40})\n/.exec(Buffer.from(baseCommitBytes).toString('utf8'));
 return Boolean(tree&&baseCommitBytes.byteLength<=256*1024&&bytes.byteLength<=256*1024&&hash('commit',baseCommitBytes)===snapshot.baseCommit&&
  buildTree(baseEntries)===tree[1]&&baseEntries.some(e=>e.path===path&&e.mode==='100644'&&e.sha===snapshot.blobSha)&&hash('blob',bytes)===snapshot.blobSha);
}
