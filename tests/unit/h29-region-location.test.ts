import test from 'node:test';
import assert from 'node:assert/strict';
import {acquireSource,type SourceTransport} from '../../scripts/clinics/acquire-source.ts';
import {simulateClinic,type SimulationInput} from '../../scripts/clinics/simulate-clinic.ts';
import {COSTA_RICA_REVIEW_BOX,PROVINCES,insideCostaRicaReviewBox,provinceName,canonicalFieldValue} from '../../scripts/clinics/field-values.ts';
import {extractGeoPoint,isGoogleSourceHost,locationFactValue,near,reconcileLocation,LOCATION_TOLERANCE_DEG} from '../../scripts/clinics/location-candidate-review.ts';
import {locationFactValueSchema} from '../../src/lib/clinic-evidence.ts';
import {readFileSync} from 'node:fs';
import type {BranchAnchor} from '../../scripts/clinics/branch-identity.ts';

// H29.2 — explicit provincia and location candidates. Fully synthetic.
const now=new Date('2026-12-05T12:00:00Z');
const a:BranchAnchor={slug:'h292-a',name:'Veterinaria H292 A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://h292.example.org/a']};
const b:BranchAnchor={slug:'h292-b',name:'Veterinaria H292 B',zone:'Zona B',address:'Calle B',phones:['2222-1112'],branchUrls:['https://h292.example.org/b']};
const url=a.branchUrls[0];
const entity=(patch:Record<string,unknown>={},region?:string)=>({'@type':'VeterinaryCare',name:a.name,url,telephone:'2222-1111',
 address:{addressLocality:a.zone,streetAddress:a.address,...(region===undefined?{}:{addressRegion:region})},...patch});
const input=(patch:Partial<SimulationInput>={}):SimulationInput=>({target:a.slug,catalog:[a,b],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],allowedUrls:new Set([url]),currentPhone:{current:'2222-1111'},now,...patch});
const transport=(body:unknown):SourceTransport=>async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body))});
const geo=(lat:unknown,lng:unknown,type='GeoCoordinates')=>({'@type':type,latitude:lat,longitude:lng});
const SJ={lat:9.9341,lng:-84.0877};

