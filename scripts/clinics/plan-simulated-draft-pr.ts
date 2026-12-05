import {planSimulatedGitRef} from './plan-simulated-git-ref.ts';

const repository='Gunz-cop/Vet24-cr',baseRef='refs/heads/main';
const hex40=/^[a-f0-9]{40}$/;
type RefInput=Parameters<typeof planSimulatedGitRef>[0];
type Entry={number:number;state:'open'|'closed';draft:boolean;headRepository:string;headRef:string;headSha:string;baseRepository:string;baseRef:string;baseSha:string};
type Input={
 refPlanInput:RefInput;
 refConfirmation:{status:'complete'|'unavailable';repository:string;ref:string;sha:string};
 observation:{status:'complete'|'unavailable';repository:string;headRef:string;scope:'all';baseRef:string;baseSha:string;entries:readonly Entry[]};
};
type Result={status:'planned';repository:string;headRef:string;headSha:string;baseRef:string;baseSha:string;draft:true;title:string;body:string}|
 {status:'hold';reason:'ref_plan'|'observation'|'base'|'invalid'}|
 {status:'reconcile_required';reason:'ref_confirmation'|'pr_exists'|'pr_conflict'};
/** Pure fixture planning. Ref confirmation and complete all-state PR
 * observations must come from a trusted synthetic adapter and journal.
 * Neither an input SHA nor this result establishes authority or ownership.
 * No API request, branch creation, PR creation or auto-merge. */
export function planSimulatedDraftPr(input:Input):Result{
 try{
  const ref=planSimulatedGitRef(input.refPlanInput);
  if(ref.status!=='planned')return {status:'hold',reason:'ref_plan'};
  const confirmed=input.refConfirmation;
  if(confirmed.status!=='complete'||confirmed.repository!==repository||confirmed.ref!==ref.ref||confirmed.sha!==ref.commitSha)
   return {status:'reconcile_required',reason:'ref_confirmation'};
  const obs=input.observation;
  if(obs.status!=='complete'||obs.repository!==repository||obs.headRef!==ref.ref||obs.scope!=='all'||!Array.isArray(obs.entries)||obs.entries.length>8192)
   return {status:'hold',reason:'observation'};
  const baseSha=input.refPlanInput.objects.snapshot.baseCommit;
  if(obs.baseRef!==baseRef||obs.baseSha!==baseSha)return {status:'hold',reason:'base'};
  const seen=new Set<number>();
  let exact=false,conflict=false;
  for(const entry of obs.entries){
   if(!entry||!Number.isSafeInteger(entry.number)||entry.number<1||seen.has(entry.number)||
    (entry.state!=='open'&&entry.state!=='closed')||typeof entry.draft!=='boolean'||
    entry.headRepository!==repository||entry.headRef!==ref.ref||
    typeof entry.headSha!=='string'||!hex40.test(entry.headSha)||
    typeof entry.baseRepository!=='string'||typeof entry.baseRef!=='string'||
    typeof entry.baseSha!=='string'||!hex40.test(entry.baseSha))return {status:'hold',reason:'observation'};
   seen.add(entry.number);
   if(entry.state==='open'&&entry.draft&&entry.headSha===ref.commitSha&&entry.baseRepository===repository&&entry.baseRef===baseRef&&entry.baseSha===baseSha)exact=true;
   else conflict=true;
  }
  if(conflict||seen.size>1)return {status:'reconcile_required',reason:'pr_conflict'};
  if(exact)return {status:'reconcile_required',reason:'pr_exists'};
  return {status:'planned',repository,headRef:ref.ref,headSha:ref.commitSha,baseRef,baseSha,draft:true,
   title:'Simulated link-only change',body:'Synthetic draft for editorial review. Not authorized for publication.'};
 }catch{return {status:'hold',reason:'invalid'};}
}
