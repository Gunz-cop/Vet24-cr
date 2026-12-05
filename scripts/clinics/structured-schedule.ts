import {isCivilDate,type ObservedDay,type ObservedException,type ObservedInterval,type ObservedWeekday,type ScheduleObservation} from './schedule-candidate-review.ts';

const dayNames=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const record=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const list=(value:unknown)=>value===undefined?[]:Array.isArray(value)?value:[value];
const time=(value:unknown,end=false)=>{
 if(end&&value==='24:00')return 1440;
 if(typeof value!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))return null;
 return Number(value.slice(0,2))*60+Number(value.slice(3));
};
type Spec={days:unknown[];from?:string;until?:string;interval:ObservedInterval|null};

function parseSpecs(raw:unknown):Spec[]|null{
 const values=list(raw);
 if(values.length>64)return null;
 const specs:Spec[]=[];
 for(const v of values){
  if(!record(v)||!['OpeningHoursSpecification','https://schema.org/OpeningHoursSpecification','http://schema.org/OpeningHoursSpecification'].includes(v['@type'] as string))return null;
  const from=v.validFrom,until=v.validThrough;
  if((from!==undefined&&!isCivilDate(from))||(until!==undefined&&!isCivilDate(until))||(from&&until&&from>until))return null;
  const start=time(v.opens),end=time(v.closes,true);
  if(start===null||end===null||(start===end&&start!==0))return null;
  specs.push({days:list(v.dayOfWeek),from,until,interval:start===end?null:{start,end}} as Spec);
 }
 return specs;
}

function day(specs:readonly Spec[]):ObservedDay|null{
 const intervals=specs.flatMap(s=>s.interval?[s.interval]:[]);
 if(!intervals.length)return {kind:'closed'};
 if(intervals.length!==specs.length||intervals.length>8)return null;
 return {kind:'open',intervals};
}

/** Synthetic structured subset. Only inline specs on the matched entity.
 * 00:00–00:00 is explicit closure. 23:59 is literal on input, 24:00
 * explicitly denotes midnight. Omitted days are unknown. */
export function extractStructuredSchedule(entity:Record<string,unknown>,sourceId:string,observedAt:string):ScheduleObservation[]{
 const weekly=parseSpecs(entity.openingHoursSpecification),special=parseSpecs(entity.specialOpeningHoursSpecification);
 const base={sourceId,observedAt,identity:'matched' as const};
 const out:ScheduleObservation[]=[];
 if(weekly?.length){
  const byDay=new Map<number,Spec[]>();
  for(const spec of weekly){
   if(!spec.days.length||spec.days.length>7)return [];
   if(spec.from!==weekly[0].from||spec.until!==weekly[0].until)return [];
   const seen=new Set<number>();
   for(const name of spec.days){
    const index=typeof name==='string'?dayNames.indexOf(name.replace(/^https?:\/\/schema\.org\//,'')):-1;
    if(index<0||seen.has(index))return [];
    seen.add(index);
    byDay.set(index,[...(byDay.get(index)??[]),spec]);
   }
  }
  const weekdays:ObservedWeekday[]=[];
  for(const [index,specs] of byDay){
   const observed=day(specs);
   if(!observed)return [];
   weekdays.push({...observed,day:index});
  }
  out.push({...base,weekdays,window:{from:weekly[0].from,until:weekly[0].until}});
 }
 if(special?.length){
  const byDate=new Map<string,Spec[]>();
  for(const spec of special){
   if(!spec.from||spec.from!==spec.until||spec.days.length)return out;
   byDate.set(spec.from,[...(byDate.get(spec.from)??[]),spec]);
  }
  const exceptions:ObservedException[]=[];
  for(const [date,specs] of byDate){
   const observed=day(specs);
   if(!observed)return out;
   exceptions.push({...observed,date});
  }
  out.push({...base,exceptions});
 }
 return out;
}
