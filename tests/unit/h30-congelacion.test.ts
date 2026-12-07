import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fingerprintReference,freezeEvaluationSet,MIN_HOLDOUT,PER_STRATUM,SAMPLE_SIZE,syntheticCandidates,verifyFreeze,type Candidate} from '../../scripts/clinics/evaluation-freeze.ts';
import {pilotSlugs} from '../../scripts/clinics/prepare-p1.ts';

// H30.3 — freeze mechanism for P2 references, sample and fingerprints. Synthetic candidates only.
const seed='h30-freeze-seed-1';
const withTuning=()=>[...syntheticCandidates(112),...pilotSlugs.map((slug,i):Candidate=>({slug,stratum:i%2?'control':'historical_flag',reference:{telefono1:'20000000'}}))];

test('H30.3 the sample is 42 sedes, 21 flagged plus 21 controls, with at least 14 sealed holdout',()=>{
 const m=freezeEvaluationSet(syntheticCandidates(112),seed);
 assert.equal(m.entries.length,SAMPLE_SIZE);
 for(const stratum of ['historical_flag','control'])assert.equal(m.entries.filter(e=>e.stratum===stratum).length,PER_STRATUM);
 const holdout=m.entries.filter(e=>e.holdout);
 assert.ok(holdout.length>=MIN_HOLDOUT);
 // Holdout is stratified and sealed: only its fingerprint exists.
 for(const stratum of ['historical_flag','control'])assert.equal(holdout.filter(e=>e.stratum===stratum).length,7);
 assert.equal(holdout.every(e=>e.reference===undefined),true);
 assert.equal(m.entries.filter(e=>!e.holdout).every(e=>e.reference!==undefined),true);
 assert.equal(m.metrics.realPrecision,'not_evaluated');
 assert.equal(m.metrics.realRecall,'not_evaluated');
 assert.equal(m.scope,'synthetic-freeze-mechanism');
});

test('H30.3 none of the six tuning sedes can enter the sample, even when they are candidates',()=>{
 const m=freezeEvaluationSet(withTuning(),seed);
 const slugs=new Set(m.entries.map(e=>e.slug));
 for(const slug of pilotSlugs)assert.equal(slugs.has(slug),false,slug);
 // Adding or removing tuning sedes does not move the selection either.
 const plain=freezeEvaluationSet(syntheticCandidates(112),seed);
 assert.equal(plain.manifestFingerprint,m.manifestFingerprint);
 // A manifest forged to include one is rejected on verification.
 const forged=structuredClone(m);
 forged.entries[0]={...forged.entries[0],slug:pilotSlugs[0]};
 assert.ok(verifyFreeze(forged,withTuning()).issues.includes('tuning_sede_in_sample'));
 // Not enough eligible candidates once tuning sedes are excluded.
 const few=[...syntheticCandidates(41),...pilotSlugs.map((slug):Candidate=>({slug,stratum:'control',reference:{}}))];
 assert.throws(()=>freezeEvaluationSet(few,seed),/insufficient_candidates/);
});

test('H30.3 selection is deterministic and depends on the seed, not on candidate order',()=>{
 const a=freezeEvaluationSet(syntheticCandidates(112),seed);
 const b=freezeEvaluationSet([...syntheticCandidates(112)].reverse(),seed);
 assert.equal(JSON.stringify(a),JSON.stringify(b));
 const c=freezeEvaluationSet(syntheticCandidates(112),'another-seed-value');
 assert.notEqual(c.manifestFingerprint,a.manifestFingerprint);
 assert.notDeepEqual(c.entries.map(e=>e.slug),a.entries.map(e=>e.slug));
 for(const bad of ['','short','x'.repeat(65)])assert.throws(()=>freezeEvaluationSet(syntheticCandidates(112),bad),/invalid_seed/);
 assert.throws(()=>freezeEvaluationSet(syntheticCandidates(112),seed,6),/holdout_too_small/);
 assert.throws(()=>freezeEvaluationSet([...syntheticCandidates(112),{...syntheticCandidates(1)[0]}],seed),/invalid_candidate/);
 assert.throws(()=>freezeEvaluationSet([{slug:'Bad Slug',stratum:'control',reference:{}},...syntheticCandidates(112)],seed),/invalid_candidate/);
});

