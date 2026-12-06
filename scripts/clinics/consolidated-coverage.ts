import type {BatchClinic} from './simulate-clinic-batch.ts';
import type {SimulationResult,SimulationRunStatus} from './simulate-clinic.ts';

/** H29.1 — consolidated, versioned coverage of every reviewable field.
 *
 * Counts only, with explicit denominators. It measures how many planned
 * decisions produced a candidate for an editor, not whether any candidate is
 * true: no value is verified here (`verifiedFacts` and `realPrecision` are
 * `not_evaluated`, never zero and never a rate). Abstentions are reported
 * separately and are never counted as recovery. The report contains fixed field
 * names, fixed reason codes and integers only: no slugs, values, URLs, hosts or
 * identifiers. It is additive: the legacy `coverage` block is untouched. */
// Schema 2 (H34, H33-02a): negative findings without a candidate get their own outcome.
export const CONSOLIDATED_COVERAGE_SCHEMA=2;
export const consolidatedFields=['telefono1','telefono2','whatsapp','web','facebook','instagram','nombre','zona','direccion','provincia','ubicacion','horario','horarioExcepciones'] as const;
export type ConsolidatedField=typeof consolidatedFields[number];
const fieldUnit:Record<ConsolidatedField,'clinic'|'weekday'|'date'>={
 telefono1:'clinic',telefono2:'clinic',whatsapp:'clinic',web:'clinic',facebook:'clinic',instagram:'clinic',nombre:'clinic',zona:'clinic',
 direccion:'clinic',provincia:'clinic',ubicacion:'clinic',horario:'weekday',horarioExcepciones:'date'
};
// Fixed vocabulary; any other reason is counted as `other`, never echoed.
export const abstentionReasons=['no_usable_evidence','identity_unresolved','run_interrupted','retired_value','out_of_territory','partial_day','expired_exception','exception_budget','other'] as const;
type AbstentionReason=typeof abstentionReasons[number];
/** The run found that the CURRENT value is retired or a shortener: there is no candidate,
 * but an editor must act. It is neither recovery nor an abstention. */
export const negativeFindingReasons=['retired_link','shortener_review_required'] as const;
type NegativeFindingReason=typeof negativeFindingReasons[number];

export type FieldCoverageRow={
 unit:'clinic'|'weekday'|'date';
 /** Decision slots in scope (clinics, weekdays or dates), planned or not. */
 universe:number;
 planned:number;notPlanned:number;
 /** Planned but the engine produced no decision at all (an error, never an abstention). */
 missingDecision:number;
 /** Mutually exclusive outcomes of the planned, decided slots. */
 outcomes:{
  /** At least one candidate offered to an editor (excludes the four below). */
  candidates:number;
  /** The source repeats the current value: corroboration, not recovery. */
  agreements:number;
  /** Several candidates disagree; none is preferred. */
  conflicts:number;
  /** A candidate differs from a protected human decision. */
  protectedDecisions:number;
  /** No candidate offered, for a stated reason. */
  abstentions:number;
  /** No candidate, but negative evidence about the current value that needs an editor. */
  negativeFindings:number;
 };
 abstentionReasons:Record<AbstentionReason,number>;
 negativeFindingReasons:Record<NegativeFindingReason,number>;
 /** A phone change proposal (only telefono1 can ever be proposed). */
 proposals:number;
 /** candidates / planned, or null when nothing was planned. Not a precision. */
 candidateRate:{numerator:number;denominator:number;ratio:number|null};
 abstentionRate:{numerator:number;denominator:number;ratio:number|null};
};
export type ConsolidatedCoverage={
 schemaVersion:typeof CONSOLIDATED_COVERAGE_SCHEMA;
 scope:'candidate_only';
 clinicCount:number;
 runStatus:SimulationRunStatus|null;
 fields:Record<ConsolidatedField,FieldCoverageRow>;
 /** Sum over the fields whose unit is `clinic` only; other units keep their own denominators. */
 clinicFieldTotals:{planned:number;candidates:number;abstentions:number;negativeFindings:number;agreements:number;conflicts:number;protectedDecisions:number;missingDecision:number};
 clinicsWithAnyCandidate:number;
 verifiedFacts:'not_evaluated';
 realPrecision:'not_evaluated';
};
type Slot={action:'keep'|'review'|'propose';reason:string;candidateCount:number};
const slot=(d:{action:'keep'|'review'|'propose';reason:string;candidates:readonly unknown[]}|undefined):Slot|undefined=>
 d?{action:d.action,reason:d.reason,candidateCount:d.candidates.length}:undefined;

