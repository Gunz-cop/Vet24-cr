import type {GitEffect, GitFaultKind} from './ports.ts';

export class GitFixtureFault extends Error {
  readonly kind: GitFaultKind;
  readonly effect: GitEffect;

  constructor(kind: GitFaultKind, effect: GitEffect = 'none') {
    super(kind);
    this.kind = kind;
    this.effect = effect;
  }
}
