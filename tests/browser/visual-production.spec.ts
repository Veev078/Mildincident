import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { excerpt, reportPdf } from '../muse-fixture.ts';

async function capture(page: import('@playwright/test').Page, name: string) {
  const directory = process.env.MI_CAPTURE_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name + '.jpg'), quality: 90, fullPage: true });
}

test('compose, save and reopen a mixed carousel with a server-rendered cover and text slide', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Fixture mode')).toBeVisible();
  const api = '/api/brands/mildincident';
  const headers = { 'X-MI-Action': '1' };
  const source = await page.request.post(api + '/sourced-story', { headers, data: {
    presetId: 'art-design', direction: '', title: 'Light on the workshop wall', subject: 'Visual production browser workshop fixture',
    kind: 'object', date: '1984', place: 'Fixture studio', angle: 'A wire frame threw a hard-edged shadow across the wall of the workshop. The shadow moved with the light.',
    source: 'https://archive.example.org/visual-production', sourceTitle: 'Workshop records', evidence: 'The annotated photographs describe the frame and shadow.',
  } });
  expect(source.ok()).toBeTruthy();
  const story = await source.json();
  const path = api + '/stories/' + story.id;
  expect((await page.request.post(path + '/decision', { headers, data: { decision: 'approved', revision: story.revision } })).ok()).toBeTruthy();
  expect((await page.request.post(path + '/photos', { headers, data: { direction: '' } })).ok()).toBeTruthy();
  await page.goto('/studio/' + story.id);
  await expect(page.getByText('A wire frame threw a hard-edged shadow across the wall of the workshop. The shadow moved with the light.')).toBeVisible();
  await page.getByRole('button', { name: /^Ready to publish \d/ }).click();
  await page.getByRole('button', { name: 'Apply recommended sequence' }).click();
  await expect(page.locator('.stage img')).toBeVisible();
  await capture(page, 'photography-only-fixture');
  await page.getByText('Slide design', { exact: true }).click();
  await page.getByLabel('Presentation').selectOption('cover');
  await page.getByLabel('Slide text').fill('The object and its shadow');
  await page.getByLabel('Small label').fill('Visual culture · 1984');
  await expect(page.locator('.stage img')).toHaveAttribute('src', /^blob:/);
  await expect(page.getByRole('link', { name: 'Download slide' })).toHaveAttribute('href', /^blob:/);
  await capture(page, 'editorial-cover-fixture');
  await page.getByRole('button', { name: 'Add text slide' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('All changes saved')).toBeVisible();
  await page.reload();
  await expect(page.locator('.stage img')).toHaveAttribute('alt', 'The object and its shadow');
  await page.getByRole('button', { name: 'View slide 3' }).click();
  await expect(page.locator('.stage img')).toHaveAttribute('src', /^blob:/);
  await capture(page, 'text-slide-fixture');
  await page.getByRole('button', { name: 'Prepare post', exact: true }).click();
  await expect(page.getByLabel('Instagram caption')).not.toHaveValue('');
  await expect(page.getByText('Track saved for finishing in Instagram.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View slide 1' }).click();
  await expect(page.locator('.stage img')).toHaveAttribute('src', /^blob:/);
  await capture(page, 'prepared-mixed-fixture');
});

test('batch PDF research skips duplicates, keeps each finding and applies one revision', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Creative reference', { exact: true }).click();
  await page.getByText('Creative profile', { exact: true }).click();
  await page.getByLabel('Guidance scope').selectOption('brand');
  const pdf = (name: string, text: string, separate = '') => ({ name, mimeType: 'application/pdf', buffer: reportPdf(text, separate) });
  await page.getByLabel('Distill a research PDF').setInputFiles([
    pdf('Fixture composition research.pdf', excerpt), pdf('Named duplicate.pdf', excerpt, 'new metadata'),
    pdf('Fixture music research.pdf', 'Consider the legitimate relationship between place and audio. ' + excerpt),
  ]);
  await expect(page.getByText(/Duplicate skipped · Named duplicate.pdf/)).toBeVisible();
  await page.getByLabel('Apply this profile').check();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Creative profile applied.', { exact: true })).toBeVisible();
  await page.getByText(/Research library/).click();
  await expect(page.getByText('Fixture composition research.pdf · Brand · Applied', { exact: true })).toBeVisible();
  await expect(page.getByText('Fixture music research.pdf · Brand · Applied', { exact: true })).toBeVisible();
});