function planned(input:BatchClinic,field:ConsolidatedField):boolean{
 switch(field){
  case 'telefono1':return true;
  case 'telefono2':case 'whatsapp':return input.currentAdditionalContacts?.[field]!==undefined;
  case 'web':return input.currentWeb!==undefined;
  case 'facebook':case 'instagram':return input.currentSocials?.[field]!==undefined;
  case 'ubicacion':return input.currentLocation!==undefined;
  case 'nombre':case 'zona':case 'direccion':case 'provincia':return input.currentIdentity?.[field]!==undefined;
  default:return false;
 }
}
function slots(result:SimulationResult,field:ConsolidatedField):Slot[]|undefined{
 switch(field){
  case 'telefono1':return [slot(result.phone)!];
  case 'telefono2':case 'whatsapp':{const s=slot(result.additionalContactReviews?.[field]);return s&&[s];}
  case 'web':{const s=slot(result.websiteReview);return s&&[s];}
  case 'facebook':case 'instagram':{const s=slot(result.socialReviews[field]);return s&&[s];}
  case 'ubicacion':{const s=slot(result.locationReview);return s&&[s];}
  case 'nombre':case 'zona':case 'direccion':case 'provincia':{const s=slot(result.identityReviews[field]);return s&&[s];}
  default:return undefined;
 }
}
const emptyRow=(unit:FieldCoverageRow['unit']):FieldCoverageRow=>({
 unit,universe:0,planned:0,notPlanned:0,missingDecision:0,
 outcomes:{candidates:0,agreements:0,conflicts:0,protectedDecisions:0,abstentions:0,negativeFindings:0},
 abstentionReasons:Object.fromEntries(abstentionReasons.map(r=>[r,0])) as Record<AbstentionReason,number>,
 negativeFindingReasons:Object.fromEntries(negativeFindingReasons.map(r=>[r,0])) as Record<NegativeFindingReason,number>,
 proposals:0,
 candidateRate:{numerator:0,denominator:0,ratio:null},abstentionRate:{numerator:0,denominator:0,ratio:null}
});
function classify(row:FieldCoverageRow,s:Slot):void{
 row.planned++;
 if(s.action==='propose')row.proposals++;
 if(s.reason==='agrees')row.outcomes.agreements++;
 else if(s.reason==='conflict')row.outcomes.conflicts++;
 else if(s.reason==='protected_decision')row.outcomes.protectedDecisions++;
 else if(s.candidateCount>0)row.outcomes.candidates++;
 else if((negativeFindingReasons as readonly string[]).includes(s.reason)){
  row.outcomes.negativeFindings++;row.negativeFindingReasons[s.reason as NegativeFindingReason]++;
 }
 else{
  row.outcomes.abstentions++;
  row.abstentionReasons[(abstentionReasons as readonly string[]).includes(s.reason)?s.reason as AbstentionReason:'other']++;
 }
}
const rate=(numerator:number,denominator:number)=>({numerator,denominator,ratio:denominator?Math.round(numerator/denominator*10000)/10000:null});

