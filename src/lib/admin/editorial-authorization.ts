import { z } from 'zod';
import type { AdminIdentity } from './auth.ts';
import { appendLinkReview,recordLinkRetirement } from './link-review-store.ts';

const role=z.enum(['propose','review_links','publish_links']);
const grant=z.strictObject({
 sub:z.string().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/),
 actorRef:z.string().regex(/^actor-[a-z]{8,48}$/),
 roles:z.array(role).min(1).max(3)
});
const registry=z.array(grant).max(64);
type Role=z.output<typeof role>;
type AccessResult={status:'allowed';actorRef:string}|{status:'denied'|'unavailable'};

/** Only call with the request-scoped identity returned by the authenticated
 * Access guard, and a private server-owned role registry. Never deserialize
 * either argument from the request body. No email-based fallback here. */
export function authorizeEditorialRole(identity:AdminIdentity|null,serverRegistry:unknown,required:Role):AccessResult{
 if(!identity||!grant.shape.sub.safeParse(identity.sub).success)return {status:'denied'};
 const parsed=registry.safeParse(serverRegistry);
 if(!parsed.success)return {status:'unavailable'};
 const users=new Set<string>(),actors=new Set<string>();
 for(const entry of parsed.data){
  if(users.has(entry.sub)||actors.has(entry.actorRef)||new Set(entry.roles).size!==entry.roles.length)return {status:'unavailable'};
  users.add(entry.sub);actors.add(entry.actorRef);
 }
 const entry=parsed.data.find(g=>g.sub===identity.sub);
 return entry?.roles.includes(required)?{status:'allowed',actorRef:entry.actorRef}:{status:'denied'};
}
type Operation='review'|'retire';
/** Private service seam, not a route. The observation must already have been
 * independently reviewed by the authorized operator; authentication does not
 * itself prove the finding or the provenance. Reject actor metadata from the
 * input rather than accepting an asserted identity. */
export async function recordEditorialLinkDecision(db:D1Database,identity:AdminIdentity|null,
 serverRegistry:unknown,operation:Operation,reviewedObservation:unknown,now:Date){
 const auth=authorizeEditorialRole(identity,serverRegistry,'review_links');
 if(auth.status!=='allowed')return {status:auth.status};
 if(operation!=='review'&&operation!=='retire')return {status:'invalid' as const};
 if(!reviewedObservation||typeof reviewedObservation!=='object'||Array.isArray(reviewedObservation)||
    Object.hasOwn(reviewedObservation,'actorRef'))return {status:'invalid' as const};
 const input={...reviewedObservation,actorRef:auth.actorRef};
 return operation==='review'?appendLinkReview(db,input,now):recordLinkRetirement(db,input,now);
}
