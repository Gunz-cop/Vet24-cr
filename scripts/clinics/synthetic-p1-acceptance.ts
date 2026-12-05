import {isDeepStrictEqual} from 'node:util';
import type {summarizeSyntheticSimulation} from './synthetic-simulation.ts';
import type {summarizeSyntheticBatch} from './synthetic-batch.ts';

type Individual=ReturnType<typeof summarizeSyntheticSimulation>;
type Batch=ReturnType<typeof summarizeSyntheticBatch>;

// Frozen development suite at H28.2c; extends H27.5 (CI #200). Changes to this contract
// require deliberate review, not automatic derivation from engine output.
export const requiredCases={
 contact:['branch_contact','no_website','retired_contact','contradictory_contacts','self_corroborating_phone'],
 acquisition:['inaccessible','candidate_only','cross_page_claim','duplicate_matching_entities'],
 branchIdentity:['other_branch','shared_brand_only','mixed_branch_graph','identity_other_branch'],
 social:['social_agrees_and_new','social_conflict','social_retired','social_insufficient_identity'],
 website:['website_new','website_source_not_designated','website_retired_host','website_redirect','website_self_anchor'],
 identityFields:['identity_name_change','identity_address_change','identity_address_self_anchor','identity_zone_conflict'],
 auditRegressions:['audit_social_retired_alias','audit_web_retired_alias','audit_identity_retired_case','audit_phone_partial_conflict','audit_phone_duplicate_conflict','audit_phone_unresolved_claim']
} as const;
const names=Object.values(requiredCases).flat();
const individualChecks=['transport','acquisition','identity','reconciliation','social','website','identityFields'] as const;
const batchChecks=['plan','calls','acquisition','isolatedContacts','isolatedLinks','coverage'] as const;
const fields=['telefono1','web','facebook','instagram','nombre','zona','direccion'] as const;
const count=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const allChecks=(value:Record<string,boolean>,keys:readonly string[])=>
 Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)&&value[k]===true);

// Hand-authored independent semantic contract, not generated from scenarios
// or their expected objects. Tuple: phone decision, social candidate count,
// ordered social decisions, web decision, ordered identity decisions, source
// concern codes (only non-null, with source index). Empty means absent.
// No raw contact, URL, identity text or source identifier belongs here.
type Semantic=readonly [string,number,string,string,string,string];
const frozenDecisions={
 branch_contact:['propose/single_candidate/1',1,'','','',''],
 no_website:['keep/no_usable_evidence/0',0,'','','',''],
 other_branch:['keep/no_usable_evidence/0',0,'','','',''],
 inaccessible:['keep/no_usable_evidence/0',0,'','','',''],
 retired_contact:['keep/retired_value/0',1,'','','',''],
 contradictory_contacts:['review/conflict/2',2,'','','',''],
 shared_brand_only:['keep/no_usable_evidence/0',0,'','','',''],
 mixed_branch_graph:['propose/single_candidate/1',1,'','','',''],
 candidate_only:['keep/no_usable_evidence/0',0,'','','',''],
 self_corroborating_phone:['review/identity_unresolved/0',0,'','','',''],
 cross_page_claim:['keep/no_usable_evidence/0',0,'','','',''],
 duplicate_matching_entities:['keep/no_usable_evidence/0',0,'','','','0:conflict'],
 social_agrees_and_new:['keep/agrees/1',2,'facebook:keep/agrees/1,instagram:review/profile_review_required/1','','',''],
 social_conflict:['keep/agrees/1',2,'facebook:review/conflict/2','','',''],
 social_retired:['keep/agrees/1',1,'facebook:keep/retired_value/0','','',''],
 social_insufficient_identity:['keep/no_usable_evidence/0',1,'facebook:review/identity_unresolved/0','','',''],
 website_new:['keep/agrees/1',0,'','review/website_review_required/1','',''],
 website_source_not_designated:['keep/agrees/1',0,'','keep/no_usable_evidence/0','',''],
 website_retired_host:['keep/agrees/1',0,'','keep/retired_value/0','',''],
 website_redirect:['keep/no_usable_evidence/0',0,'','keep/no_usable_evidence/0','',''],
 website_self_anchor:['keep/no_usable_evidence/0',0,'','review/identity_unresolved/0','',''],
 identity_name_change:['keep/agrees/1',1,'','','direccion:keep/agrees/1,nombre:review/protected_decision/1,zona:keep/agrees/1',''],
 identity_address_change:['keep/agrees/1',1,'','','direccion:review/protected_decision/1',''],
 identity_address_self_anchor:['keep/agrees/1',0,'','','direccion:review/identity_unresolved/0',''],
 identity_other_branch:['keep/no_usable_evidence/0',0,'','','nombre:keep/no_usable_evidence/0',''],
 identity_zone_conflict:['keep/agrees/1',2,'','','zona:review/conflict/2',''],
 audit_social_retired_alias:['keep/agrees/1',1,'facebook:keep/retired_value/0','','',''],
 audit_web_retired_alias:['keep/agrees/1',0,'','keep/retired_value/0','',''],
 audit_identity_retired_case:['keep/agrees/1',1,'','','direccion:keep/retired_value/0',''],
 audit_phone_partial_conflict:['review/conflict/1',1,'','','','0:conflict'],
 audit_phone_duplicate_conflict:['review/conflict/1',1,'','','','1:conflict'],
 audit_phone_unresolved_claim:['review/identity_unresolved/0',1,'','','','1:unresolved']
} as const satisfies Record<typeof names[number],Semantic>;
type Decision={action:string;reason:string;candidateCount:number};
const decisionCode=(d:Decision)=>[d.action,d.reason,d.candidateCount].join('/');
const fieldCodes=(reviews:Record<string,Decision>)=>Object.entries(reviews).sort(([a],[b])=>a<b?-1:a>b?1:0)
 .map(([field,d])=>field+':'+decisionCode(d)).join(',');
