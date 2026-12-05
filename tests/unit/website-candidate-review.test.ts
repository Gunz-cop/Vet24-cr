import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileWebsite,type WebsiteBaseline} from '../../scripts/clinics/website-candidate-review.ts';
import {resolveBranchIdentity,type BranchAnchor} from '../../scripts/clinics/branch-identity.ts';
import type {AcquisitionResult,SourceRequest} from '../../scripts/clinics/acquire-source.ts';
const url='https://clinic.example.org/a',other='https://other.example.org/a';
const a:BranchAnchor={slug:'fixture-a',name:'Fixture A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:[url]};
const b:BranchAnchor={slug:'fixture-b',name:'Fixture B',zone:'Zona B',address:'Calle B',phones:['2222-2222'],branchUrls:[other]};
const catalog=[a,b],now=new Date('2026-11-29T12:00:00Z');
const request=(id:string,url:string):SourceRequest=>({id,url,provenanceId:'p1',reuse:'public_fact'});
const result=(id:string):AcquisitionResult=>{
 const observed={name:a.name,address:a.address};
 return {id,code:'available',retryAt:null,identity:resolveBranchIdentity(a.slug,catalog,observed),observed,contacts:[],socials:[]};
};
const run=(input:WebsiteBaseline,requests:SourceRequest[]=[request('s1',url)],results:AcquisitionResult[]=[result('s1')])=>reconcileWebsite(input,a.slug,catalog,requests,results,now);
test('H27.3 exact candidate is never an approved website, baseline is preserved',()=>{
 assert.deepEqual(run({current:'clinic.example.org/a',candidateSourceIds:['s1']}),{current:'clinic.example.org/a',action:'keep',reason:'agrees',candidates:[url],scope:'candidate_only'});
 assert.deepEqual(run({current:'',candidateSourceIds:['s1']}),{current:'',action:'review',reason:'website_review_required',candidates:[url],scope:'candidate_only'});
 assert.equal(run({current:'',candidateSourceIds:['s1'],protectedDecision:true}).reason,'protected_decision');
});
test('H27.3 no candidate from undesignated sources, candidate-only permissions or invalid designation',()=>{
 assert.equal(run({current:'',candidateSourceIds:[]}).reason,'no_usable_evidence');
 assert.equal(run({current:'',candidateSourceIds:['s1']},[{...request('s1',url),reuse:'candidate_only'}]).reason,'no_usable_evidence');
 for(const candidateSourceIds of [['missing'],['s1','s1']])assert.throws(()=>run({current:'',candidateSourceIds}),/invalid_website_candidate_selection/);
});
test('H27.3 retirement and shortener policy prevail without automatic removal',()=>{
 assert.deepEqual(run({current:url,candidateSourceIds:[],retiredHosts:['www.clinic.example.org']}),{current:url,action:'review',reason:'retired_link',candidates:[],scope:'candidate_only'});
 assert.equal(run({current:'',candidateSourceIds:['s1'],retiredHrefs:[url]}).reason,'retired_value');
 assert.equal(run({current:'https://linkzip.uk/x',candidateSourceIds:[]}).reason,'shortener_review_required');
 for(const [href,reason] of [['https://linkzip.uk/x','shortener_review_required'],[url+'?private=MARKER','invalid_link']]){
  const r=run({current:'',candidateSourceIds:['s1']},[request('s1',href)]);
  assert.equal(r.reason,reason);assert.deepEqual(r.candidates,[]);
 }
});
test('H27.3 conflicting designated pages are reviewed, every source needs independent anchors',()=>{
 const reqs=[request('s1',url),request('s2','https://clinic.example.org/other')];
 const r=run({current:'',candidateSourceIds:['s1','s2']},reqs,[result('s1'),result('s2')]);
 assert.equal(r.reason,'conflict');assert.equal(r.action,'review');
 const bad={...result('s2'),observed:{name:a.name,branchUrl:url}};
 assert.equal(run({current:'',candidateSourceIds:['s1','s2']},reqs,[result('s1'),bad]).reason,'identity_unresolved');
});
