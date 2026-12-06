import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {daySchema,scheduleSchema,type ScheduleDay,type ScheduleV1} from '../../src/lib/clinic-schema.ts';

/** H29.3 — pure, synthetic reconciler for ORDINARY opening hours (schedule_v1).
 *
 * Out of scope on purpose: emergency or urgency availability. Issue #46 owns
 * that specification; a 24/7 commercial schedule says nothing about in-person
 * emergency care, so this module never derives or touches any emergency field
 * (`emergencyAccess` is the constant 'not_derived'). Observations are typed,
 * branch-scoped input from a trusted caller; nothing is fetched or extracted.
 *
 * Semantics preserved from schedule_v1: an omitted or `unknown` day is NOT a
 * closed day; `closed` and `appointment` need explicit statements; an exception
 * overrides one date and expires without changing the usual week; dates and
 * "today" are America/Costa_Rica civil dates (UTC-6, no daylight saving).
 * Every difference is an editorial `review`: no decision here is a `propose`,
 * a confirmed fact or a publication. Caller-protected days and previously
 * retired claims are preserved and never silently restored. */
export type ObservedInterval={start:number;end:number};
// end <= start crosses midnight (e.g. 22:00-02:00), except the whole-day 0..1440.
export type ObservedDay={kind:'unknown'|'closed'|'appointment'|'open';intervals?:readonly ObservedInterval[]};
export type ObservedWeekday=ObservedDay&{day:number};
export type ObservedException=ObservedDay&{date:string;reason?:'holiday'|'temporary'|'other'};
export type ScheduleObservation={
 sourceId:string;observedAt:string;timeZone?:string;
 identity:'matched'|'unresolved'|'other_branch';
 weekdays?:readonly ObservedWeekday[];exceptions?:readonly ObservedException[];
 // Civil-date validity window (inclusive) in Costa Rica time.
 window?:{from?:string;until?:string};
};
export type ScheduleBaseline={
 current:ScheduleV1;
 // Weekdays 0-6 or dates whose current value is a protected human decision.
 protectedDays?:readonly number[];protectedDates?:readonly string[];
 retiredDays?:Readonly<Partial<Record<number,readonly ScheduleDay[]>>>;
 retiredDates?:Readonly<Record<string,readonly ScheduleDay[]>>;
};
export type DayReason='no_usable_evidence'|'agrees'|'conflict'|'protected_decision'|'schedule_review_required'|'retired_value'|'identity_unresolved'|'partial_day'|'expired_exception'|'exception_budget'|'run_interrupted';
export type DayDecision={action:'keep'|'review';reason:DayReason;current:ScheduleDay|null;candidates:ScheduleDay[]};
export type ScheduleReview={
 weekdays:DayDecision[];
 exceptions:{date:string;decision:DayDecision}[];
 ignored:{invalid:number;stale:number;future:number;temporaryWindow:number;pastException:number};
 overnightPairs?:readonly (readonly [number,number])[];
 /** H34 (H33-08): SHA-256 of the normalized schedule this review was computed against. */
 baselineDigest:string;
 scope:'candidate_only';ordinaryHoursOnly:true;emergencyAccess:'not_derived';
};
export const SCHEDULE_MAX_AGE_DAYS=180;
const DAY=86_400_000;
const ABSOLUTE_TIME=/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const crDate=(t:number)=>new Date(t-6*3600_000).toISOString().slice(0,10);
export const isCivilDate=(v:unknown):v is string=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const at=Date.parse(v+'T00:00:00Z');
 return Number.isFinite(at)&&new Date(at).toISOString().slice(0,10)===v;
};

/** Normalize one observed day to a schedule_v1 day; null when not representable.
 * Overlaps are invalid (never silently merged away); adjacent intervals merge. */
