import test from 'node:test';
import assert from 'node:assert/strict';
import {extractAdditionalContacts,reconcileAdditionalContact} from '../../scripts/clinics/additional-contact-review.ts';
import {runAdditionalContactSimulation} from '../../scripts/clinics/synthetic-additional-contacts.ts';
import type {BranchAnchor,SourceIdentity} from '../../scripts/clinics/branch-identity.ts';
const point=(contactType:string,telephone:unknown)=>({'@type':'ContactPoint',contactType,telephone});
const a:BranchAnchor={slug:'fixture-a',name:'A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://fixture.example/a']};
const b:BranchAnchor={slug:'fixture-b',name:'B',zone:'Zona B',address:'Calle B',phones:['2222-1111'],branchUrls:['https://fixture.example/b']};
test('H28.1 explicit inline contact roles, bounded and canonicalized; generic and emergency roles ignored',()=>{
 assert.deepEqual(extractAdditionalContacts([point('WhatsApp','+506 8888 1111'),point('whatsapp','8888-1111'),point('teléfono secundario','2222-3333'),point('mobile','8888-2222'),point('emergency WhatsApp','8888-3333'),point('WhatsApp','https://wa.me/50688881111'),{'@id':'remote',contactType:'WhatsApp',telephone:'8888-4444'},point('WhatsApp','bad\u0000value')]),[{field:'whatsapp',value:'8888-1111'},{field:'telefono2',value:'2222-3333'}]);
 assert.deepEqual(extractAdditionalContacts(Array(17).fill(point('WhatsApp','8888-1111'))),[]);
});
test('H28.1 each contributing source needs non-phone identity, duplicates cannot bypass it',()=>{
 const candidate={sourceId:'s1',field:'whatsapp' as const,value:'8888-1111'};
 const bySource=new Map<string,SourceIdentity>([['s1',{name:a.name,address:a.address}],['s2',{address:a.address,phones:a.phones}]]);
 assert.equal(reconcileAdditionalContact('whatsapp',a.slug,{current:''},[candidate],{catalog:[a,b],bySource}).reason,'contact_review_required');
 assert.deepEqual(reconcileAdditionalContact('whatsapp',a.slug,{current:''},[candidate,{...candidate,sourceId:'s2'}],{catalog:[a,b],bySource}),{current:'',action:'review',reason:'identity_unresolved',candidates:[],scope:'candidate_only'});
 assert.equal(reconcileAdditionalContact('telefono2',a.slug,{current:''},[candidate],{catalog:[a,b],bySource}).reason,'no_usable_evidence');
});
test('H28.1 protected decisions and retirements are field-specific',()=>{
 const candidate={sourceId:'s1',field:'telefono2' as const,value:'2222-3333'},identity={catalog:[a,b],bySource:new Map([['s1',{name:a.name,address:a.address}]])};
 assert.equal(reconcileAdditionalContact('telefono2',a.slug,{current:'',protectedDecision:true},[candidate],identity).reason,'protected_decision');
 assert.equal(reconcileAdditionalContact('telefono2',a.slug,{current:'',retiredValues:['2222 3333']},[candidate],identity).reason,'retired_value');
});
test('H28.1 integrated additional-contact cases are deterministic, exact and minimized',async()=>{
 const a=await runAdditionalContactSimulation(),b=await runAdditionalContactSimulation();
 assert.deepEqual(a,b);assert.equal(a.caseCount,7);assert.equal(a.passed,7);assert.equal(a.pass,true);
 assert.ok(a.cases.every(c=>c.pass&&Object.values(c.checks).every(Boolean)));
 assert.equal(a.realPilot,'not_authorized');
 assert.doesNotMatch(JSON.stringify(a),/https?:|2222-|8888-|fixture-a|sourceId/);
});
