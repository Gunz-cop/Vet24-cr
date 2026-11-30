import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parseFrontmatter} from '@astrojs/internal-helpers/frontmatter';
import {projectReviewedLinkPatch} from '../../scripts/clinics/project-reviewed-link-patch.ts';
const fixture=['---','id: 1','nombre: Clínica de prueba','provincia: San José','zona: Centro','direccion: Calle de prueba',
 'horarioTexto: Por confirmar','categoriaHorario: Horario normal','emergencias24h: false','atiendeExoticos: false','cirugiaEmergencia: false',
 'slug: sede','estado: pendiente','copyDiferenciador: Texto público','latitude: 9.93','longitude: -84.08',
 'web: "https://old.example.org/" # conservar comentario','facebook: ""','instagram: "@sede"','---','','Cuerpo público','---',''].join('\r\n');
const run=(patch:unknown,text=fixture,override={})=>{
 const source=new TextEncoder().encode(text);
 const snapshot={slug:'sede',baseCommit:'a'.repeat(40),blobSha:createHash('sha1').update('blob '+source.length+'\0').update(source).digest('hex'),...override};
 return projectReviewedLinkPatch(snapshot,source,patch);
};
for(const [label,source] of [['CRLF',fixture],['LF',fixture.replace(/\r\n/g,'\n')]])test('projector replaces only approved scalar bytes: '+label,()=>{
 const r=run({web:'https://clinic.example.org/',instagram:''},source);
 assert.equal(r.status,'projected',r.status==='blocked'?r.reason:'expected projection');if(r.status!=='projected')return;
 assert.equal(new TextDecoder().decode(r.bytes),source.replace('"https://old.example.org/"','"https://clinic.example.org/"').replace('"@sede"','""'));
 assert.deepEqual(r.changedFields,['web','instagram']);
 assert.equal(r.sha256,createHash('sha256').update(r.bytes).digest('hex'));
});
test('projector rejects private sidecar, body, free text and unapproved fields rather than copying them',()=>{
 for(const patch of [{web:'https://clinic.example.org/',evidence:{note:'PRIVATE_MARKER'}},{bodyMarkdown:'PRIVATE_MARKER'},
  {verification_notes:['PRIVATE_MARKER']},{telefono1:'8888-8888'},{web:'https://clinic.example.org/?private=PRIVATE_MARKER'},
  {web:null},{web:'javascript:alert(1)'},{slug:'other'},JSON.parse('{"__proto__":{"web":"https://x.example.org"}}')]){
  const r=run(patch);assert.deepEqual(r,{status:'blocked',reason:'invalid_patch'});assert.ok(!JSON.stringify(r).includes('PRIVATE_MARKER'));
 }
});
test('source binding and unsupported layouts fail closed',()=>{
 assert.deepEqual(run({instagram:''},fixture,{blobSha:'b'.repeat(40)}),{status:'blocked',reason:'source_mismatch'});
 assert.deepEqual(run({instagram:''},fixture,{slug:'other'}),{status:'blocked',reason:'invalid_source'});
 const clean=fixture.replace('"@sede"','""');
 assert.deepEqual(run({web:'https://old.example.org/'},clean),{status:'blocked',reason:'no_change'});
 assert.deepEqual(run({facebook:'https://facebook.com/sede'},clean.replace('facebook: ""\r\n','')),{status:'blocked',reason:'unsupported_field_layout'});
 assert.deepEqual(run({instagram:''},fixture.replace('id: 1','id: 1\r\nid: 2')),{status:'blocked',reason:'invalid_source'});
 assert.deepEqual(run({web:'https://clinic.example.org/'},fixture),{status:'blocked',reason:'invalid_source'},'unresolved other legacy link must not be carried forward');
});

test('Astro source-map padding is not the Markdown body: changing scalar length changes padding only',()=>{
 const before=fixture.replace(/\r\n/g,'\n');
 const after=before.replace('"https://old.example.org/"','"https://clinic.example.org/longer"');
 const paddedBefore=parseFrontmatter(before,{frontmatter:'empty-with-spaces'});
 const paddedAfter=parseFrontmatter(after,{frontmatter:'empty-with-spaces'});
 assert.notEqual(paddedBefore.content,paddedAfter.content);
 assert.equal(parseFrontmatter(before,{frontmatter:'remove'}).content,parseFrontmatter(after,{frontmatter:'remove'}).content);
 assert.notEqual(parseFrontmatter(before,{frontmatter:'remove'}).content,parseFrontmatter(after.replace('Cuerpo público','Cuerpo cambiado'),{frontmatter:'remove'}).content);
});

test('H26.4-04 byte projection rejects direct shortener patch',()=>{
 for(const web of ['https://linkzip.uk/x','https://bit.ly/x','https://sub.linkzip.uk/x'])
  assert.deepEqual(run({web}),{status:'blocked',reason:'invalid_patch'});
});
