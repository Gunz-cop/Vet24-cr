import {observedLinkReviewsSql,type LinkReviewObservation} from '../../src/lib/admin/link-review-store.ts';

// Correlated to the intent alias i. Use the database statement clock, not an application timestamp. Only a still-active exact decision passes.
export const activeApprovalSql="EXISTS (SELECT 1 FROM admin_link_publication_approvals a WHERE a.operation_id=i.operation_id AND a.approval_ref=i.approval_ref AND a.intent_digest=i.intent_digest AND a.actor_ref=i.actor_ref AND a.decided_at>=i.approved_at AND a.decided_at<=unixepoch('now') AND a.expires_at=i.expires_at AND a.expires_at>unixepoch('now') AND a.revoked_at IS NULL AND a.revoked_by IS NULL)";

export function activeEditorialReceiptSql(receiptDigest:string,observation:LinkReviewObservation){
 const reviews=observedLinkReviewsSql(observation);
 return {
  sql:'i.receipt_digest=? AND '+reviews.sql,
  bindings:[receiptDigest,...reviews.bindings],
 };
}
