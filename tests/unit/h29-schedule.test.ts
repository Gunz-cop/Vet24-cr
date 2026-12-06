import test from 'node:test';
import assert from 'node:assert/strict';
import {emptySchedule,scheduleSchema,type ScheduleV1} from '../../src/lib/clinic-schema.ts';
import {evaluateScheduleV1} from '../../src/lib/schedule.ts';
import {previewAcceptedCandidates,reconcileSchedule,SCHEDULE_MAX_AGE_DAYS,type ScheduleObservation} from '../../scripts/clinics/schedule-candidate-review.ts';

// H29.3 — ordinary-hours reconciler. Synthetic observations only; no urgency semantics.
// 2026-12-05 12:00 UTC = 06:00 Saturday in Costa Rica (UTC-6, no DST).
const now=new Date('2026-12-05T12:00:00Z');
const t=(h:number,m=0)=>h*60+m;
const obs=(patch:Partial<ScheduleObservation>={}):ScheduleObservation=>({sourceId:'o1',observedAt:'2026-12-01T12:00:00Z',identity:'matched',...patch});
const base=(patch:Partial<ScheduleV1>={}):ScheduleV1=>scheduleSchema.parse({...emptySchedule(),...patch});
// Costa Rica local wall time -> UTC instant for the evaluator.
const cr=(iso:string)=>new Date(Date.parse(iso+'Z')+6*3600_000);
const state=(s:ScheduleV1,local:string)=>evaluateScheduleV1(s,cr(local)).state;

test('H29.3 an omitted or unknown day is never a closed day; only an explicit closed is',()=>{
 const review=reconcileSchedule('s',{current:base()},[obs({weekdays:[
  {day:1,kind:'open',intervals:[{start:t(8),end:t(17)}]},{day:2,kind:'unknown'},{day:0,kind:'closed'}]})],now);
 assert.equal(review.weekdays[1].reason,'schedule_review_required');
 assert.deepEqual(review.weekdays[1].candidates,[{kind:'open',intervals:[{start:480,end:1020}]}]);
 // Tuesday explicitly unknown, Wednesday-Saturday omitted: nothing is claimed.
 for(const d of [2,3,4,5,6])assert.deepEqual([review.weekdays[d].action,review.weekdays[d].reason,review.weekdays[d].candidates],['keep','no_usable_evidence',[]],'day '+d);
 assert.deepEqual(review.weekdays[0].candidates,[{kind:'closed'}]);
 assert.deepEqual(review.weekdays[2].current,{kind:'unknown'});
 // An unknown observation never conflicts with, or overrides, a known value.
 const known=base({days:[{kind:'closed'},{kind:'unknown'},{kind:'unknown'},{kind:'unknown'},{kind:'unknown'},{kind:'unknown'},{kind:'unknown'}]});
 const keep=reconcileSchedule('s',{current:known},[obs({weekdays:[{day:0,kind:'unknown'}]})],now);
 assert.deepEqual([keep.weekdays[0].action,keep.weekdays[0].reason],['keep','no_usable_evidence']);
 assert.deepEqual(keep.weekdays[0].current,{kind:'closed'});
});

test('H29.3 split shifts reopen after the pause, evaluated by the real schedule evaluator at the exact local minute',()=>{
 const review=reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:1,kind:'open',intervals:[{start:t(14),end:t(18)},{start:t(8),end:t(12)}]}]})],now);
 assert.deepEqual(review.weekdays[1].candidates,[{kind:'open',intervals:[{start:480,end:720},{start:840,end:1080}]}]);
 const preview=previewAcceptedCandidates(base(),review,{weekdays:[1]});
 for(const [local,expected] of [['2026-12-07T07:59','CLOSED'],['2026-12-07T08:00','OPEN'],['2026-12-07T11:59','OPEN'],['2026-12-07T12:30','CLOSED'],
  ['2026-12-07T13:59','CLOSED'],['2026-12-07T14:00','OPEN'],['2026-12-07T17:59','OPEN'],['2026-12-07T18:00','CLOSED'],['2026-12-07T21:01','CLOSED']] as const)
  assert.equal(state(preview,local),expected,local);
 // Adjacent intervals merge; overlaps are invalid, never silently merged.
 const merged=reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:1,kind:'open',intervals:[{start:t(8),end:t(12)},{start:t(12),end:t(16)}]}]})],now);
 assert.deepEqual(merged.weekdays[1].candidates,[{kind:'open',intervals:[{start:480,end:960}]}]);
 const overlap=reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:1,kind:'open',intervals:[{start:t(8),end:t(13)},{start:t(12),end:t(16)}]}]})],now);
 assert.equal(overlap.ignored.invalid,1);
 assert.equal(overlap.weekdays[1].reason,'no_usable_evidence');
});

