export type AcquisitionFailureCode =
  | 'access_denied'
  | 'dns_rejected'
  | 'busy'
  | 'oversized'
  | 'unsupported_content';

export class AcquisitionFailure extends Error {
  readonly code: AcquisitionFailureCode;

  constructor(code: AcquisitionFailureCode, message: string = code) {
    super(message);
    this.code = code;
  }
}