function toDay(day:ObservedDay,spill:readonly ObservedInterval[]=[]):ScheduleDay|null{
 if(day.kind!=='open')return day.intervals?.length||spill.length?null:daySchema.safeParse({kind:day.kind}).data??null;
 const parsed=daySchema.safeParse({kind:'open',intervals:[...(day.intervals??[]).flatMap(i=>
  i.end>i.start?[{start:i.start,end:i.end}]:i.end<i.start?[{start:i.start,end:1440}]:[]),...spill]});
 return parsed.success?parsed.data:null;
}
// Spill-over onto the next weekday from intervals that cross midnight.
const crossing=(d:ObservedDay)=>d.kind==='open'?(d.intervals??[]).filter(i=>i.end<i.start&&i.end>0).map(i=>({start:0,end:i.end})):[];
const wellFormed=(d:ObservedDay)=>d.kind==='open'
 ?Array.isArray(d.intervals)&&d.intervals.length>0&&d.intervals.length<=8&&d.intervals.every(i=>Number.isInteger(i.start)&&Number.isInteger(i.end)&&
   i.start>=0&&i.start<=1439&&i.end>=0&&i.end<=1440&&!(i.start===i.end))
 :!d.intervals?.length;

type Claim={day:ScheduleDay;sourceId:string};
type Prepared={weekly:Map<number,Claim[]>;partial:Set<number>;pairs:Set<number>;dated:Map<string,Claim[]>;ignored:ScheduleReview['ignored'];allMatched:boolean};
function prepare(observations:readonly ScheduleObservation[],now:Date):Prepared{
 const t=now.getTime(),today=crDate(t);
 const out:Prepared={weekly:new Map(),partial:new Set(),pairs:new Set(),dated:new Map(),ignored:{invalid:0,stale:0,future:0,temporaryWindow:0,pastException:0},allMatched:true};
 const weeklyClaims=new Map<number,Claim[]>(),datedClaims=new Map<string,Claim[]>();
 for(const o of observations){
  const at=Date.parse(o.observedAt);
  if(o.identity!=='matched'){out.allMatched=false;continue;}
  if(!Number.isFinite(at)||!ABSOLUTE_TIME.test(o.observedAt)||!isCivilDate(o.observedAt.slice(0,10))||
   (o.timeZone!==undefined&&o.timeZone!=='America/Costa_Rica')||
   (o.window?.from!==undefined&&!isCivilDate(o.window.from))||(o.window?.until!==undefined&&!isCivilDate(o.window.until))||
   (o.window?.from&&o.window.until&&o.window.from>o.window.until)){out.ignored.invalid++;continue;}
  if(at>t){out.ignored.future++;continue;}
  if(t-at>=SCHEDULE_MAX_AGE_DAYS*DAY){out.ignored.stale++;continue;}
  const from=o.window?.from,until=o.window?.until;
  if(until!==undefined&&until<today){out.ignored.stale++;continue;}
  if(from!==undefined&&from>today){out.ignored.future++;continue;}
  // A bounded weekly pattern is a temporary regime, not the usual week: it
  // would need explicit dated exceptions, so it is excluded from weekly claims.
  const temporary=until!==undefined;
  const claims=new Map<number,ScheduleDay>(),spills=new Map<number,ObservedInterval[]>(),explicit=new Set<number>();
  let bad=false;
  for(const w of o.weekdays??[]){
   if(!Number.isInteger(w.day)||w.day<0||w.day>6||explicit.has(w.day)||!wellFormed(w)){bad=true;break;}
   explicit.add(w.day);
   if(w.kind==='unknown')continue;
   const out=crossing(w);
   if(out.length)spills.set((w.day+1)%7,[...(spills.get((w.day+1)%7)??[]),...out]);
   const day=toDay(w);
   if(!day){bad=true;break;}
   claims.set(w.day,day);
  }
  if(bad){out.ignored.invalid++;continue;}
  // Combine each explicit open day with spill-over from the previous day.
  for(const [d,day] of [...claims]){
   const spill=spills.get(d)??[];
   if(!spill.length)continue;
   const base=(o.weekdays??[]).find(w=>w.day===d)!;
   const merged=toDay(base,spill);
   if(!merged||day.kind!=='open'){bad=true;break;}
   claims.set(d,merged);
  }
  if(bad){out.ignored.invalid++;continue;}
  const partial=new Set<number>();
  // Spill-over onto a day this source did not describe as open (absent or explicitly unknown) is only a partial claim.
  for(const d of spills.keys())if(!claims.has(d)){
   partial.add(d);
   // A truncated first day alone would lose a known open interval.
   partial.add((d+6)%7);
  }
  if(!temporary){
   for(const [d,day] of claims)weeklyClaims.set(d,[...(weeklyClaims.get(d)??[]),{day,sourceId:o.sourceId}]);
   for(const d of partial)out.partial.add(d);
   for(const d of spills.keys())if(claims.has(d))out.pairs.add(d);
  }else if(claims.size)out.ignored.temporaryWindow++;
  for(const e of o.exceptions??[]){
   if(!isCivilDate(e.date)||!wellFormed(e)||e.kind==='unknown'||(e.kind==='open'&&e.intervals!.some(i=>i.end<i.start&&i.end>0))){out.ignored.invalid++;continue;}
   if(e.date<today){out.ignored.pastException++;continue;}
   if((from&&e.date<from)||(until&&e.date>until))continue;
   const day=toDay(e);
   if(!day){out.ignored.invalid++;continue;}
   datedClaims.set(e.date,[...(datedClaims.get(e.date)??[]),{day,sourceId:o.sourceId}]);
  }
 }
 const distinct=(list:readonly Claim[])=>{
  const reps:Claim[]=[];
  for(const c of list)if(!reps.some(r=>isDeepStrictEqual(r.day,c.day)))reps.push(c);
  return reps.sort((a,b)=>{
   const left=JSON.stringify(a.day),right=JSON.stringify(b.day);
   return left<right?-1:left>right?1:0;
  });
 };
 // Keep every distinct claim so a conflict stays visible; identical claims merge.
 for(const [d,list] of weeklyClaims)out.weekly.set(d,distinct(list));
 for(const [date,list] of datedClaims)out.dated.set(date,distinct(list));
 return out;
}

