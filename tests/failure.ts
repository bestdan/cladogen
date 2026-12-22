import { expect } from '@jest/globals';
import type { FailureCode } from '../src';

// Pass a fragment only where one code covers several conditions a test must separate.
export function refusal(code: FailureCode, fragment = '') {
  return expect.objectContaining({
    name: 'ReadError',
    code,
    message: expect.stringContaining(fragment),
    action: expect.stringMatching(/\S/),
  });
}
