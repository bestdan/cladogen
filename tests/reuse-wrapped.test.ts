import { it } from '@jest/globals';
import { search } from './reuse';

it(
  'reads what a fresh proposal from the same evidence would, whatever the cache holds (wrapped proposer)',
  () => search('wrapped'),
  3_600_000,
);
