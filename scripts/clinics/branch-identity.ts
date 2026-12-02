import { canonicalFieldValue } from './field-values.ts';

export type BranchAnchor = {
  slug:string; name:string; zone:string; address:string; phones:readonly string[];
  // Only independently reviewed branch-specific URLs; never a shared brand home page.
  branchUrls:readonly string[];
};
export type SourceIdentity = {
  // Observed independently of a source's asserted branchSlug; no slug accepted here.
  name?:string; zone?:string; address?:string; phones?:readonly string[]; branchUrl?:string;
};
type Signal='name'|'zone'|'address'|'phone'|'branch_url';
export type IdentityResult = {
  status:'matched'|'ambiguous'|'mismatch'|'insufficient';
  target:string;
  signals:Signal[];
  conflictingSlugs:string[];
  reason:'branch_specific_match'|'other_branch'|'multiple_or_conflicting'|'not_enough_anchors'|'invalid_catalog';
};

const cmp=(v:unknown):string|null=>typeof v==='string' && v.trim() && v.length<=500 && !/[\u0000-\u001f\u007f]/.test(v)
  ? v.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim():null;
const phones=(v:readonly string[]|undefined)=>new Set((v??[]).map(x=>canonicalFieldValue('telefono1',x)).filter((x):x is string=>x!==null));
const branchUrl=(v:unknown):string|null=>{
  const url=canonicalFieldValue('web',v);
  if(!url) return null;
  const u=new URL(url);
  // Homepages and tracking/query-only links do not identify a branch.
  if(u.pathname==='/') return null;
  u.hash='';u.search='';
  return u.href.replace(/\/$/,'');
};
/** Conservative, exact, deterministic identity matching across the entire
 * trusted catalog. Inputs are independently sourced anchors, NOT authority to
 * publish. Unknown or conflicting evidence stays unresolved. Shared signals
 * never count as exclusive evidence; name and zone alone never suffice. */
export function resolveBranchIdentity(target:string,catalog:readonly BranchAnchor[],observed:SourceIdentity):IdentityResult {
  const result=(status:IdentityResult['status'],reason:IdentityResult['reason'],signals:Signal[]=[],conflictingSlugs:string[]=[]):IdentityResult=>
    ({status,target,reason,signals,conflictingSlugs:[...new Set(conflictingSlugs)].sort()});
  if(new Set(catalog.map(x=>x.slug)).size!==catalog.length || !catalog.some(x=>x.slug===target)) return result('insufficient','invalid_catalog');
  const found=new Map<Signal,Set<string>>();
  const mark=(s:Signal,slug:string)=>{const hit=found.get(s)??new Set<string>();hit.add(slug);found.set(s,hit);};
  const obsPhones=phones(observed.phones), obsUrl=branchUrl(observed.branchUrl);
  for(const b of catalog){
    for(const [s,a,v] of [['name',b.name,observed.name],['zone',b.zone,observed.zone],['address',b.address,observed.address]] as const){
      if(cmp(a)!==null && cmp(a)===cmp(v)) mark(s,b.slug);
    }
    if([...phones(b.phones)].some(x=>obsPhones.has(x))) mark('phone',b.slug);
    if(obsUrl && b.branchUrls.some(x=>branchUrl(x)===obsUrl)) mark('branch_url',b.slug);
  }
  const signals=[...found].filter(([,v])=>v.has(target)).map(([s])=>s).sort() as Signal[];
  const conflicts=[...found.values()].filter(v=>!v.has(target)).flatMap(v=>[...v]);
  if(conflicts.length) return result(signals.length?'ambiguous':'mismatch',signals.length?'multiple_or_conflicting':'other_branch',signals,conflicts);
  const specific=signals.some(s=>(s==='address'||s==='branch_url')&&found.get(s)?.size===1);
  // Two different signal kinds and at least one unique physical/branch anchor.
  if(specific && signals.length>=2) return result('matched','branch_specific_match',signals);
  const shared=[...found.values()].flatMap(v=>[...v]).filter(s=>s!==target);
  return result(shared.length?'ambiguous':'insufficient',shared.length?'multiple_or_conflicting':'not_enough_anchors',signals,shared);
}

export type IdentityContext={
  // Supplied by the trusted caller, never constructed from the sidecar itself.
  catalog:readonly BranchAnchor[];
  // Key by exact source record ID, not shared provenance or branch slug.
  bySource:ReadonlyMap<string,SourceIdentity>;
};
