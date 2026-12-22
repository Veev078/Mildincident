import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

test('Discover and Studio show operation feedback and Insights persists limits', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Custom research brief', { exact: true }).click();
  await page.getByRole('button', { name: 'Art & Design', exact: true }).click();
  await page.getByRole('button', { name: /^(Find stories|Generate more ideas)$/ }).click();
  await expect(page.getByText('Story discovery · No OpenAI requests', { exact: true })).toBeVisible();
  const opened = await page.request.post('/api/brands/mildincident/sourced-story', {
    headers: { 'X-MI-Action': '1' },
    data: { presetId: 'art-design', direction: '', title: 'The Pocket Usage Test', subject: 'A usage-test fixture ticket',
      kind: 'object', date: '1984', place: 'Fixture theatre', angle: 'The ink on this ticket made it readable in the dark.',
      source: 'https://archive.example.org/usage-ticket', sourceTitle: 'Fixture Ticket Archive',
      evidence: 'The archive documents when light ink was first printed on the dark ticket.' },
  });
  expect(opened.ok()).toBeTruthy();
  const story = await opened.json();
  const approved = await page.request.post('/api/brands/mildincident/stories/' + story.id + '/decision', {
    headers: { 'X-MI-Action': '1' }, data: { revision: story.revision, decision: 'approved' },
  });
  expect(approved.ok()).toBeTruthy();
  await page.goto('/studio/' + story.id);
  await expect(page.getByRole('heading', { name: 'Caption' })).toBeVisible();
  await page.getByRole('button', { name: 'Generate caption' }).click();
  await expect(page.getByText('Caption · No OpenAI requests', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Insights' }).click();
  await expect(page.getByRole('heading', { name: 'API Usage' })).toBeVisible();
  await page.getByLabel('Daily limit (USD)').fill('0.75');
  await page.getByLabel('Monthly limit (USD)').fill('12');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.getByText('Spending limits saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Daily limit (USD)')).toHaveValue('0.75');
  await expect(page.getByLabel('Monthly limit (USD)')).toHaveValue('12');
  const activity = page.getByRole('heading', { name: 'Recent activity' }).locator('..');
  await expect(activity.getByText('Caption', { exact: true }).first()).toBeVisible();
  const capture = process.env.MI_CAPTURE_DIR;
  if (capture) {
    await mkdir(capture, { recursive: true });
    await page.screenshot({ path: join(capture, 'api-usage-fixture.jpg'), quality: 89, fullPage: true });
  }
  await page.getByLabel('Daily limit (USD)').clear();
  await page.getByLabel('Monthly limit (USD)').clear();
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.getByText('Spending limits saved.')).toBeVisible();
});
