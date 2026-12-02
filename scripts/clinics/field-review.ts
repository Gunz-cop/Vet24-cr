/** Preliminary, pure review planner. No network, persistence or publication authority. */
export type FieldValue = string | boolean | number | null;
export type Observation = {
  value: FieldValue;
  scope: 'branch' | 'brand' | 'unresolved';
  state: 'reported' | 'direct_reviewed' | 'unavailable' | 'invalid';
  sourceId: string;
  // Actual source record; distinct from a shared syndication provenance.
  sourceRecordId?: string;
};
export type FieldReviewInput = {
  current: FieldValue;
  protectedDecision?: boolean;
  retiredValues?: readonly FieldValue[];
  observations: readonly Observation[];
};
export type FieldReview = {
  action: 'keep' | 'propose' | 'review';
  current: FieldValue;
  candidates: FieldValue[];
  reason: 'no_usable_evidence' | 'agrees' | 'conflict' | 'protected_decision' | 'retired_value' | 'single_candidate' | 'closure_reported' | 'pending_review' | 'identity_unresolved' | 'run_interrupted';
};

/** Input authority and source scope must be established by a reviewer upstream.
 * A proposal is not a verified fact. Never mutate the source record. */
export function planFieldReview(input: FieldReviewInput, key:(value:FieldValue)=>FieldValue=v=>v,
  retirementKey:(value:FieldValue)=>FieldValue=key): FieldReview {
  const { current } = input;
  const eligible = input.observations.filter(o =>
    o.scope === 'branch' && o.sourceId.trim() &&
    (o.state === 'reported' || o.state === 'direct_reviewed'));
  const retired = new Set((input.retiredValues ?? []).map(retirementKey));
  const blocked = eligible.filter(o => retired.has(retirementKey(o.value)));
  // Stable first observed representative; comparison never rewrites candidates.
  const unique=(values:readonly FieldValue[])=>{
    const representatives=new Map<FieldValue,FieldValue>();
    for(const value of values){const k=key(value);if(!representatives.has(k))representatives.set(k,value);}
    return [...representatives.values()];
  };
  const values = unique(eligible.filter(o => !retired.has(retirementKey(o.value))).map(o => o.value));
  const result = (action: FieldReview['action'], candidates: FieldValue[], reason: FieldReview['reason']): FieldReview =>
    ({ action, current, candidates, reason });

  // A new reviewed direct statement may reopen a retirement, never silently restore it.
  const reopened = blocked.filter(o => o.state === 'direct_reviewed').map(o => o.value);
  if (reopened.length) return result('review', unique([...values, ...reopened]), 'retired_value');
  if (!values.length) return result('keep', [], blocked.length ? 'retired_value' : 'no_usable_evidence');
  if (values.length > 1) return result('review', values, 'conflict');
  if (Object.is(key(values[0]), key(current))) return result('keep', values, 'agrees');
  if (input.protectedDecision) return result('review', values, 'protected_decision');
  return result('propose', values, 'single_candidate');
}

/** Count explicit human-assessed assertions. Abstentions stay in the denominator. */
export type AssertionOutcome = 'match' | 'mismatch' | 'unknown';
export function scoreAssertions(outcomes: readonly AssertionOutcome[]) {
  const match = outcomes.filter(o => o === 'match').length;
  const mismatch = outcomes.filter(o => o === 'mismatch').length;
  const unknown = outcomes.filter(o => o === 'unknown').length;
  return { total: outcomes.length, match, mismatch, unknown,
    matchRate: outcomes.length ? match / outcomes.length : null,
    evaluatedAccuracy: match + mismatch ? match / (match + mismatch) : null };
}
