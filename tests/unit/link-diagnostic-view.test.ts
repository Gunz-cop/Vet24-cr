import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {parseLinkDiagnosticView,createDiagnosticGeneration} from '../../src/lib/admin/link-diagnostic-view.ts';
const rows=[{field:'web',change:'replace',disposition:'hold',reason:'review_required'},
 {field:'facebook',change:'unchanged',disposition:'preserve',reason:'unchanged'},
 {field:'instagram',change:'remove',disposition:'allow_removal',reason:'explicit_removal'}];
const valid={scope:'links_only_no_publication_authority',status:'hold',diagnostics:rows};
test('diagnostic view maps only known fields and closed codes, with no raw URL or authority',()=>{
 const result=parseLinkDiagnosticView({...valid,receipt:{digest:'secret'},url:'https://secret.example.org'});
 assert.ok(result);assert.match(result.summary,/requieren atención/);assert.equal(result.rows.length,3);
 assert.match(result.rows[2].message,/no guardado/);
 assert.ok(!JSON.stringify(result).includes('secret'));
 for(const payload of [{...valid,scope:'publish'},{...valid,status:'success'},{...valid,diagnostics:rows.slice(1)},
  {...valid,diagnostics:[rows[0],rows[0],rows[2]]},{...valid,diagnostics:[{...rows[0],reason:'<img onerror=alert(1)>'},...rows.slice(1)]},
  {...valid,diagnostics:[{...rows[0],disposition:'preserve'},...rows.slice(1)]},null])
  assert.equal(parseLinkDiagnosticView(payload),null);
});
test('generation invalidates in-flight and superseded diagnostic results',()=>{
 const g=createDiagnosticGeneration(),a=g.begin();
 assert.ok(g.isCurrent(a));g.invalidate();assert.equal(g.isCurrent(a),false);
 const b=g.begin(),c=g.begin();assert.equal(g.isCurrent(b),false);assert.equal(g.isCurrent(c),true);
});
test('editor diagnostic is explicitly read-only and renders text instead of response HTML',()=>{
 const page=readFileSync(new URL('../../src/pages/admin/editar/[slug].astro',import.meta.url),'utf8');
 assert.match(page,/id="check-links" type="button"[^>]*disabled/);
 assert.match(page,/fetch\('\/api\/admin\/link-diagnostics\/'/);
 assert.match(page,/diagnosticGeneration\.isCurrent\(id\)/);
 assert.match(page,/explanation\.textContent = item\.message/);
 assert.match(page,/no guarda cambios ni autoriza la publicación/);
 assert.doesNotMatch(page,/diagnosticResults\.innerHTML/);
});

test('H26.4-03 unresolved adverse history renders a closed diagnostic code',()=>{
 const result=parseLinkDiagnosticView({...valid,diagnostics:[{...rows[0],change:'unchanged',reason:'unresolved_negative_review'},...rows.slice(1)]});
 assert.ok(result);assert.match(result.rows[0].message,/Hallazgo negativo/);
});
