import {createHash} from 'node:crypto';
import {planSimulatedGitObjects} from './plan-simulated-git-objects.ts';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hex40=/^[a-f0-9]{40}$/;
type Input={
 operationId:string;
 objects:Parameters<typeof planSimulatedGitObjects>[0];
 currentBaseCommit:string;
 simulatedCommitSha:string;
 observation:{ref:string;status:'complete'|'unavailable';entries:readonly {ref:string;sha:string}[]};
};
type Result={status:'planned';ref:string;commitSha:string}|
 {status:'hold';reason:'operation'|'base'|'commit'|'observation'|'invalid'}|
 {status:'reconcile_required';reason:'ref_exists'|'ref_conflict'};
/** Pure simulation only. Caller must establish provenance, live authority,
 * lease, journal confirmation and complete ref observation from a trusted
 * adapter. Matching SHA alone is not proof of ownership. No network, Git
 * writes, state transition, or automatic adoption of an existing ref. */
export function planSimulatedGitRef(input:Input):Result{
 try{
  if(typeof input.operationId!=='string'||input.operationId.length!==36||!uuid.test(input.operationId))return {status:'hold',reason:'operation'};
  const ref='refs/heads/vet24-sim-'+createHash('sha256').update('vet24:sim-ref:v1\0'+input.operationId).digest('hex');
  if(typeof input.currentBaseCommit!=='string'||!hex40.test(input.currentBaseCommit)||
   input.currentBaseCommit!==input.objects.snapshot.baseCommit)return {status:'hold',reason:'base'};
  const objects=planSimulatedGitObjects(input.objects);
  if(objects.status!=='planned'||input.simulatedCommitSha!==objects.commitSha)return {status:'hold',reason:'commit'};
  const obs=input.observation;
  if(obs.status!=='complete'||obs.ref!==ref||!Array.isArray(obs.entries)||obs.entries.length>8192)return {status:'hold',reason:'observation'};
  const seen=new Set<string>();
  let exact=false,conflict=false;
  for(const entry of obs.entries){
   if(!entry||typeof entry.ref!=='string'||typeof entry.sha!=='string'||entry.sha.length!==40||!hex40.test(entry.sha)||seen.has(entry.ref)||
    !(entry.ref===ref||entry.ref.startsWith(ref+'/')))return {status:'hold',reason:'observation'};
   seen.add(entry.ref);
   if(entry.ref===ref&&entry.sha===objects.commitSha)exact=true;
   else conflict=true;
  }
  if(conflict)return {status:'reconcile_required',reason:'ref_conflict'};
  if(exact)return {status:'reconcile_required',reason:'ref_exists'};
  return {status:'planned',ref,commitSha:objects.commitSha};
 }catch{return {status:'hold',reason:'invalid'};}
}