test('H29.3 a midnight crossing opens the next day; a day mentioned only as spill-over is partial, not a claim',()=>{
 const full=reconcileSchedule('s',{current:base()},[obs({weekdays:[
  {day:5,kind:'open',intervals:[{start:t(22),end:t(2)}]},{day:6,kind:'open',intervals:[{start:t(8),end:t(18)}]}]})],now);
 assert.deepEqual(full.weekdays[5].candidates,[{kind:'open',intervals:[{start:1320,end:1440}]}]);
 assert.deepEqual(full.weekdays[6].candidates,[{kind:'open',intervals:[{start:0,end:120},{start:480,end:1080}]}]);
 const preview=previewAcceptedCandidates(base(),full,{weekdays:[5,6]});
 for(const [local,expected] of [['2026-12-04T21:59','CLOSED'],['2026-12-04T22:00','OPEN'],['2026-12-04T23:59','OPEN'],['2026-12-05T00:00','OPEN'],
  ['2026-12-05T01:59','OPEN'],['2026-12-05T02:00','CLOSED'],['2026-12-05T08:00','OPEN'],['2026-12-05T18:00','CLOSED']] as const)
  assert.equal(state(preview,local),expected,local);
 // Saturday is not mentioned by the source except through the crossing: no claim about the rest of Saturday.
 const spill=reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:5,kind:'open',intervals:[{start:t(22),end:t(2)}]}]})],now);
 assert.deepEqual([spill.weekdays[6].action,spill.weekdays[6].reason,spill.weekdays[6].candidates],['review','partial_day',[]]);
 // 22:00-00:00 closes at midnight and spills nothing; the whole day is 0..1440.
 const midnight=reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:1,kind:'open',intervals:[{start:t(22),end:0}]},{day:2,kind:'open',intervals:[{start:0,end:1440}]}]})],now);
 assert.deepEqual(midnight.weekdays[1].candidates,[{kind:'open',intervals:[{start:1320,end:1440}]}]);
 assert.deepEqual(midnight.weekdays[2].candidates,[{kind:'open',intervals:[{start:0,end:1440}]}]);
 assert.deepEqual([midnight.weekdays[2].reason,midnight.weekdays[3].reason],['schedule_review_required','no_usable_evidence']);
});

test('H29.3 holidays and temporary exceptions override one date, expire without touching the usual week, and respect Costa Rica time',()=>{
 const week=base({days:Array.from({length:7},(_,i)=>i===0?{kind:'closed' as const}:{kind:'open' as const,intervals:[{start:480,end:1020}]}) as ScheduleV1['days']});
 const review=reconcileSchedule('s',{current:week},[obs({exceptions:[
  {date:'2026-12-25',kind:'closed',reason:'holiday'},{date:'2026-12-24',kind:'open',intervals:[{start:t(8),end:t(12)}],reason:'temporary'},{date:'2026-12-28',kind:'appointment'}]})],now);
 assert.deepEqual(review.exceptions.map(e=>[e.date,e.decision.reason]),[['2026-12-24','schedule_review_required'],['2026-12-25','schedule_review_required'],['2026-12-28','schedule_review_required']]);
 const preview=previewAcceptedCandidates(week,review,{dates:['2026-12-24','2026-12-25','2026-12-28']});
 assert.equal(state(preview,'2026-12-25T10:00'),'CLOSED');
 assert.equal(state(preview,'2026-12-24T11:59'),'OPEN');
 assert.equal(state(preview,'2026-12-24T12:00'),'CLOSED');
 assert.equal(evaluateScheduleV1(preview,cr('2026-12-28T10:00')).state,'UNCONFIRMED');
 // The following week is unchanged.
 assert.equal(state(preview,'2027-01-01T10:00'),'OPEN');
 assert.deepEqual(preview.days,week.days);
 // A past baseline exception is flagged for removal; the weekly pattern is untouched.
 const past=base({exceptions:[{date:'2026-12-01',day:{kind:'closed'}},{date:'2026-12-10',day:{kind:'closed'}}]});
 const expired=reconcileSchedule('s',{current:past},[],now);
 assert.deepEqual(expired.exceptions.map(e=>[e.date,e.decision.action,e.decision.reason]),[['2026-12-01','review','expired_exception'],['2026-12-10','keep','no_usable_evidence']]);
 assert.deepEqual(expired.weekdays.map(d=>d.reason),Array(7).fill('no_usable_evidence'));
 // The civil date is Costa Rican: at 05:59 UTC it is still 23:59 of the previous day.
 const edge=base({exceptions:[{date:'2026-12-05',day:{kind:'closed'}}]});
 assert.equal(reconcileSchedule('s',{current:edge},[],new Date('2026-12-06T05:59:00Z')).exceptions[0].decision.reason,'no_usable_evidence');
 assert.equal(reconcileSchedule('s',{current:edge},[],new Date('2026-12-06T06:00:00Z')).exceptions[0].decision.reason,'expired_exception');
 // Past exception observations are ignored, not applied.
 const old=reconcileSchedule('s',{current:base()},[obs({exceptions:[{date:'2026-12-01',kind:'closed'}]})],now);
 assert.equal(old.ignored.pastException,1);
 assert.deepEqual(old.exceptions,[]);
});

