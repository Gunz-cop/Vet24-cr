import test from 'node:test';
import assert from 'node:assert/strict';
import { createReviewedTransport,isPublicIPv4,type PinnedRequest } from '../../scripts/clinics/reviewed-transport.ts';
const url='https://clinic.example.org/contacto',now=()=>new Date('2026-11-29T12:00:00Z');
const grant={url,expiresAt:'2026-11-30T00:00:00Z',reviewRef:'review-synthetic'};
const opts={signal:new AbortController().signal,maxBytes:1024,redirect:'error' as const};
const dial=async(r:PinnedRequest)=>({status:200,finalUrl:r.url.href,contentType:'application/json',body:Buffer.from('{}')});
test('private, special and non-IPv4 addresses are blocked',()=>{
 for(const ip of ['127.0.0.1','10.1.2.3','100.64.0.1','169.254.169.254','172.31.0.1','192.168.0.1','192.0.2.1','198.18.0.1','198.51.100.1','203.0.113.1','224.0.0.1','240.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(isPublicIPv4(ip),false,ip);
 assert.equal(isPublicIPv4('93.184.216.34'),true);
});
test('exact reviewed URL and public DNS result required, socket pinned',async()=>{
 let dns=0,dials=0;
 const t=createReviewedTransport([grant],now,async host=>{dns++;assert.equal(host,'clinic.example.org');return ['93.184.216.34'];},async r=>{dials++;assert.equal(r.ip,'93.184.216.34');assert.equal(r.url.href,url);return dial(r);});
 await assert.rejects(t(url+'?secret=1',opts));await assert.rejects(t('https://clinic.example.org/other',opts));assert.equal(dns,0);
 assert.equal((await t(url,opts)).status,200);assert.equal(dials,1);
 const mixed=createReviewedTransport([grant],now,async()=>['93.184.216.34','127.0.0.1'],async r=>{dials++;return dial(r);});
 await assert.rejects(mixed(url,opts),/dns_address_not_allowed/);assert.equal(dials,1);
});
test('expired review and cancellation during DNS never open a socket',async()=>{
 let dials=0;const d=async(r:PinnedRequest)=>{dials++;return dial(r);};
 const expired=createReviewedTransport([{...grant,expiresAt:'2026-11-28T00:00:00Z'}],now,async()=>['93.184.216.34'],d);
 await assert.rejects(expired(url,opts),/grant_not_valid/);
 const controller=new AbortController();
 const t=createReviewedTransport([grant],now,async()=>{controller.abort();return ['93.184.216.34'];},d);
 await assert.rejects(t(url,{...opts,signal:controller.signal}));assert.equal(dials,0);
});
test('deny ambiguous or non-HTTPS grants before any request',()=>{
 for(const bad of ['http://clinic.example.org/','https://127.0.0.1/','https://a.local/','https://user@clinic.example.org/','https://clinic.example.org:444/','https://clinic.example.org/?q=1','https://clinic.example.org/#fragment'])
 assert.throws(()=>createReviewedTransport([{...grant,url:bad}],now));
});
