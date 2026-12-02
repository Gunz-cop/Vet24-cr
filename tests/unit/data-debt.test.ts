import test from 'node:test';
import assert from 'node:assert/strict';
import { debtBaselineSchema, validateDebt, type DebtBaseline, type DebtRecord } from '../../scripts/clinics/data-debt.ts';
const hash='a'.repeat(64), blob='b'.repeat(40);
const now=new Date('2026-11-29T18:00:00Z');
const baseline: DebtBaseline={schemaVersion:1,baselineCommit:'c'.repeat(40),generatedAt:'2026-11-29T00:00:00Z',entries:[{
  slug:'sede',ruleId:'legacy_url:web',recordSha256:hash,reason:'Formato histórico pendiente',owner:'reviewer',
  createdAt:'2026-11-29T00:00:00Z',expiresAt:'2026-12-29T00:00:00Z',reviewRef:'https://github.com/Gunz-cop/Vet24-cr/issues/28',
}]};
const record:DebtRecord={slug:'sede',path:'src/content/clinicas/sede.md',recordSha256:hash,gitBlob:blob,errors:['legacy_url:web']};
const validate=(head:unknown=baseline,records:DebtRecord[]=[record],date=now,base:unknown=baseline)=>validateDebt(base,head,[record],records,date);
test('exacta y vigente solo para blob intacto',()=>assert.deepEqual(validate(),{errors:[],waived:['sede:legacy_url:web']}));
test('bloquea bootstrap normal, hash cambiado, ampliación, prórroga y metadatos',()=>{
  assert.ok(validate(baseline,[record],now,null).errors.length);
  for(const change of [{recordSha256:'d'.repeat(64)},{expiresAt:'2026-12-28T00:00:00Z'},{reason:'otro'},{reason:' Formato histórico pendiente'},{createdAt:'2026-11-28T00:00:00Z'}]){
    assert.ok(validate({...baseline,entries:[{...baseline.entries[0],...change}]}).errors.length);
  }
  assert.ok(validate({...baseline,entries:[...baseline.entries,{...baseline.entries[0],slug:'z'}]}).errors.length);
  assert.ok(validate({...baseline,generatedAt:'2026-11-29T01:00:00Z'}).errors.length);
});
test('vencida exactamente en expiresAt o futura no exime',()=>{
  assert.ok(validate(baseline,[record],new Date('2026-12-29T00:00:00Z')).errors.length);
  assert.ok(validate(baseline,[record],new Date('2026-11-28T00:00:00Z')).errors.length);
});
test('un cambio de bytes incluso LF-only, ruta o hash invalida la deuda',()=>{
  for(const patch of [{gitBlob:'e'.repeat(40)},{recordSha256:'e'.repeat(64)},{path:'other.md'}]){
    assert.ok(validate(baseline,[{...record,...patch}]).errors.length);
  }
});
test('solo retirar entrada al resolver, no dejar deuda huérfana',()=>{
  const resolved={...record,gitBlob:'e'.repeat(40),errors:[]};
  assert.deepEqual(validate({...baseline,entries:[]},[resolved]),{errors:[],waived:[]});
  assert.ok(validate(baseline,[resolved]).errors.length);
  assert.ok(validate({...baseline,entries:[]}).errors.length);
});
test('estructura, duplicados y protocolos peligrosos nunca son deuda',()=>{
  assert.ok(validate(baseline,[{...record,errors:[...record.errors,'unsafe_url:web','duplicate_id','bom']}]).errors.length===3);
  assert.equal(debtBaselineSchema.safeParse({...baseline,entries:[baseline.entries[0],baseline.entries[0]]}).success,false);
  assert.equal(debtBaselineSchema.safeParse({...baseline,entries:[{...baseline.entries[0],ruleId:'unsafe_url:web'}]}).success,false);
  assert.equal(debtBaselineSchema.safeParse({...baseline,entries:[{...baseline.entries[0],expiresAt:'2026-12-30T00:00:00Z'}]}).success,false);
});