test('H29.3 conflicts, protected corrections and retired claims are preserved, never silently resolved',()=>{
 const mon=(a:number,b:number):ScheduleObservation['weekdays']=>[{day:1,kind:'open',intervals:[{start:t(a),end:t(b)}]}];
 const conflict=reconcileSchedule('s',{current:base()},[obs({sourceId:'o1',weekdays:mon(8,17)}),obs({sourceId:'o2',weekdays:mon(9,18)})],now);
 assert.deepEqual([conflict.weekdays[1].action,conflict.weekdays[1].reason,conflict.weekdays[1].candidates.length],['review','conflict',2]);
 assert.throws(()=>previewAcceptedCandidates(base(),conflict,{weekdays:[1]}),/weekday_not_acceptable/);
 // Same claim from two sources is one candidate.
 const agree=reconcileSchedule('s',{current:base()},[obs({sourceId:'o1',weekdays:mon(8,17)}),obs({sourceId:'o2',weekdays:mon(8,17)})],now);
 assert.equal(agree.weekdays[1].candidates.length,1);
 const humanCorrected=base({days:[{kind:'unknown'},{kind:'open',intervals:[{start:t(10),end:t(16)}]},{kind:'unknown'},{kind:'unknown'},{kind:'unknown'},{kind:'unknown'},{kind:'unknown'}]});
 const prot=reconcileSchedule('s',{current:humanCorrected,protectedDays:[1]},[obs({weekdays:mon(8,17)})],now);
 assert.deepEqual([prot.weekdays[1].action,prot.weekdays[1].reason],['review','protected_decision']);
 assert.deepEqual(prot.weekdays[1].current,{kind:'open',intervals:[{start:600,end:960}]});
 assert.throws(()=>previewAcceptedCandidates(humanCorrected,prot,{weekdays:[1]}),/weekday_not_acceptable/);
 const protAgree=reconcileSchedule('s',{current:humanCorrected,protectedDays:[1]},[obs({weekdays:mon(10,16)})],now);
 assert.deepEqual([protAgree.weekdays[1].action,protAgree.weekdays[1].reason],['keep','agrees']);
 // A retired claim does not come back; another claim for the same day still can.
 const retired=reconcileSchedule('s',{current:base(),retiredDays:{1:[{kind:'open',intervals:[{start:t(8),end:t(17)}]}]}},[obs({weekdays:mon(8,17)})],now);
 assert.deepEqual([retired.weekdays[1].action,retired.weekdays[1].reason,retired.weekdays[1].candidates],['keep','retired_value',[]]);
 assert.equal(reconcileSchedule('s',{current:base(),retiredDays:{1:[{kind:'closed'}]}},[obs({weekdays:mon(8,17)})],now).weekdays[1].reason,'schedule_review_required');
 const retiredDate=reconcileSchedule('s',{current:base(),retiredDates:{'2026-12-25':[{kind:'closed'}]}},[obs({exceptions:[{date:'2026-12-25',kind:'closed'}]})],now);
 assert.equal(retiredDate.exceptions[0].decision.reason,'retired_value');
 // Preview never selects anything by default and does not mutate the baseline.
 // H34 (H33-08): the review must belong to that baseline (`prot` was computed on humanCorrected;
 // `agree` on base(), so it is refused over humanCorrected even with nothing selected).
 const preview=previewAcceptedCandidates(humanCorrected,prot,{});
 assert.deepEqual(preview,humanCorrected);
 assert.throws(()=>previewAcceptedCandidates(humanCorrected,agree,{}),/baseline_mismatch/);
});

