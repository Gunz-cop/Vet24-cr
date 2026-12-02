import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const cli=fileURLToPath(new URL('../../scripts/clinics/validate-debt.ts',import.meta.url));
const fixture=['---','id: 1','nombre: Prueba','provincia: San José','zona: Centro',
'direccion: Calle','horarioTexto: Por confirmar','categoriaHorario: Horario normal',
'emergencias24h: false','atiendeExoticos: false','cirugiaEmergencia: false','slug: sede',
'estado: pendiente','copyDiferenciador: Texto','latitude: 9.93','longitude: -84.08',
'web: example.com','---','Texto',''].join('\n');
test('gate Git real: base explícita, bootstrap sin permiso, deuda intacta y resolución',()=>{
  const cwd=mkdtempSync(join(tmpdir(),'vet-debt-git-'));
  const git=(...args:string[])=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const commit=(msg:string)=>{git('add','.');git('commit','-m',msg);return git('rev-parse','HEAD');};
  const gate=(base='main')=>spawnSync(process.execPath,[cli,base,'HEAD'],{cwd,encoding:'utf8'});
  const clinic=join(cwd,'src/content/clinicas/sede.md'), ledger=join(cwd,'docs/admin/data-debt.json');
  try {
    git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
    git('config','core.autocrlf','false');
    mkdirSync(join(cwd,'src/content/clinicas'),{recursive:true});
    mkdirSync(join(cwd,'docs/admin'),{recursive:true});
    writeFileSync(clinic,fixture);const initial=commit('legacy');
    assert.notEqual(gate().status,0);
    const createdAt=new Date(Date.now()-86400000).toISOString(), expiresAt=new Date(Date.now()+86400000).toISOString();
    const baseline={schemaVersion:1,baselineCommit:initial,generatedAt:createdAt,entries:[{
      slug:'sede',ruleId:'legacy_url:web',recordSha256:createHash('sha256').update(fixture).digest('hex'),
      reason:'Fixture de legado',owner:'reviewer',createdAt,expiresAt,reviewRef:'https://github.com/Gunz-cop/Vet24-cr/issues/28'
    }]};
    // The fixture establishes a reviewed base directly. The ordinary CLI cannot
    // authorize this bootstrap when comparing to a commit without the ledger.
    writeFileSync(ledger,JSON.stringify(baseline));commit('reviewed baseline fixture');
    assert.notEqual(gate(initial).status,0);
    git('switch','-c','candidate');
    assert.equal(gate().status,0,gate().stderr);
    writeFileSync(clinic,fixture.replace(/\n/g,'\r\n'));commit('same normalized hash, different blob');
    assert.notEqual(gate().status,0);
    writeFileSync(clinic,fixture.replace('web: example.com','web: https://example.com'));
    writeFileSync(ledger,JSON.stringify({...baseline,entries:[]}));commit('resolve');
    assert.equal(gate().status,0,gate().stderr);
  } finally {rmSync(cwd,{recursive:true,force:true});}
});
