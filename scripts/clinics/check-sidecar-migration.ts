import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEvidence } from '../../src/lib/clinic-evidence.ts';

/** Transitional safety check, not a privacy scanner: no v2 sidecar may enter Git
 * until the private/public boundary and panel writer are independently approved.
 * v1 stays readable for compatibility, never approved for new writes by this check. */
export function sidecarMigrationIssue(path:string, bytes:Uint8Array):string|null {
  if(!/^research\/clinics\/[a-z0-9]+(?:-[a-z0-9]+)*\.json$/.test(path)) return 'invalid_sidecar_path';
  if(bytes.byteLength>262144) return 'oversized_sidecar';
  try {
    const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));
    if(raw?.schemaVersion===2) return 'v2_persistence_not_enabled';
    const slug=path.split('/').at(-1)!.slice(0,-5);
    return raw?.schemaVersion===1 && parseEvidence(raw,slug).success ? null : 'invalid_legacy_sidecar';
  } catch {return 'invalid_sidecar_json';}
}
export function checkCommittedSidecars(ref:string):{checked:number;issues:{path:string;code:string}[]} {
  if(!ref || ref.startsWith('-')) throw new Error('Ref inválida');
  const inventory=JSON.parse(execFileSync(process.execPath,[
    fileURLToPath(new URL('./inventory-tree.mjs',import.meta.url)),ref
  ],{encoding:'utf8',maxBuffer:16*1024*1024})) as {evidence:{path:string;gitBlob:string;bytes:number}[]};
  const issues=inventory.evidence.flatMap(r=>{
    const code=r.bytes>262144?'oversized_sidecar':sidecarMigrationIssue(r.path,
      execFileSync('git',['cat-file','blob',r.gitBlob],{maxBuffer:1024*1024}));
    return code?[{path:r.path,code}]:[];
  });
  return {checked:inventory.evidence.length,issues};
}
if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]) {
  const r=checkCommittedSidecars(process.argv[2]??'HEAD');
  // Never include values, URLs, messages or source data in CI output.
  console.log(JSON.stringify(r,null,2));
  if(r.issues.length) process.exitCode=1;
}
