import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectClinicDocument } from '../../scripts/clinics/clinic-frontmatter.ts';
import { debtRuleFor } from '../../scripts/clinics/debt-catalog.ts';
const fixture=(web:string)=>['---','id: 1','nombre: Prueba','provincia: San José','zona: Centro',
'direccion: Calle','horarioTexto: Por confirmar','categoriaHorario: Horario normal',
'emergencias24h: false','atiendeExoticos: false','cirugiaEmergencia: false','slug: sede',
'estado: pendiente','copyDiferenciador: Texto','latitude: 9.93','longitude: -84.08',
'web: '+JSON.stringify(web),'---','Texto'].join('\n');
test('deuda solo para sintaxis normalizable, nunca protocolos peligrosos',()=>{
  for(const [value,rule] of [['example.com','legacy_url:web'],['http://example.com','legacy_url:web'],
    ['javascript:alert(1)','unsafe_or_invalid_url:web'],['https://user:pass@example.com','unsafe_or_invalid_url:web']]){
    const ins=inspectClinicDocument('src/content/clinicas/sede.md',Buffer.from(fixture(value)));
    const issue=ins.issues.find(x=>x.field==='web');
    assert.ok(issue);
    assert.equal(debtRuleFor(issue,ins),rule);
  }
});
