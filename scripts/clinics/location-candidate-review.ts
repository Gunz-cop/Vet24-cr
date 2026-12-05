import {resolveBranchIdentity,type IdentityContext} from './branch-identity.ts';
import {insideCostaRicaReviewBox} from './field-values.ts';

/** H29.2 — explicit coordinate candidates, review only.
 *
 * Contract (src/lib/clinic-evidence.ts `locationFactValueSchema`): a location is
 * an atomic `{lat,lng,location_source}`, never (0,0), and an engine may only
 * name the source `official_site`. `clinic_confirmed` and `operator_pin` need a
 * human and are never produced here. Coordinates are read ONLY from an explicit
 * schema.org GeoCoordinates node of a uniquely matched branch entity retrieved
 * with public_fact permission. They are never inferred from a place name, a
 * phone prefix, a domain, a brand, a province or a map link, and Google data
 * is never a source. A candidate is not a confirmed location, and a decision
 * here is never a proposal: every difference goes to an editor. */
export type GeoPoint={lat:number;lng:number};
export type LocationCandidate=GeoPoint&{sourceId:string};
export type LocationCapture={accept:(candidate:LocationCandidate)=>void};
export type LocationBaseline={
 // null or (0,0) means "no value yet"; absence is never an empty location.
 current:GeoPoint|null;
 retired?:readonly GeoPoint[];
};
export type LocationReview={
 action:'keep'|'review';
 reason:'no_usable_evidence'|'agrees'|'conflict'|'protected_decision'|'location_review_required'|'identity_unresolved'|'retired_value'|'out_of_territory';
 current:GeoPoint|null;candidates:GeoPoint[];scope:'candidate_only';locationSource:'official_site';
};
/** About 55 m. Two points closer than this are the same location for
 * agreement, conflict and retirement. It is a comparison tolerance, not accuracy. */
export const LOCATION_TOLERANCE_DEG=0.0005;
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const GEO_TYPES=['GeoCoordinates','https://schema.org/GeoCoordinates','http://schema.org/GeoCoordinates'];
function coordinate(value:unknown):number|null{
 const n=typeof value==='number'?value:typeof value==='string'&&/^-?\d{1,3}(?:\.\d{1,8})?$/.test(value.trim())?Number(value):NaN;
 return Number.isFinite(n)?Math.round(n*1e6)/1e6:null;
}
/** Only a typed GeoCoordinates node with finite in-range numbers, not (0,0). */
export function extractGeoPoint(raw:unknown):GeoPoint|null{
 const node=Array.isArray(raw)?(raw.length===1?raw[0]:null):raw;
 if(!object(node)||typeof node['@type']!=='string'||!GEO_TYPES.includes(node['@type']))return null;
 const lat=coordinate(node.latitude),lng=coordinate(node.longitude);
 if(lat===null||lng===null||Math.abs(lat)>90||Math.abs(lng)>180||(lat===0&&lng===0))return null;
 return {lat,lng};
}
/** Google properties are not a storable source of coordinates (no Maps/GBP data). */
export function isGoogleSourceHost(hostname:string):boolean{
 return /(?:^|\.)(?:google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})|goo\.gl|g\.page|googleusercontent\.com|business\.site|withgoogle\.com)$/.test(hostname.toLowerCase().replace(/\.$/,''));
}
// Coordinates are rounded to six decimals, so a 1e-9 slack only absorbs floating-point error.
export const near=(a:GeoPoint,b:GeoPoint)=>Math.abs(a.lat-b.lat)<=LOCATION_TOLERANCE_DEG+1e-9&&Math.abs(a.lng-b.lng)<=LOCATION_TOLERANCE_DEG+1e-9;
const isSet=(p:GeoPoint|null):p is GeoPoint=>p!==null&&Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&!(p.lat===0&&p.lng===0);
/** Evidence-contract shape for a candidate. The engine can only claim `official_site`. */
export const locationFactValue=(p:GeoPoint)=>({lat:p.lat,lng:p.lng,location_source:'official_site' as const});

export function reconcileLocation(target:string,baseline:LocationBaseline,candidates:readonly LocationCandidate[],identity:IdentityContext):LocationReview{
 const current=isSet(baseline.current)?{...baseline.current}:null;
 const out=(action:LocationReview['action'],reason:LocationReview['reason'],list:GeoPoint[]=[]):LocationReview=>
  ({action,reason,current,candidates:list,scope:'candidate_only',locationSource:'official_site'});
 // Coordinates are not identity anchors, so every contributing source must
 // independently resolve the branch from its own other signals.
 for(const c of candidates){
  const observed=identity.bySource.get(c.sourceId);
  if(!observed||resolveBranchIdentity(target,identity.catalog,observed).status!=='matched')return out('review','identity_unresolved');
 }
 const points=candidates.map(({lat,lng})=>({lat,lng})).filter(isSet);
 const inside=points.filter(p=>insideCostaRicaReviewBox(p.lat,p.lng));
 if(!inside.length)return out('keep',points.length?'out_of_territory':'no_usable_evidence');
 const retired=(baseline.retired??[]).filter(isSet);
 const live=inside.filter(p=>!retired.some(r=>near(r,p)));
 if(!live.length)return out('keep','retired_value');
 // Deterministic representative per cluster (lowest sorted point); comparison never rewrites a point.
 // Points are sorted first so the grouping never depends on observation order.
 const clusters:GeoPoint[]=[];
 for(const p of [...live].sort((a,b)=>a.lat-b.lat||a.lng-b.lng))if(!clusters.some(q=>near(q,p)))clusters.push(p);
 if(clusters.length>1)return out('review','conflict',clusters);
 // A source pointing outside the territory contradicts the others: never hide it.
 if(inside.length<points.length)return out('review','conflict',clusters);
 const [point]=clusters;
 if(current&&near(current,point))return out('keep','agrees',[point]);
 return out('review',current?'protected_decision':'location_review_required',[point]);
}