function semanticMatch(c:Individual['cases'][number]):boolean{
 if(!Object.hasOwn(frozenDecisions,c.name)||c.targetPhoneConcerns.length!==c.sourceCodes.length)return false;
 const expected=frozenDecisions[c.name as keyof typeof frozenDecisions];
 const actual:Semantic=[decisionCode({action:c.phoneAction,reason:c.phoneReason,candidateCount:c.phoneCandidateCount}),
  c.socialCandidateCount,fieldCodes(c.socialReviews),c.websiteReview?decisionCode(c.websiteReview):'',
  fieldCodes(c.identityReviews),c.targetPhoneConcerns.flatMap((v,i)=>v===null?[]:[i+':'+v]).join(',')];
 return isDeepStrictEqual(actual,expected);
}

/** Evaluate only trusted in-process, minimized synthetic reports. This is
 * a regression gate, not validation/authentication of external artifacts.
 * Nothing in the output authorizes real acquisition or publication. */
export function evaluateSyntheticP1(individual:Individual,batch:Batch){
 const issues:string[]=[];
 const caseNames=individual.cases.map(c=>c.name);
 const caseInventory=individual.scope==='synthetic-simulation-only'&&individual.schemaVersion===6&&
  individual.caseCount===names.length&&caseNames.length===names.length&&new Set(caseNames).size===names.length&&
  names.every(n=>caseNames.includes(n));
 if(!caseInventory)issues.push('case_inventory_changed');
 const caseChecks=individual.passed===names.length&&individual.cases.every(c=>c.pass===true&&allChecks(c.checks,individualChecks));
 if(!caseChecks)issues.push('individual_oracle_failed');
 const m=individual.metrics;
 const acquisition=m.requestedSources===37&&m.transportCalls===36&&m.unexpectedCalls===0&&m.acceptedTarget===26&&
  m.falseMatch===0&&m.acceptedUnknown===0&&m.withheldTarget===4&&m.withheldOtherBranch===2&&m.withheldUnknown===5&&
  m.acceptedTarget+m.falseMatch+m.acceptedUnknown+m.withheldTarget+m.withheldOtherBranch+m.withheldUnknown===m.requestedSources;
 if(!acquisition)issues.push('acquisition_regression');
 const semantics=caseInventory&&individual.cases.every(semanticMatch);
 if(!semantics)issues.push('case_semantics_changed');
 const decisionTotals=isDeepStrictEqual(m.phone,{keep:25,propose:2,review:5})&&m.noUsableEvidence===11&&
  isDeepStrictEqual(m.socialReviews,{keep:3,review:3})&&isDeepStrictEqual(m.websiteReviews,{keep:4,review:2})&&
  isDeepStrictEqual(m.identityReviews,{keep:4,review:4});
 if(!decisionTotals)issues.push('decision_totals_changed');
 const batchOracle=batch.pass===true&&allChecks(batch.checks,batchChecks)&&batch.clinicCount===6&&batch.clinics.length===6&&
  batch.requestedSources===5&&batch.transportCalls===4&&
  batch.clinics.every((c,i)=>c.caseIndex===i+1&&count(c.calls))&&batch.clinics.reduce((sum,c)=>sum+c.calls,0)===batch.transportCalls&&
  // H28.3: the clean frozen batch carries neither an interrupted-run status nor cross-branch link warnings.
  batch.runStatus===null&&batch.clinics.every(c=>c.runStatus===null&&c.linkWarnings.length===0);
 if(!batchOracle)issues.push('batch_oracle_failed');
 const batchSemantics=isDeepStrictEqual(batch.clinics.map(c=>[c.calls,c.codes,c.identities,c.phoneAction,c.phoneReason]),[
  [1,['rate_limited'],[null],'keep','no_usable_evidence'],[0,['rate_limited'],[null],'keep','no_usable_evidence'],
  [1,['available'],['matched'],'propose','single_candidate'],[1,['identity_unresolved'],[null],'keep','no_usable_evidence'],
  [1,['available'],['matched'],'propose','single_candidate'],[0,[],[],'keep','no_usable_evidence']]);
 if(!batchSemantics)issues.push('batch_semantics_changed');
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
 return {schemaVersion:2,scope:'synthetic-p1-regression-only',status:issues.length?'failed':'passed',
  checks:{caseInventory,caseChecks,acquisition,semantics,decisionTotals,batchOracle,batchSemantics,coverage},issues,
  syntheticCoverage:{requiredCases:names.length,requiredFields:fields.length,expectedBatchClinics:6,
   groups:Object.fromEntries(Object.entries(requiredCases).map(([group,cases])=>[group,{
    required:cases.length,passed:cases.filter(name=>individual.cases.some(c=>c.name===name&&c.pass===true&&allChecks(c.checks,individualChecks)&&semanticMatch(c))).length}]))},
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