/** Weekday slots are planned only with an explicit baseline. */
export function consolidateCoverage(inputs:readonly BatchClinic[],results:readonly SimulationResult[]):ConsolidatedCoverage{
 if(inputs.length!==results.length||inputs.some((x,i)=>x.target!==results[i].slug))throw Error('batch_result_mismatch');
 const fields=Object.fromEntries(consolidatedFields.map(f=>[f,emptyRow(fieldUnit[f])])) as Record<ConsolidatedField,FieldCoverageRow>;
 const runStatus=results.find(r=>r.runStatus)?.runStatus??null;
 const outcome=(s:Slot):Slot=>runStatus?{action:'keep',reason:'run_interrupted',candidateCount:0}:s;
 let clinicsWithAnyCandidate=0;
 for(const [i,input] of inputs.entries()){
  let any=false;
  for(const field of consolidatedFields){
   const row=fields[field];
   if(field==='horario'||field==='horarioExcepciones'){
    const review=results[i].scheduleReview;
    if(review&&!input.currentSchedule)throw Error('unplanned_field_decision');
    const decisions=!review?[]:field==='horario'?review.weekdays:review.exceptions.map(e=>e.decision);
    // Weekday slots are always 7 per clinic: planned when a review exists, otherwise not planned.
    // Exception dates exist only where the reconciler produced a decision, so all of them are planned.
    row.universe+=field==='horario'?7:decisions.length;
    if(field==='horario'){
     const missing=7-decisions.length;
     if(input.currentSchedule){row.planned+=missing;row.missingDecision+=missing;}
     else row.notPlanned+=7;
    }
    for(const d of decisions){
     const s=outcome({action:d.action,reason:d.reason,candidateCount:d.candidates.length});
     classify(row,s);if(s.candidateCount>0&&!['agrees','conflict','protected_decision'].includes(s.reason))any=true;
    }
    continue;
   }
   row.universe++;
   const found=slots(results[i],field);
   if(!planned(input,field)){
    if(found)throw Error('unplanned_field_decision');
    row.notPlanned++;continue;
   }
   if(!found){row.planned++;row.missingDecision++;continue;}
   for(const decision of found){
    const s=outcome(decision);
    classify(row,s);
    if(s.candidateCount>0&&!['agrees','conflict','protected_decision'].includes(s.reason))any=true;
   }
  }
  if(any)clinicsWithAnyCandidate++;
 }
 const sum=(pick:(r:FieldCoverageRow)=>number)=>consolidatedFields.filter(f=>fieldUnit[f]==='clinic').reduce((n,f)=>n+pick(fields[f]),0);
 for(const f of consolidatedFields){
  const row=fields[f];
  // Invariant: planned slots are fully partitioned; anything else is a bug.
  const parts=row.missingDecision+Object.values(row.outcomes).reduce((a,b)=>a+b,0);
  if(row.planned!==parts||row.planned+row.notPlanned!==row.universe||(f!=='telefono1'&&row.proposals!==0)||
   Object.values(row.abstentionReasons).reduce((a,b)=>a+b,0)!==row.outcomes.abstentions||
   Object.values(row.negativeFindingReasons).reduce((a,b)=>a+b,0)!==row.outcomes.negativeFindings||
   row.universe!==(row.unit==='clinic'?inputs.length:row.unit==='weekday'?inputs.length*7:row.planned))throw Error('coverage_invariant');
  row.candidateRate=rate(row.outcomes.candidates,row.planned);
  row.abstentionRate=rate(row.outcomes.abstentions,row.planned);
 }
 return {schemaVersion:CONSOLIDATED_COVERAGE_SCHEMA,scope:'candidate_only',clinicCount:inputs.length,runStatus,fields,
  clinicFieldTotals:{planned:sum(r=>r.planned),candidates:sum(r=>r.outcomes.candidates),abstentions:sum(r=>r.outcomes.abstentions),negativeFindings:sum(r=>r.outcomes.negativeFindings),
   agreements:sum(r=>r.outcomes.agreements),conflicts:sum(r=>r.outcomes.conflicts),protectedDecisions:sum(r=>r.outcomes.protectedDecisions),
   missingDecision:sum(r=>r.missingDecision)},
  clinicsWithAnyCandidate,verifiedFacts:'not_evaluated',realPrecision:'not_evaluated'};
}
