import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unsupportedClaims } from '../server/fact-scope.ts';

test('a ceremonial term never establishes a religious officiant, and design geometry does not establish intent', () => {
  const fireService = 'Caminhões de bombeiro usaram jatos de água para o batismo tradicional do avião.';
  assert.deepEqual(unsupportedClaims('Um padre abençoou o avião com água.', [fireService]), ['a religious officiant', 'a religious blessing']);
  assert.deepEqual(unsupportedClaims('Airport firefighters gave the aircraft a traditional water salute.', [fireService]), []);
  assert.deepEqual(unsupportedClaims('The phone was deliberately designed to make typing difficult.', [
    'The handset uses an asymmetric case and keys set on either side of the screen.',
  ]), ['specific creator intent']);
});
