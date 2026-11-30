import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEvidence } from '../../src/lib/clinic-evidence.ts';

/** Transitional safety check, not a privacy scanner: no v2 sidecar may enter Git
 * until the private/public boundary and panel writer are independently approved.
 * v1 stays readable for compatibility; this format helper grants no write permission.
 * The committed-tree gate below independently freezes persistence of all versions. */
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
// Frozen inventory at 8b8f7ecdb643042292884f063b2aa9d05a4d584a
// and its common main base d48cef6c1709fca1c75314962f48ee2971ff7bd7:
// zero entries in research/. No new evidence persistence is authorized.
// Check tree entries themselves, not the JSON reader or filename extension.
// No caller-provided baseline, working-tree data, or raw evidence in output.
export function checkCommittedSidecars(ref:string):{checked:number;issues:{path:string;code:string}[]} {
  if(!ref || ref.startsWith('-')) throw new Error('Ref inválida');
  const options={encoding:'utf8' as const,maxBuffer:16*1024*1024,stdio:['ignore','pipe','ignore'] as ['ignore','pipe','ignore']};
  const commit=execFileSync('git',['rev-parse','--verify','--end-of-options',ref+'^{commit}'],options).trim();
  if(!/^[a-f0-9]{40}$/.test(commit))throw new Error('Commit inválido');
  // Inspect the root research entry too: symlinks and gitlinks can otherwise
  // hide the forbidden namespace. Allow an ordinary research directory only
  // if it contains no entries at or below research/clinics.
  const raw=execFileSync('git',['ls-tree','-r','-t','-z',commit,'--','research'],options);
  const entries=raw.split('\0').filter(Boolean);
  let checked=0;
  const issues:{path:string;code:string}[]=[];
  for(const entry of entries){
    const match=/^([0-7]+) (blob|tree|commit) ([a-f0-9]{40})\t([\s\S]+)$/.exec(entry);
    if(!match)throw new Error('Entrada Git inválida');
    const [,mode,type,,path]=match;
    if(path==='research'&&(type!=='tree'||mode!=='040000')){
      checked++;issues.push({path:'research',code:'research_root_not_directory'});
    }else if(path==='research/clinics'||path.startsWith('research/clinics/')){
      checked++;
      // Never echo attacker-controlled filenames, values or content.
      issues.push({path:'research/clinics',code:'sidecar_persistence_frozen'});
    }
  }
  return {checked,issues};
}
if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]) {
  const r=checkCommittedSidecars(process.argv[2]??'HEAD');
  // Never include values, URLs, messages or source data in CI output.
  console.log(JSON.stringify(r,null,2));
  if(r.issues.length) process.exitCode=1;
}