test('H29.2 the province list matches the published provinces and only exact names qualify',()=>{
 // zones.ts imports extension-less modules, so read the published list as text.
 const zones=readFileSync(new URL('../../src/lib/zones.ts',import.meta.url),'utf8');
 const block=zones.slice(zones.indexOf('publishedProvinces'),zones.indexOf('] as const'));
 assert.deepEqual([...PROVINCES],[...block.matchAll(/nombre: "([^"]+)"/g)].map(m=>m[1]));
 for(const [raw,expected] of [['San José','San José'],['SAN JOSE','San José'],['  limón ','Limón'],['Limon','Limón'],['Guanacaste','Guanacaste']] as const)assert.equal(provinceName(raw),expected,raw);
 for(const raw of ['SJ','San José, Costa Rica','Provincia de San José','Heredia / Alajuela','Costa Rica','Heredia-Alajuela','','Zona A',undefined,null,42])assert.equal(provinceName(raw),null,String(raw));
 assert.equal(canonicalFieldValue('provincia','san jose'),'San José');
 assert.equal(canonicalFieldValue('provincia','Heredia / Alajuela'),null);
});

test('H29.2 an explicit addressRegion becomes a protected review candidate, accent and case aside',async()=>{
 const base={currentIdentity:{provincia:{current:'San José'}}};
 const same=await simulateClinic(input(base),transport(entity({},'SAN JOSE')));
 assert.deepEqual(same.identityReviews.provincia,{current:'San José',action:'keep',reason:'agrees',candidates:['San José'],scope:'candidate_only'});
 const change=await simulateClinic(input({currentIdentity:{provincia:{current:'Alajuela'}}}),transport(entity({},'Heredia')));
 assert.deepEqual(change.identityReviews.provincia,{current:'Alajuela',action:'review',reason:'protected_decision',candidates:['Heredia'],scope:'candidate_only'});
 // The compound legacy value is preserved verbatim and never rewritten.
 const compound=await simulateClinic(input({currentIdentity:{provincia:{current:'Heredia / Alajuela'}}}),transport(entity({},'Heredia')));
 assert.equal(compound.identityReviews.provincia?.current,'Heredia / Alajuela');
 assert.equal(compound.identityReviews.provincia?.action,'review');
 // A retired province is not restored, in any notation.
 const retired=await simulateClinic(input({currentIdentity:{provincia:{current:'San José',retiredValues:['Limón']}}}),transport(entity({},'limon')));
 assert.deepEqual(retired.identityReviews.provincia,{current:'San José',action:'keep',reason:'retired_value',candidates:[],scope:'candidate_only'});
});

test('H29.2 a province is never inferred from a zone, phone prefix, domain or brand, nor accepted in a non-province shape',async()=>{
 const base={currentIdentity:{provincia:{current:''}}};
 const hints={'@type':'VeterinaryCare',name:a.name,url:'https://sanjose.example.org/a',telephone:'2222-1111',address:{addressLocality:'San José',streetAddress:a.address}};
 const catalog=[{...a,branchUrls:['https://sanjose.example.org/a']},b];
 const req={requests:[{id:'s1',url:'https://sanjose.example.org/a',provenanceId:'p1',reuse:'public_fact' as const}],allowedUrls:new Set(['https://sanjose.example.org/a']),catalog};
 const inferred=await simulateClinic(input({...base,...req}),transport(hints));
 assert.equal(inferred.sources[0].code,'available');
 assert.deepEqual(inferred.identityReviews.provincia,{current:'',action:'keep',reason:'no_usable_evidence',candidates:[],scope:'candidate_only'});
 for(const raw of ['SJ','San José, Costa Rica','Heredia / Alajuela','Costa Rica','Provincia']){
  const r=await simulateClinic(input(base),transport(entity({},raw)));
  assert.equal(r.identityReviews.provincia?.reason,'no_usable_evidence',raw);
 }
 // The region is only a candidate: with nothing else it cannot identify the branch.
 const regionOnly=await simulateClinic(input(base),transport({'@type':'VeterinaryCare',name:a.name,address:{addressRegion:'Heredia'}}));
 assert.equal(regionOnly.sources[0].code,'identity_unresolved');
 assert.equal(regionOnly.identityReviews.provincia?.reason,'no_usable_evidence');
 // A page about another branch, or retrieved without public_fact permission, never contributes.
 const other=await simulateClinic(input(base),transport({...entity({},'Heredia'),name:b.name,telephone:'2222-1112',address:{addressLocality:b.zone,streetAddress:b.address,addressRegion:'Heredia'}}));
 assert.notEqual(other.identityReviews.provincia?.reason,'protected_decision');
 const candidateOnly=await simulateClinic(input({...base,requests:[{id:'s1',url,provenanceId:'p1',reuse:'candidate_only'}]}),transport(entity({},'Heredia')));
 assert.deepEqual(candidateOnly.identityReviews.provincia?.candidates,[]);
 // Two sources naming different provinces: conflict, review.
 const second='https://h292.example.org/contacto';
 const two=await simulateClinic(input({...base,requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'},{id:'s2',url:second,provenanceId:'p2',reuse:'public_fact'}],allowedUrls:new Set([url,second])}),
  async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(entity({},u===url?'Heredia':'Cartago')))}));
 assert.deepEqual([two.identityReviews.provincia?.action,two.identityReviews.provincia?.reason,two.identityReviews.provincia?.candidates],['review','conflict',['Heredia','Cartago']]);
});

