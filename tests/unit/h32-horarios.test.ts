import test from 'node:test';
import assert from 'node:assert/strict';
import {emptySchedule,scheduleSchema} from '../../src/lib/clinic-schema.ts';
import {simulateClinic,applyRunAbstention} from '../../scripts/clinics/simulate-clinic.ts';
import {previewAcceptedCandidates,type ScheduleBaseline} from '../../scripts/clinics/schedule-candidate-review.ts';
import {anchor,other,now} from './h31-fixture.ts';

const url='https://sede.example.org/horario';
const ordinary=(dayOfWeek:string,opens:string,closes:string,extra:Record<string,unknown>={})=>
 ({'@type':'OpeningHoursSpecification',dayOfWeek,opens,closes,...extra});
const dated=(date:string,opens:string,closes:string,until=date)=>
 ({'@type':'OpeningHoursSpecification',opens,closes,validFrom:date,validThrough:until});
const entity=(branch=anchor)=>({'@type':'VeterinaryCare',name:branch.name,telephone:branch.phones[0],
 address:{addressLocality:branch.zone,streetAddress:branch.address},url});
const base=()=>scheduleSchema.parse(emptySchedule());
async function run(documents:readonly unknown[],baseline:ScheduleBaseline={current:base()},reuse:'public_fact'|'candidate_only'='public_fact'){
 const requests=documents.map((_,i)=>({id:'s'+i,provenanceId:'p'+i,url:url+'-'+i,reuse}));
 return simulateClinic({target:anchor.slug,catalog:[anchor,other],currentPhone:{current:anchor.phones[0]},
  currentSchedule:baseline,now,requests,allowedUrls:new Set(requests.map(r=>r.url))},
  async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(documents[requests.findIndex(r=>r.url===u)]))}));
}

test('H32 adquisición de turnos partidos, cierre explícito y días desconocidos',async()=>{
 const out=(await run([{...entity(),openingHoursSpecification:[
  ordinary('Monday','08:00','12:00'),ordinary('https://schema.org/Monday','14:00','18:00'),
  ordinary('Tuesday','00:00','00:00')]}])).scheduleReview!;
 assert.deepEqual(out.weekdays[1].candidates,[{kind:'open',intervals:[{start:480,end:720},{start:840,end:1080}]}]);
 assert.deepEqual(out.weekdays[2].candidates,[{kind:'closed'}]);
 assert.equal(out.weekdays[3].reason,'no_usable_evidence');
 assert.equal(out.emergencyAccess,'not_derived');
});

test('H32 un turno nocturno se revisa en dos días y se abstiene si falta el segundo',async()=>{
 const friday=ordinary('Friday','22:00','02:00'),saturday=ordinary('Saturday','10:00','17:00');
 const complete=(await run([{...entity(),openingHoursSpecification:[friday,saturday]}])).scheduleReview!;
 assert.deepEqual(complete.weekdays[6].candidates,[{kind:'open',intervals:[{start:0,end:120},{start:600,end:1020}]}]);
 assert.throws(()=>previewAcceptedCandidates(base(),complete,{weekdays:[5]}),/overnight_incomplete/);
 assert.equal(previewAcceptedCandidates(base(),complete,{weekdays:[5,6]}).days[5].kind,'open');
 const partial=(await run([{...entity(),openingHoursSpecification:[friday]}])).scheduleReview!;
 assert.deepEqual(partial.weekdays.slice(5).map(d=>[d.reason,d.candidates.length]),[['partial_day',0],['partial_day',0]]);
});

test('H32 vigencia semanal, excepciones únicas por fecha y retiros explícitos',async()=>{
 const hours=ordinary('Monday','08:00','12:00');
 const temporary=ordinary('Tuesday','14:00','18:00',{validFrom:'2026-11-29',validThrough:'2026-12-01'});
 const holidays=[dated('2026-12-01','00:00','00:00'),dated('2026-11-28','08:00','12:00')];
 const baseline={current:base(),retiredDays:{1:[{kind:'open' as const,intervals:[{start:480,end:720}]}]}};
 const out=(await run([
  {...entity(),openingHoursSpecification:[hours],specialOpeningHoursSpecification:holidays},
  {...entity(),openingHoursSpecification:[temporary]}
 ],baseline)).scheduleReview!;
 assert.equal(out.weekdays[1].reason,'retired_value');
 assert.equal(out.weekdays[2].reason,'no_usable_evidence');
 assert.equal(out.ignored.temporaryWindow,1);
 assert.equal(out.ignored.pastException,1);
 assert.deepEqual(out.exceptions.map(e=>[e.date,e.decision.candidates]),[['2026-12-01',[{kind:'closed'}]]]);
});

test('H32 contradicción determinista, identidad independiente y abstención tras interrupción',async()=>{
 const a={...entity(),openingHoursSpecification:[ordinary('Monday','08:00','12:00')]};
 const b={...entity(),openingHoursSpecification:[ordinary('Monday','14:00','18:00')]};
 const out=await run([a,b]),reverse=await run([b,a]);
 assert.equal(out.scheduleReview!.weekdays[1].reason,'conflict');
 assert.deepEqual(out.scheduleReview,reverse.scheduleReview);
 const foreign=await run([{...entity(other),openingHoursSpecification:a.openingHoursSpecification}]);
 assert.equal(foreign.scheduleReview!.weekdays[1].reason,'no_usable_evidence');
 const unlicensed=await run([a],{current:base()},'candidate_only');
 assert.equal(unlicensed.scheduleReview!.weekdays[1].reason,'no_usable_evidence');
 // Phone + unique address can identify a node for acquisition, but the
 // schedule path requires sufficient non-phone anchors in the same entity.
 const dependent=await run([{...a,name:undefined,address:{streetAddress:anchor.address}}]);
 assert.equal(dependent.sources[0].code,'available');
 assert.equal(dependent.scheduleReview!.weekdays[1].reason,'no_usable_evidence');
 const interrupted=applyRunAbstention(out,{transportStalled:true});
 assert.equal(interrupted.scheduleReview!.weekdays[1].reason,'run_interrupted');
 assert.equal(interrupted.scheduleReview!.weekdays[1].candidates.length,0);
});
