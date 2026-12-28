// A throwaway comment.
// One remedy per code. A condition that needs no new remedy reuses a code.
const actions = {
  permission_denied: 'Obtain explicit authorization for this provider.',
  invalid_request: 'Correct the caller requirement.',
  invalid_publication: 'Ask the publisher to correct the contract.',
  removed: 'Do without it, or use a fallback that the host already has.',
  no_match: 'Supply the missing evidence, such as an accepted label.',
  ambiguous_match: 'Supply evidence that selects one candidate.',
  incompatible_definition: 'Require a definition compatible with the request.',
  invalid_proposal: 'Discard the proposal and correct its source.',
  stale_binding: 'Rebuild the binding against the current contract version.',
  stale_reply: 'Withhold the value until a reply and its contract name the same version.',
  invalid_reply: 'Withhold the result and investigate the provider response.',
  provider_failed: 'Apply the host transport policy.',
};

export type FailureCode = keyof typeof actions;
// 'discover' precedes dispatch. 'refresh' is rediscovery after a drifted reply.
// 'reply' is a reply that the host already had, so Cladogen dispatched nothing.
export type FailureStage =
  | 'request'
  | 'discover'
  | 'propose'
  | 'validate'
  | 'dispatch'
  | 'refresh'
  | 'decode'
  | 'reply';
// `column` names one column of a series.
export type FailureTarget =
  | { kind: 'operation' }
  | { kind: 'input'; name: string }
  | { kind: 'output'; name: string; column?: string };
export type OutputTarget = Extract<FailureTarget, { kind: 'output' }>;

function namesOf(target?: FailureTarget) {
  if (!target || target.kind === 'operation') return [];
  const column = target.kind === 'output' ? target.column : undefined;
  return [column === undefined ? target.name : `${target.name}.${column}`];
}

// Reasons are fixed text. Only names chosen by the caller may be added, so an
// error never repeats an input value, a reply or publication prose.
export class ReadError extends Error {
  readonly code: FailureCode;
  readonly stage: FailureStage;
  readonly target?: FailureTarget;
  readonly dispatched: boolean;
  readonly action: string;

  constructor(
    code: FailureCode,
    stage: FailureStage,
    reason: string,
    { target, ...fault }: { target?: FailureTarget; cause?: unknown } = {},
  ) {
    super([reason, ...namesOf(target)].join(': '));
    this.name = 'ReadError';
    this.code = code;
    this.stage = stage;
    this.target = target;
    this.dispatched = stage === 'dispatch' || stage === 'refresh' || stage === 'decode';
    this.action = actions[code];
    // The provider's error may be sensitive. Keep it out of enumeration and
    // serialization, without relying on engine support for the cause option.
    if ('cause' in fault) {
      Object.defineProperty(this, 'cause', {
        value: fault.cause,
        configurable: true,
        writable: true,
      });
    }
  }
}
