import type {summarizeSyntheticSimulation} from './synthetic-simulation.ts';
import type {summarizeSyntheticBatch} from './synthetic-batch.ts';

type Individual=ReturnType<typeof summarizeSyntheticSimulation>;
type Batch=ReturnType<typeof summarizeSyntheticBatch>;

// Frozen development suite at H27.5 (CI #200). Changes to this contract
// require deliberate review, not automatic derivation from engine output.
export const requiredCases={
 contact:['branch_contact','no_website','retired_contact','contradictory_contacts','self_corroborating_phone'],
 acquisition:['inaccessible','candidate_only','cross_page_claim','duplicate_matching_entities'],
 branchIdentity:['other_branch','shared_brand_only','mixed_branch_graph','identity_other_branch'],
 social:['social_agrees_and_new','social_conflict','social_retired','social_insufficient_identity'],
 website:['website_new','website_source_not_designated','website_retired_host','website_redirect','website_self_anchor'],
 identityFields:['identity_name_change','identity_address_change','identity_address_self_anchor','identity_zone_conflict']
} as const;
const names=Object.values(requiredCases).flat();
const individualChecks=['transport','acquisition','identity','reconciliation','social','website','identityFields'] as const;
const batchChecks=['plan','calls','acquisition','isolatedContacts','isolatedLinks','coverage'] as const;
const fields=['telefono1','web','facebook','instagram','nombre','zona','direccion'] as const;
const count=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const allChecks=(value:Record<string,boolean>,keys:readonly string[])=>
 Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)&&value[k]===true);

/** Evaluate only trusted in-process, minimized synthetic reports. This is
 * a regression gate, not validation/authentication of external artifacts.
 * Nothing in the output authorizes real acquisition or publication. */
export function evaluateSyntheticP1(individual:Individual,batch:Batch){
 const issues:string[]=[];
 const caseNames=individual.cases.map(c=>c.name);
 const caseInventory=individual.scope==='synthetic-simulation-only'&&individual.schemaVersion===5&&
  individual.caseCount===names.length&&caseNames.length===names.length&&new Set(caseNames).size===names.length&&
  names.every(n=>caseNames.includes(n));
 if(!caseInventory)issues.push('case_inventory_changed');
 const caseChecks=individual.passed===names.length&&individual.cases.every(c=>c.pass===true&&allChecks(c.checks,individualChecks));
 if(!caseChecks)issues.push('individual_oracle_failed');
 const m=individual.metrics;
 const acquisition=m.requestedSources===29&&m.transportCalls===28&&m.unexpectedCalls===0&&m.acceptedTarget===20&&
  m.falseMatch===0&&m.acceptedUnknown===0&&m.withheldTarget===2&&m.withheldOtherBranch===2&&m.withheldUnknown===5&&
  m.acceptedTarget+m.falseMatch+m.acceptedUnknown+m.withheldTarget+m.withheldOtherBranch+m.withheldUnknown===m.requestedSources;
 if(!acquisition)issues.push('acquisition_regression');
 const batchOracle=batch.pass===true&&allChecks(batch.checks,batchChecks)&&batch.clinicCount===6&&batch.clinics.length===6&&
  batch.requestedSources===5&&batch.transportCalls===4&&
  batch.clinics.every((c,i)=>c.caseIndex===i+1&&count(c.calls))&&batch.clinics.reduce((sum,c)=>sum+c.calls,0)===batch.transportCalls;
 if(!batchOracle)issues.push('batch_oracle_failed');
 const coverage=Object.keys(batch.coverage).length===fields.length&&fields.every(field=>{
  const c=batch.coverage[field];
  if(!c)return false;
  const isPhone=field==='telefono1';
  return Object.values(c).every(count)&&c.planned===(isPhone?6:5)&&c.notPlanned===(isPhone?0:1)&&
   c.planned+c.notPlanned===batch.clinicCount&&c.missingDecision===0&&c.withCandidates===2&&
   c.withCandidates+c.withoutCandidates+c.missingDecision===c.planned&&
   c.keep+c.review+c.propose+c.missingDecision===c.planned&&c.noUsableEvidence===c.planned-2&&c.identityUnresolved===0&&
   (isPhone?c.propose===2&&c.review===0:c.propose===0&&c.review===(field==='facebook'||field==='instagram'?2:0));
 });
 if(!coverage)issues.push('field_coverage_regression');
 return {schemaVersion:1,scope:'synthetic-p1-regression-only',status:issues.length?'failed':'passed',
  checks:{caseInventory,caseChecks,acquisition,batchOracle,coverage},issues,
  syntheticCoverage:{requiredCases:names.length,requiredFields:fields.length,expectedBatchClinics:6,
   groups:Object.fromEntries(Object.entries(requiredCases).map(([group,cases])=>[group,{
    required:cases.length,passed:cases.filter(name=>individual.cases.some(c=>c.name===name&&c.pass===true&&allChecks(c.checks,individualChecks))).length}]))},
  fieldScope:{
   telefono1:'ordinary_contact_candidate',
   web:'editorial_candidate_only',facebook:'editorial_candidate_only',instagram:'editorial_candidate_only',
   nombre:'protected_review_only',zona:'protected_review_only',direccion:'protected_review_only',
   telefono2:'not_evaluated',whatsapp:'not_evaluated',provincia:'not_evaluated',location:'not_evaluated',
   schedule_v1:'not_evaluated',emergency_access:'blocked_separate_contract'
  },
  realPilot:{status:'not_authorized',recoveryRate:null,validDecisionPreservationRate:null,referenceSample:'not_evaluated',
   required:['independent_reference_and_anchors','private_source_grants','verified_private_environment','H-11','operator_approval']},
  publication:{status:'not_authorized',required:['H-11','real_writer_review','editorial_approval','public_surface_acceptance','issue_46_for_emergencies']}
 } as const;
}