test('H29.2 only a typed, finite, in-range GeoCoordinates node is a point; (0,0) and ambiguity are rejected',()=>{
 assert.deepEqual(extractGeoPoint(geo(9.9341,-84.0877)),SJ);
 assert.deepEqual(extractGeoPoint(geo('9.9341','-84.0877','https://schema.org/GeoCoordinates')),SJ);
 assert.deepEqual(extractGeoPoint(geo(9.93410049,-84.08770049)),SJ,'rounded to six decimals');
 for(const bad of [geo(0,0),geo(91,0.5),geo(9.9,181),geo('abc',1),geo(null,1),geo(9.9,undefined),geo('9.9;1',-84),geo(9.9,-84,'Place'),
  {latitude:9.9,longitude:-84.1},[geo(9.9,-84.1),geo(9.8,-84.2)],'9.9,-84.1',null,undefined,geo(Number.NaN,-84),geo(Infinity,-84)])
  assert.equal(extractGeoPoint(bad),null,JSON.stringify(bad));
 assert.equal(isGoogleSourceHost('www.google.com'),true);
 assert.equal(isGoogleSourceHost('maps.google.co.cr'),true);
 assert.equal(isGoogleSourceHost('goo.gl'),true);
 assert.equal(isGoogleSourceHost('g.page'),true);
 assert.equal(isGoogleSourceHost('notgoogle.com'),false);
 assert.equal(isGoogleSourceHost('google.example.org'),false);
});

test('H29.2 coordinates respect the evidence contract, the territorial review box and the tolerance',async()=>{
 const review=async(lat:unknown,lng:unknown,current:SimulationInput['currentLocation']={current:null},more:Record<string,unknown>={})=>
  (await simulateClinic(input({currentLocation:current}),transport({...entity(),geo:geo(lat,lng),...more}))).locationReview!;
 // Unset baseline: candidate for review, shaped as the evidence schema requires, source official_site only.
 const first=await review(9.9341,-84.0877);
 assert.deepEqual([first.action,first.reason,first.candidates,first.current],['review','location_review_required',[SJ],null]);
 assert.equal(locationFactValueSchema.safeParse(locationFactValue(first.candidates[0])).success,true);
 assert.equal(first.locationSource,'official_site');
 // The engine can only name official_site; human-only sources are rejected by the schema when forged.
 for(const forged of ['clinic_confirmed','operator_pin','google_places','brave'])
  assert.notEqual(locationFactValue(SJ).location_source as string,forged);
 assert.equal(locationFactValueSchema.safeParse({...SJ,location_source:'google_places'}).success,false);
 // (0,0) as baseline is "no value", not a location.
 assert.equal((await review(9.9341,-84.0877,{current:{lat:0,lng:0}})).reason,'location_review_required');
 // Agreement within tolerance preserves the exact baseline; a larger drift is a protected review.
 const near1={lat:SJ.lat+LOCATION_TOLERANCE_DEG/2,lng:SJ.lng};
 const agree=await review(near1.lat,near1.lng,{current:SJ});
 assert.deepEqual([agree.action,agree.reason,agree.current],['keep','agrees',SJ]);
 const drift=await review(SJ.lat+0.01,SJ.lng,{current:SJ});
 assert.deepEqual([drift.action,drift.reason,drift.current],['review','protected_decision',SJ]);
 assert.equal(near(SJ,{lat:SJ.lat+LOCATION_TOLERANCE_DEG,lng:SJ.lng}),true);
 assert.equal(near(SJ,{lat:SJ.lat+LOCATION_TOLERANCE_DEG*1.01,lng:SJ.lng}),false);
 // Out of the territorial review box (including swapped coordinates) is excluded, never a candidate.
 for(const [lat,lng] of [[25.76,-80.19],[-84.0877,9.9341],[40.4,-3.7],[0.0001,0.0001]]){
  const r=await review(lat,lng);
  assert.deepEqual([r.action,r.reason,r.candidates],['keep','out_of_territory',[]],lat+','+lng);
 }
 assert.equal(insideCostaRicaReviewBox(COSTA_RICA_REVIEW_BOX.minLat,COSTA_RICA_REVIEW_BOX.minLng),true);
 assert.equal(insideCostaRicaReviewBox(COSTA_RICA_REVIEW_BOX.maxLat+0.001,-84),false);
 // No geo node, or geo on a node that is not the matched branch entity: nothing.
 const none=(await simulateClinic(input({currentLocation:{current:SJ}}),transport(entity()))).locationReview!;
 assert.deepEqual([none.action,none.reason,none.candidates],['keep','no_usable_evidence',[]]);
 const foreign=await review(9.9,-84.1,{current:null},{name:b.name,telephone:'2222-1112',address:{addressLocality:b.zone,streetAddress:b.address},url:b.branchUrls[0]});
 assert.equal(foreign.candidates.length,0);
 // Baseline is not mutated and location is only planned when a baseline is supplied.
 const frozen=Object.freeze({current:Object.freeze({...SJ}),retired:Object.freeze([Object.freeze({lat:1,lng:1})])});
 await simulateClinic(input({currentLocation:frozen}),transport({...entity(),geo:geo(9.9,-84.1)}));
 assert.equal((await simulateClinic(input(),transport({...entity(),geo:geo(9.9,-84.1)}))).locationReview,undefined);
});