/** H34 (H33-07): a retired value is compared in its schedule_v1 normal form (sorted,
 * adjacent intervals merged), as claims are; an unparseable retired value is kept as written. */
const normalizedDay=(day:unknown)=>{const parsed=daySchema.safeParse(day);return parsed.success?parsed.data:day;};
/** Digest of the normalized schedule a review is bound to. */
export const scheduleBaselineDigest=(schedule:ScheduleV1)=>createHash('sha256').update('vet24:schedule-baseline:v1\0')
 .update(JSON.stringify(scheduleSchema.parse(schedule))).digest('hex');

function decide(current:ScheduleDay|null,claims:readonly Claim[]|undefined,protectedValue:boolean,retired:readonly ScheduleDay[]|undefined,partial:boolean,identityOk:boolean):DayDecision{
 const d=(action:DayDecision['action'],reason:DayReason,candidates:ScheduleDay[]=[]):DayDecision=>({action,reason,current,candidates});
 if(!identityOk)return d('review','identity_unresolved');
 const retiredNormal=(retired??[]).map(normalizedDay);
 const live=(claims??[]).filter(c=>!retiredNormal.some(r=>isDeepStrictEqual(r,c.day)));
 if(claims?.length&&!live.length)return d('keep','retired_value');
 if(!live.length)return partial?d('review','partial_day'):d('keep','no_usable_evidence');
 // Another source's spill-over covers part of this day: never offer a whole-day value that omits it.
 if(partial)return d('review','partial_day');
 if(live.length>1)return d('review','conflict',live.map(c=>c.day));
 const [claim]=live;
 if(current&&isDeepStrictEqual(current,claim.day))return d('keep','agrees',[claim.day]);
 return d('review',protectedValue?'protected_decision':'schedule_review_required',[claim.day]);
}

