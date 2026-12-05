import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseDocument,isMap,isScalar } from 'yaml';
import { parseFrontmatter } from '@astrojs/internal-helpers/frontmatter';
import { clinicSchema } from '../../src/lib/clinic-schema.ts';
import { inspectClinicDocument } from './clinic-frontmatter.ts';
import { parsedClinicReviewHref } from '../../src/lib/clinic-link-review.ts';
import {isKnownShortenerHref} from '../../src/lib/known-shortener.ts';
import type { ClinicLinkField } from '../../src/lib/clinic-links.ts';

const fields=['web','facebook','instagram'] as const;
const blobSha=(bytes:Uint8Array)=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
const sha256=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
export type SourceSnapshot={slug:string;baseCommit:string;blobSha:string};
type BlockReason='invalid_snapshot'|'source_mismatch'|'invalid_source'|'invalid_patch'|'unsupported_field_layout'|'no_change'|'projection_mismatch'|'astro_projection_mismatch'|'projection_parse_failed';
type Result={status:'blocked';reason:BlockReason}|{status:'projected';path:string;bytes:Uint8Array;sha256:string;changedFields:ClinicLinkField[]};
const block=(reason:BlockReason):Result=>({status:'blocked',reason});

/** Node-only candidate for an already reviewed link-only change. This is a
 * byte projection, NOT an authorization check. Caller must independently
 * retrieve the exact approved patch and snapshot from private storage,
 * verify the committed source and revalidate the D1 receipt before any write.
 * It never accepts private evidence, body edits, actor or receipt metadata;
 * never writes or replaces a sidecar. Existing public bytes are preserved,
 * not re-certified for privacy. No support for new clinics or field insertion. */
export function projectReviewedLinkPatch(snapshot:SourceSnapshot,source:Uint8Array,approvedPatch:unknown):Result{
 if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(snapshot.slug)||snapshot.slug.length>160||
 !/^[a-f0-9]{40}$/.test(snapshot.baseCommit)||!/^[a-f0-9]{40}$/.test(snapshot.blobSha))return block('invalid_snapshot');
 if(source.byteLength>256*1024)return block('invalid_source');
 if(blobSha(source)!==snapshot.blobSha)return block('source_mismatch');
 if(!approvedPatch||typeof approvedPatch!=='object'||Array.isArray(approvedPatch)||
 ![Object.prototype,null].includes(Object.getPrototypeOf(approvedPatch)))return block('invalid_patch');
 const pairs=Object.entries(approvedPatch);
 if(!pairs.length||pairs.length>3||pairs.some(([key,value])=>!(fields as readonly string[]).includes(key)||typeof value!=='string'||
  (value!==''&&(!parsedClinicReviewHref(key as ClinicLinkField,value)||isKnownShortenerHref(value)))))return block('invalid_patch');
 const patch=Object.fromEntries(pairs) as Partial<Record<ClinicLinkField,string>>;
 const path='src/content/clinicas/'+snapshot.slug+'.md';
 const original=inspectClinicDocument(path,source);
 if(!original.clinic||original.body===null||original.issues.some(i=>i.severity==='error'&&
  !(i.code==='invalid_or_legacy_url'&&Object.hasOwn(patch,i.field))))return block('invalid_source');
 try{
  let text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(source);
  const opening=/^---[ \t]*(?:\r\n|\n|\r)/.exec(text);
  if(!opening)return block('invalid_source');
  const rest=text.slice(opening[0].length),closing=/^---[ \t]*(?:\r\n|\n|\r|$)/m.exec(rest);
  if(!closing)return block('invalid_source');
  const doc=parseDocument(rest.slice(0,closing.index),{version:'1.2',schema:'core',strict:true,uniqueKeys:true,merge:false});
  if(doc.errors.length||doc.warnings.length||!isMap(doc.contents))return block('invalid_source');
  const edits:{start:number;end:number;value:string;field:ClinicLinkField}[]=[];
  for(const field of fields){
   if(!Object.hasOwn(patch,field))continue;
   const value=patch[field]!;
   if(original.clinic[field]===value)continue;
   const node=doc.contents.get(field,true);
   if(!isScalar(node)||typeof node.value!=='string'||!node.range||node.range[0]>=node.range[1])return block('unsupported_field_layout');
   const token=rest.slice(node.range[0],node.range[1]);
   // Existing one-line scalar only. Leave comments, spacing, line ends and
   // Markdown exactly intact. Multiline/block values require manual review.
   if(!token||/[\r\n]/.test(token))return block('unsupported_field_layout');
   edits.push({start:opening[0].length+node.range[0],end:opening[0].length+node.range[1],value:JSON.stringify(value),field});
  }
  if(!edits.length)return block('no_change');
  const expected={...original.clinic,...patch};
  // Compare the actual body, not the offset-preserving padding used for source maps.
  // The strict reader separately checks the original body bytes without trimming.
  const astroBefore=parseFrontmatter(text,{frontmatter:'remove'});
  const expectedRaw={...astroBefore.frontmatter,...Object.fromEntries(edits.map(e=>[e.field,patch[e.field]]))};
  // Compare own enumerable mapping values, not the parser's top-level object prototype.
  const actualBefore=clinicSchema.strict().safeParse(astroBefore.frontmatter);
  if(!actualBefore.success||!isDeepStrictEqual(actualBefore.data,original.clinic))return block('astro_projection_mismatch');
  for(const e of [...edits].sort((a,b)=>b.start-a.start))text=text.slice(0,e.start)+e.value+text.slice(e.end);
  const bytes=new TextEncoder().encode(text),after=inspectClinicDocument(path,bytes);
  const astroAfter=parseFrontmatter(text,{frontmatter:'remove'});
  if(!after.clinic||after.issues.some(i=>i.severity==='error')||after.body!==original.body||
    !isDeepStrictEqual(expected,after.clinic))return block('projection_mismatch');
  const actualAfter=clinicSchema.strict().safeParse(astroAfter.frontmatter);
  if(!actualAfter.success||!isDeepStrictEqual(actualAfter.data,after.clinic)||
    !isDeepStrictEqual(expectedRaw,{...astroAfter.frontmatter})||astroBefore.content!==astroAfter.content)return block('astro_projection_mismatch');
  return {status:'projected',path,bytes,sha256:sha256(bytes),changedFields:edits.map(e=>e.field)};
 }catch{return block('projection_parse_failed');}
}
