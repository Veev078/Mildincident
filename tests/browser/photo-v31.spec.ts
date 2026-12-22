import { expect, test } from '@playwright/test';

test('Portuguese copy stays intact while English review is toggled and reused', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Custom research brief', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Publication', exact: true }).selectOption('mildincident-brasil');
  await page.getByLabel('Discovery preference').selectOption('visual-first');
  await page.getByRole('button', { name: 'Find stories' }).click();
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'O cinema de bairro antes da sessão' }) });
  await expect(card).toBeVisible();
  await card.getByText("Full pitch and visual direction", { exact: true }).click();
  let translationCalls = 0;
  page.on('request', request => { if (request.url().endsWith('/english-review')) translationCalls++; });
  await card.getByRole('button', { name: 'English', exact: true }).click();
  await expect(card.getByText('Fixture English pitch.')).toBeVisible();
  await card.getByRole('button', { name: 'Português', exact: true }).click();
  await expect(card.getByText('Fixture English pitch.')).toHaveCount(0);
  await card.getByRole('button', { name: 'English', exact: true }).click();
  await expect(card.getByText('Fixture English pitch.')).toBeVisible();
  await expect(card.getByRole('heading', { name: 'O cinema de bairro antes da sessão' })).toBeVisible();
  expect(translationCalls).toBe(1);
});
