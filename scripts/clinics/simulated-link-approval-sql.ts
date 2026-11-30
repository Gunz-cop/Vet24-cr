// Correlated to the intent alias i. Both timestamps must be bound to the
// reservation/confirmation clock. Only a still-active exact decision passes.
export const activeApprovalSql="EXISTS (SELECT 1 FROM admin_link_publication_approvals a WHERE a.operation_id=i.operation_id AND a.approval_ref=i.approval_ref AND a.intent_digest=i.intent_digest AND a.actor_ref=i.actor_ref AND a.decided_at>=i.approved_at AND a.decided_at<=? AND a.expires_at=i.expires_at AND a.expires_at>? AND a.revoked_at IS NULL AND a.revoked_by IS NULL)";