test('H29.3 stale, future, bounded-window, foreign-timezone and unresolved observations contribute nothing',()=>{
 const mon:ScheduleObservation['weekdays']=[{day:1,kind:'open',intervals:[{start:t(8),end:t(17)}]}];
 const stale=obs({observedAt:new Date(now.getTime()-SCHEDULE_MAX_AGE_DAYS*86_400_000).toISOString(),weekdays:mon});
 const almost=obs({observedAt:new Date(now.getTime()-SCHEDULE_MAX_AGE_DAYS*86_400_000+1000).toISOString(),weekdays:mon});
 assert.equal(reconcileSchedule('s',{current:base()},[stale],now).ignored.stale,1);
 assert.equal(reconcileSchedule('s',{current:base()},[almost],now).weekdays[1].reason,'schedule_review_required');
 const future=reconcileSchedule('s',{current:base()},[obs({observedAt:'2026-12-06T00:00:00Z',weekdays:mon})],now);
 assert.equal(future.ignored.future,1);
 // A weekly pattern valid only until a date is a temporary regime, not the usual week.
 const bounded=reconcileSchedule('s',{current:base()},[obs({weekdays:mon,window:{until:'2026-12-31'}})],now);
 assert.deepEqual([bounded.weekdays[1].reason,bounded.ignored.temporaryWindow],['no_usable_evidence',1]);
 assert.equal(reconcileSchedule('s',{current:base()},[obs({weekdays:mon,window:{until:'2026-12-04'}})],now).ignored.stale,1);
 assert.equal(reconcileSchedule('s',{current:base()},[obs({weekdays:mon,window:{from:'2026-12-06'}})],now).ignored.future,1);
 assert.equal(reconcileSchedule('s',{current:base()},[obs({weekdays:mon,timeZone:'UTC'})],now).ignored.invalid,1);
 assert.equal(reconcileSchedule('s',{current:base()},[obs({weekdays:mon,window:{from:'2026-13-01'}})],now).ignored.invalid,1);
 for(const bad of [{day:7},{day:-1},{day:1.5}])
  assert.equal(reconcileSchedule('s',{current:base()},[obs({weekdays:[{...bad,kind:'closed'}]})],now).ignored.invalid,1,JSON.stringify(bad));
 assert.equal(reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:1,kind:'open',intervals:[{start:600,end:600}]}]})],now).ignored.invalid,1);
 assert.equal(reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:1,kind:'closed',intervals:[{start:1,end:2}]}]})],now).ignored.invalid,1);
 assert.equal(reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:1,kind:'closed'},{day:1,kind:'open',intervals:[{start:1,end:2}]}]})],now).ignored.invalid,1);
 // One unresolved contributor poisons every decision; nothing is proposed.
 const poisoned=reconcileSchedule('s',{current:base()},[obs({weekdays:mon}),obs({sourceId:'o2',identity:'other_branch',weekdays:mon})],now);
 assert.deepEqual(new Set(poisoned.weekdays.map(d=>d.reason)),new Set(['identity_unresolved']));
 assert.equal(poisoned.weekdays.every(d=>d.action==='review'&&d.candidates.length===0),true);
 assert.throws(()=>reconcileSchedule('s',{current:base()},[],new Date(NaN)),/invalid_clock/);
});

test('H29.3 a 24/7 commercial schedule states ordinary hours only and never derives emergency availability',()=>{
 const all=obs({weekdays:Array.from({length:7},(_,day)=>({day,kind:'open' as const,intervals:[{start:0,end:1440}]}))});
 const review=reconcileSchedule('s',{current:base()},[all],now);
 assert.equal(review.ordinaryHoursOnly,true);
 assert.equal(review.emergencyAccess,'not_derived');
 assert.equal(review.weekdays.every(d=>d.reason==='schedule_review_required'&&d.action==='review'),true);
 const text=JSON.stringify(review);
 for(const forbidden of ['emergencias24h','emergency_tier','emergency_verified','overnight','walkin','presencial','urgenc'])assert.equal(text.includes(forbidden),false,forbidden);
 // Previewing 24/7 changes opening hours only; the schema has no place for urgency semantics.
 const preview=previewAcceptedCandidates(base(),review,{weekdays:[0,1,2,3,4,5,6]});
 assert.equal(state(preview,'2026-12-06T03:00'),'OPEN');
 assert.deepEqual(Object.keys(preview).sort(),['days','exceptions','timeZone','version']);
 // No action in any decision is a proposal.
 assert.equal(JSON.stringify(review).includes('"propose"'),false);
});

test('H29.3 exception budget and preview guards hold the schema limits',()=>{
 const full=base({exceptions:Array.from({length:59},(_,i)=>({date:new Date(Date.parse('2027-01-01T00:00:00Z')+i*86_400_000).toISOString().slice(0,10),day:{kind:'closed' as const}}))});
 const review=reconcileSchedule('s',{current:full},[obs({exceptions:[{date:'2026-12-20',kind:'closed'},{date:'2026-12-21',kind:'closed'}]})],now);
 const added=review.exceptions.filter(e=>e.decision.current===null&&e.decision.reason==='exception_budget');
 assert.equal(added.length,2);
 assert.throws(()=>previewAcceptedCandidates(full,review,{dates:['2026-12-20']}),/date_not_acceptable/);
 assert.throws(()=>previewAcceptedCandidates(full,review,{dates:['2030-01-01']}),/date_not_acceptable/);
 assert.throws(()=>previewAcceptedCandidates(full,review,{weekdays:[9]}),/weekday_not_acceptable/);
});
