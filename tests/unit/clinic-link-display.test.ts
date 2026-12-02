import test from 'node:test';
import assert from 'node:assert/strict';
import { clinicPageHref, clinicLinkLabel, type ClinicLinkField } from '../../src/lib/clinic-links.ts';
test('legacy values and page-preserving URLs produce identical cache keys and labels',()=>{
 const cases:[ClinicLinkField,string,string,string][]=[
 ['web','example.org','https://example.org','example.org'],
 ['facebook','facebook.com/vet','https://facebook.com/vet','facebook.com/vet'],
 ['instagram','@vet_cr','https://instagram.com/vet_cr','@vet_cr'],
 ['web','https://example.org/path','https://example.org/path','example.org/path'],
 ['instagram','https://instagram.com/vet.cr/','https://instagram.com/vet.cr/','@vet.cr']
 ];
 for(const [field,before,after,label] of cases){
  assert.equal(clinicPageHref(field,before),after);assert.equal(clinicPageHref(field,after),after);
  assert.equal(clinicLinkLabel(field,before),label);assert.equal(clinicLinkLabel(field,after),label);
 }
 assert.equal(clinicPageHref('web',''),null);assert.equal(clinicLinkLabel('web',null),'');
});