test('H29.2 retired coordinates are not restored, and independent sources that disagree become a conflict',async()=>{
 const retiredPoint={lat:9.9,lng:-84.1};
 const retired=(await simulateClinic(input({currentLocation:{current:SJ,retired:[{lat:9.9001,lng:-84.1001}]}}),transport({...entity(),geo:geo(retiredPoint.lat,retiredPoint.lng)}))).locationReview!;
 assert.deepEqual([retired.action,retired.reason,retired.candidates,retired.current],['keep','retired_value',[],SJ]);
 const second='https://h292.example.org/contacto';
 const point=(u:string)=>u===url?geo(9.9,-84.1):geo(10.1,-84.2);
 const two=(await simulateClinic(input({currentLocation:{current:SJ},requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'},{id:'s2',url:second,provenanceId:'p2',reuse:'public_fact'}],allowedUrls:new Set([url,second])}),
  async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify({...entity(),geo:point(u)}))}))).locationReview!;
 assert.deepEqual([two.action,two.reason,two.candidates],['review','conflict',[{lat:9.9,lng:-84.1},{lat:10.1,lng:-84.2}]]);
 // Two sources agreeing within tolerance are one candidate, not a conflict.
 const same=(await simulateClinic(input({currentLocation:{current:null},requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'},{id:'s2',url:second,provenanceId:'p2',reuse:'public_fact'}],allowedUrls:new Set([url,second])}),
  async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify({...entity(),geo:u===url?geo(9.9,-84.1):geo(9.9002,-84.1002)}))}))).locationReview!;
 assert.deepEqual([same.reason,same.candidates.length],['location_review_required',1]);
 // An unresolved contributing source poisons the decision.
 const poisoned=reconcileLocation(a.slug,{current:SJ},[{sourceId:'x',lat:9.9,lng:-84.1}],{catalog:[a,b],bySource:new Map()});
 assert.deepEqual([poisoned.action,poisoned.reason,poisoned.candidates],['review','identity_unresolved',[]]);
});

test('H29.2 coordinates from a Google property are never captured, even from a matched entity',async()=>{
 const g='https://www.google.com/maps/place/h292';
 const catalog=[{...a,branchUrls:[g]},b];
 const captured:{n:number}={n:0};
 const result=await acquireSource({id:'s1',url:g,provenanceId:'p1',reuse:'public_fact'},a.slug,catalog,new Set([g]),transport({...entity({url:g}),geo:geo(9.9,-84.1)}),now,
  undefined,undefined,undefined,undefined,{transportStalled:false},{accept:()=>{captured.n++;}});
 assert.equal(result.code,'available');
 assert.equal(captured.n,0);
 const ok=await acquireSource({id:'s1',url,provenanceId:'p1',reuse:'public_fact'},a.slug,[a,b],new Set([url]),transport({...entity(),geo:geo(9.9,-84.1)}),now,
  undefined,undefined,undefined,undefined,{transportStalled:false},{accept:()=>{captured.n++;}});
 assert.equal(ok.code,'available');
 assert.equal(captured.n,1);
});