export function reconcileSchedule(target:string,baseline:ScheduleBaseline,observations:readonly ScheduleObservation[],now:Date):ScheduleReview{
 void target;
 if(!Number.isFinite(now.getTime()))throw Error('invalid_clock');
 const current=scheduleSchema.parse(baseline.current);
 const prep=prepare(observations,now);
 const today=crDate(now.getTime());
 const weekdays=[0,1,2,3,4,5,6].map(i=>decide(current.days[i],prep.weekly.get(i),baseline.protectedDays?.includes(i)??false,baseline.retiredDays?.[i],prep.partial.has(i),prep.allMatched));
 const dates=new Set<string>([...current.exceptions.map(e=>e.date),...(prep.dated.keys())]);
 const exceptions=[...dates].sort().map(date=>{
  const existing=current.exceptions.find(e=>e.date===date)?.day??null;
  if(existing&&date<today&&!prep.dated.has(date))
   return {date,decision:{action:'review' as const,reason:'expired_exception' as const,current:existing,candidates:[]}};
  return {date,decision:decide(existing,prep.dated.get(date),baseline.protectedDates?.includes(date)??false,baseline.retiredDates?.[date],false,prep.allMatched)};
 });
 const newDates=exceptions.filter(e=>e.decision.current===null&&e.decision.candidates.length).length;
 if(current.exceptions.length+newDates>60)
  for(const e of exceptions)if(e.decision.current===null&&e.decision.candidates.length)e.decision={action:'review',reason:'exception_budget',current:null,candidates:[]};
 return {weekdays,exceptions,ignored:prep.ignored,
  ...(prep.pairs.size?{overnightPairs:[...prep.pairs].sort().map(d=>[(d+6)%7,d] as const)}:{}),baselineDigest:scheduleBaselineDigest(current),scope:'candidate_only',ordinaryHoursOnly:true,emergencyAccess:'not_derived'};
}

/** Editorial preview only: apply explicitly chosen candidates to a copy of the
 * baseline and validate it with the real schema. Nothing is selected by default,
 * conflicts and protected decisions can never be applied, and the result is not
 * a publication, a confirmation, or an emergency statement.
 * H34 (H33-08): the review must have been computed against this exact baseline;
 * a review of another (older or newer) baseline is refused, never applied over it. */
export function previewAcceptedCandidates(baseline:ScheduleV1,review:ScheduleReview,accept:{weekdays?:readonly number[];dates?:readonly string[]}):ScheduleV1{
 const next=structuredClone(scheduleSchema.parse(baseline));
 if(typeof review.baselineDigest!=='string'||review.baselineDigest!==scheduleBaselineDigest(next))throw Error('baseline_mismatch');
 const selected=new Set(accept.weekdays);
 for(const [first,second] of review.overnightPairs??[]){
  if((selected.has(first)&&!selected.has(second)&&review.weekdays[second].reason!=='agrees')||
     (selected.has(second)&&!selected.has(first)&&review.weekdays[first].reason!=='agrees'))throw Error('overnight_incomplete');
 }
 for(const i of selected){
  const d=review.weekdays[i];
  if(!d||d.action!=='review'||d.reason!=='schedule_review_required'||d.candidates.length!==1)throw Error('weekday_not_acceptable');
  if(!isDeepStrictEqual(d.current,next.days[i]))throw Error('baseline_mismatch');
  next.days[i]=d.candidates[0];
 }
 for(const date of accept.dates??[]){
  const e=review.exceptions.find(x=>x.date===date);
  if(!e||e.decision.action!=='review'||e.decision.reason!=='schedule_review_required'||e.decision.candidates.length!==1)throw Error('date_not_acceptable');
  if(!isDeepStrictEqual(e.decision.current,next.exceptions.find(x=>x.date===date)?.day??null))throw Error('baseline_mismatch');
  next.exceptions=[...next.exceptions.filter(x=>x.date!==date),{date,day:e.decision.candidates[0]}];
 }
 return scheduleSchema.parse(next);
}
