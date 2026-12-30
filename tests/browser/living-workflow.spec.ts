import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { reportPdf, excerpt } from '../muse-fixture.ts';

test('production queue returns a story, preserves an unsaved caption, and restores Archive Trash', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Fixture mode', { exact: true })).toBeVisible();
  const title = 'The borrowed shop sign';
  const story = await page.evaluate(async title => {
    const reply = await fetch('/api/brands/mildincident/sourced-story', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MI-Action': '1' },
      body: JSON.stringify({ presetId: 'art-design', direction: '', title, subject: 'The borrowed storefront sign fixture', kind: 'object',
        date: '1974', place: 'Fixture City', angle: 'The artist kept the letterforms from an earlier dress shop sign.',
        sourceTitle: 'Original fixture register', source: 'https://example.org/fixture-sign', evidence: 'The register identifies the sign.' }),
    });
    return reply.json();
  }, title);
  await page.goto('/discover?story=' + story.id);
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title }) });
  await card.getByRole('button', { name: 'Like', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Open in Studio' }).click();
  await page.getByLabel('Instagram caption').fill('An unsaved note about the lettering.');
  await page.getByRole('link', { name: 'Studio', exact: true }).click();
  const queue = page.getByRole('region', { name: 'Posts in production' });
  const row = queue.getByRole('article').filter({ has: page.getByRole('heading', { name: title }) });
  const search=page.getByRole('searchbox',{name:'Search stories'});
  await search.fill('BÓRROWED');
  await expect(row).toBeVisible();
  await search.fill('no results expected 75831');
  await expect(page.getByText('No matching stories')).toBeVisible();
  await page.getByRole('button',{name:'Clear filters'}).click();
  await expect(row).toBeVisible();
  const capture = process.env.MI_CAPTURE_DIR;
  if (capture) {
    await mkdir(capture, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(capture, 'living-studio-queue.jpg'), quality: 87, fullPage: true });
  }
  await row.getByRole('link', { name: 'Open ' + title + ' in Studio' }).click();
  await expect(page.getByLabel('Instagram caption')).toHaveValue('An unsaved note about the lettering.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Caption and carousel saved.')).toBeVisible();
  await page.getByRole('link', { name: 'Studio', exact: true }).click();
  await row.getByRole('button', { name: 'Return to Discover' }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('link', { name: 'Archive', exact: true }).click();
  const archived = page.getByRole('article').filter({ has: page.getByRole('heading', { name: title }) });
  await archived.getByRole('button', { name: 'Move to Trash' }).click();
  await archived.getByRole('button', { name: 'Confirm move' }).click();
  await expect(archived).toHaveCount(0);
  await page.getByRole('button', { name: /^Trash/ }).click();
  await archived.getByRole('button', { name: 'Restore' }).click();
  await expect(archived).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Trash is empty' })).toBeVisible();
  await page.getByRole('button', { name: 'Stories', exact: true }).click();
  await expect(archived).toBeVisible();
});

test('a private research PDF becomes reviewable guidance for multiple presets', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Creative reference', { exact: true }).click();
  await page.getByText('Creative profile', { exact: true }).click();
  await page.getByLabel('Guidance scope').selectOption('universal');
  const file = { name: 'Frame study.pdf', mimeType: 'application/pdf', buffer: reportPdf(excerpt) };
  await page.getByLabel('Distill a research PDF').setInputFiles(file);
  await expect(page.getByRole('status').filter({ hasText: 'Review the PDF findings' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'PDF import · No OpenAI requests' })).toBeVisible();
  await page.getByText('Research summaries', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Frame study.pdf 1 page' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Story taste' })).toHaveValue(new RegExp('first frame isolates'));
  await page.getByLabel('Apply this profile').check();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Creative profile applied' })).toBeVisible();
  const result = await page.request.get('/api/brands/mildincident/taste?scope=universal&presetId=art-design');
  expect((await result.json()).profile.reports.at(-1)).toMatchObject({ name: 'Frame study.pdf', pages: 1 });
  const capture = process.env.MI_CAPTURE_DIR;
  if (capture) {
    await mkdir(capture, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(capture, 'master-research-profile.jpg'), quality: 87, fullPage: true });
  }
  await page.getByLabel('Distill a research PDF').setInputFiles(file);
  await expect(page.getByRole('alert')).toContainText('This report is already');
});

test('settled creative profile can be edited, paused and restored', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Creative reference', { exact: true }).click();
  await page.getByText('Creative profile', { exact: true }).click();
  await page.getByLabel('Guidance scope').selectOption('universal');
  const existing = await page.request.get('/api/brands/mildincident/taste?scope=universal&presetId=art-design');
  const base: number = (await existing.json()).profile.revision;
  await page.getByText('Advanced guidance', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Story taste' }).fill('Open on a familiar object and give away one documented surprise.');
  await page.getByLabel('Apply this profile').check();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Creative profile applied.', { exact: true })).toBeVisible();
  await page.getByLabel('Apply this profile').uncheck();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText(new RegExp('Revision ' + (base + 2) + ' · Paused'))).toBeVisible();
  await page.getByText('Previous revisions', { exact: true }).click();
  await page.getByRole('button', { name: 'Review revision ' + (base + 1), exact: true }).click();
  await expect(page.getByLabel('Apply this profile')).toBeChecked();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText(new RegExp('Revision ' + (base + 3) + ' · Applied'))).toBeVisible();
  const capture = process.env.MI_CAPTURE_DIR;
  if (capture) {
    await mkdir(capture, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(capture, 'living-creative-profile.jpg'), quality: 87, fullPage: true });
  }
});
