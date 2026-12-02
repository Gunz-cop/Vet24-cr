import {MAX_REQUESTS_PER_HOST,requestHostGroup} from './host-cooldowns.ts';

export const MAX_REQUESTS_PER_CLINIC=8;

type Issue='invalid_source_url'|'duplicate_source_url'|'source_host_budget_exceeded';

/** Pure plan-level constraints. Return only fixed codes, never source values.
 * This compares request resources, not editorial or www alias equivalence. */
export function sourcePlanIssues(urls:Iterable<string>):Issue[]{
 const issues=new Set<Issue>();
 const seen=new Set<string>(),hostCounts=new Map<string,number>();
 for(const raw of urls){
  let url:URL;
  try{url=new URL(raw);}catch{issues.add('invalid_source_url');continue;}
  // Fragments never reach the server; remove the DNS root dot for identity.
  url.hash='';
  url.hostname=url.hostname.replace(/\.$/,'');
  const resource=url.href,host=requestHostGroup(resource),count=(hostCounts.get(host)??0)+1;
  if(seen.has(resource))issues.add('duplicate_source_url');
  if(count>MAX_REQUESTS_PER_HOST)issues.add('source_host_budget_exceeded');
  seen.add(resource);hostCounts.set(host,count);
 }
 return [...issues].sort();
}

/** Exact reviewed URL syntax, shared by the private preflight and adapter.
 * This is not the runtime DNS/egress policy or proof of a grant. */
export function parseReviewedUrl(raw:string):URL|null{
 if(raw.length>2048||/[\s\\]/.test(raw)||raw.includes('?')||raw.includes('#'))return null;
 try{
  const u=new URL(raw);
  return u.href===raw&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
   /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)&&
   !/\.(?:local|localhost|internal|invalid|test|example|onion|arpa)$/.test(u.hostname)?u:null;
 }catch{return null;}
}
