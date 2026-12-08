import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanAudienceCopy, unsupportedClaims } from '../server/fact-scope.ts';

test('a ceremonial term never establishes a religious officiant, and design geometry does not establish intent', () => {
  const fireService = 'Caminhões de bombeiro usaram jatos de água para o batismo tradicional do avião.';
  assert.deepEqual(unsupportedClaims('Um padre abençoou o avião com água.', [fireService]), ['a religious officiant', 'a religious blessing']);
  assert.deepEqual(unsupportedClaims('Airport firefighters gave the aircraft a traditional water salute.', [fireService]), []);
  assert.deepEqual(unsupportedClaims('The phone was deliberately designed to make typing difficult.', [
    'The handset uses an asymmetric case and keys set on either side of the screen.',
  ]), ['specific creator intent']);
  assert.deepEqual(unsupportedClaims('The contrast makes the joke look deliberate.', [
    'The print has an ornate border and four short lines of verse.',
  ]), ['specific creator intent']);
});

test('source citations stay out of audience copy while descriptive link labels survive as prose', () => {
  assert.equal(cleanAudienceCopy('A moeda virou um pingente. ([jornal.com.br](https://jornal.com.br/a?utm_source=openai))'), 'A moeda virou um pingente.');
  assert.equal(cleanAudienceCopy('The original [club flyer](https://archive.example.org/flyer) names both acts.'), 'The original club flyer names both acts.');
});