test('H30.3 any later change to a reference, stratum or the manifest is detected without saying which value changed',()=>{
 const candidates=syntheticCandidates(112);
 const m=freezeEvaluationSet(candidates,seed);
 // H34: the verifier re-derives the selection, so it needs the revealed seed and the committed pool.
 const evidence={seed,pool:candidates};
 assert.deepEqual(verifyFreeze(m,candidates,undefined,evidence),{ok:true,issues:[],drifted:0,unsealedHoldout:false,selection:'derived',poolBinding:'catalog',exclusions:0,poolDrift:{added:0,removed:0},entropy:'not_demonstrated'});
 const holdoutSlug=m.entries.find(e=>e.holdout)!.slug,devSlug=m.entries.find(e=>!e.holdout)!.slug;
 const edit=(slug:string,patch:Partial<Candidate>)=>candidates.map(c=>c.slug===slug?{...c,...patch}:c);
 for(const slug of [holdoutSlug,devSlug]){
  const drift=verifyFreeze(m,edit(slug,{reference:{telefono1:'29999999'}}),undefined,evidence);
  assert.equal(drift.ok,false);assert.deepEqual(drift.issues,['reference_drift']);
 }
 const movedCatalog=edit(devSlug,{stratum:m.entries.find(e=>e.slug===devSlug)!.stratum==='control'?'historical_flag':'control'});
 const moved=verifyFreeze(m,movedCatalog,undefined,evidence);
 // H36 (H35-01): the catalog no longer equals the committed pool; undeclared, that is an unbound pool.
 assert.deepEqual(moved.issues,['pool_not_catalog','reference_drift']);
 assert.equal(moved.poolBinding,'unbound');
 // Declared exactly (a stratum change is a removal plus an addition), it is explicit drift: reported, never ok.
 const declared=verifyFreeze(m,movedCatalog,undefined,{...evidence,drift:{added:[devSlug],removed:[devSlug]}});
 assert.deepEqual([declared.ok,declared.issues,declared.poolBinding,declared.poolDrift],[false,['pool_drift','reference_drift'],'explicit_drift',{added:1,removed:1}]);
 assert.equal(verifyFreeze(m,candidates.filter(c=>c.slug!==devSlug)).drifted,1,'a vanished sede is drift');
 const altered=structuredClone(m);altered.entries[0].holdout=!altered.entries[0].holdout;
 assert.ok(verifyFreeze(altered,candidates).issues.includes('manifest_altered'));
 const dropped=structuredClone(m);dropped.entries.pop();
 assert.ok(verifyFreeze(dropped,candidates).issues.includes('sample_size'));
 // A holdout reference leaking into the manifest is flagged.
 const leaked=structuredClone(m);const h=leaked.entries.find(e=>e.holdout)!;h.reference={telefono1:'x'};
 const leak=verifyFreeze(leaked,candidates);
 assert.equal(leak.unsealedHoldout,true);assert.ok(leak.issues.includes('holdout_unsealed'));
 // The verification output carries no values.
 assert.equal(JSON.stringify(drift()).includes('29999999'),false);
 function drift(){return verifyFreeze(m,edit(devSlug,{reference:{telefono1:'29999999'}}));}
});

test('H30.3 fingerprints are stable, canonical and bound to the slug',()=>{
 const f=fingerprintReference('freeze-001',{a:1,b:'x',c:null});
 assert.match(f,/^[a-f0-9]{64}$/);
 assert.equal(fingerprintReference('freeze-001',{c:null,b:'x',a:1}),f,'key order does not matter');
 assert.notEqual(fingerprintReference('freeze-002',{a:1,b:'x',c:null}),f,'the same reference under another sede differs');
 assert.notEqual(fingerprintReference('freeze-001',{a:2,b:'x',c:null}),f);
 assert.throws(()=>fingerprintReference('freeze-001',{a:Number.NaN}),/invalid_reference/);
 assert.throws(()=>fingerprintReference('freeze-001',{a:Infinity}),/invalid_reference/);
});

test('H30.3 the manifest holds no private or real data: synthetic slugs, fixed codes and hashes',()=>{
 const m=freezeEvaluationSet(syntheticCandidates(112),seed);
 const text=JSON.stringify(m);
 for(const slug of pilotSlugs)assert.equal(text.includes(slug),false,slug);
 assert.equal(m.entries.every(e=>/^freeze-\d{3}$/.test(e.slug)&&/^[a-f0-9]{64}$/.test(e.fingerprint)),true);
 assert.match(m.selection.seedFingerprint,/^[a-f0-9]{64}$/);
 assert.equal(text.includes(seed),false,'the seed itself is never stored');
});

test('H32 HMAC autentica el manifiesto y liga compromisos de holdout a clave y contexto',()=>{
 // Claves ficticias derivadas de etiquetas públicas (H34: una clave constante se rechaza por degenerada).
 const fixtureKey=(label:string)=>new Uint8Array(createHash('sha256').update(label).digest());
 const key=fixtureKey('vet24 h30 fixture key'),wrong=fixtureKey('vet24 h30 wrong key');
 const candidates=syntheticCandidates();
 const m=freezeEvaluationSet(candidates,seed,7,key);
 const unkeyed=freezeEvaluationSet(candidates,seed);
 assert.equal(m.commitment,'hmac-sha256');
 assert.deepEqual(m,freezeEvaluationSet([...candidates].reverse(),seed,7,key));
 assert.equal(m.entries.filter(e=>e.holdout).some(e=>e.fingerprint===unkeyed.entries.find(x=>x.slug===e.slug)?.fingerprint),false);
 assert.equal(verifyFreeze(m,candidates,key,{seed,pool:candidates}).ok,true);
 assert.ok(verifyFreeze(m,candidates,wrong).issues.includes('manifest_altered'));
 assert.ok(verifyFreeze(m,candidates).issues.includes('commitment_mode'));
 assert.ok(verifyFreeze(unkeyed,candidates,key).issues.includes('commitment_mode'));
 assert.throws(()=>freezeEvaluationSet(candidates,seed,7,new Uint8Array(1)),/invalid_key/);
 const altered=structuredClone(m);
 altered.selection.holdoutCount++;
 altered.entries.find(e=>!e.holdout)!.stratum='control';
 assert.ok(verifyFreeze(altered,candidates,key).issues.includes('selection'));
 assert.ok(verifyFreeze(altered,candidates,key).issues.includes('manifest_altered'));
 assert.ok(verifyFreeze(m,[...candidates,candidates[0]],key).issues.includes('invalid_current'));
 const unbalanced=structuredClone(m);
 const flag=unbalanced.entries.find(e=>e.holdout&&e.stratum==='historical_flag')!;
 const control=unbalanced.entries.find(e=>!e.holdout&&e.stratum==='control')!;
 flag.holdout=false;
 control.holdout=true;
 delete control.reference;
 assert.ok(verifyFreeze(unbalanced,candidates,key).issues.includes('holdout_stratum_size'));
});
