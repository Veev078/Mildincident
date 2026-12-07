import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

test('permanent archive deletion requires confirmation and Empty Trash completes locally', async ({ page }) => {
  await page.goto('/archive');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Fixture mode', { exact: true })).toBeVisible();
  const titles = ['The print-shop test swatch', 'A painted cinema ticket test'];
  const stories = await page.evaluate(async titles => {
    const endpoint = '/api/brands/mildincident/sourced-story';
    const headers = { 'Content-Type': 'application/json', 'X-MI-Action': '1' };
    const records = [];
    for (const title of titles) {
      const reply = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ presetId: 'art-design', direction: '', title,
        subject: title, kind: 'object', date: '1981', place: 'Fixture City', angle: 'A printmaker kept a lightly inked proof.',
        sourceTitle: 'Fixture original register', source: 'https://example.org/test-proof-register', evidence: 'The register identifies the retained proof.' }) });
      if (!reply.ok) throw new Error(await reply.text());
      records.push(await reply.json() as { id: string });
    }
    return records;
  }, titles);
  await page.reload();
  const rows = titles.map(title => page.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) }));
  for (const row of rows) {
    await row.getByRole('button', { name: 'Move to Trash' }).click();
    await row.getByRole('button', { name: 'Confirm move' }).click();
    await expect(row).toHaveCount(0);
  }
  await page.getByRole('button', { name: /^Trash/ }).click();
  await rows[0].getByRole('button', { name: 'Delete permanently' }).click();
  await rows[0].getByRole('button', { name: 'Cancel' }).click();
  await expect(rows[0]).toBeVisible();
  await rows[0].getByRole('button', { name: 'Delete permanently' }).click();
  await rows[0].getByRole('button', { name: 'Confirm permanent deletion' }).click();
  await expect(rows[0]).toHaveCount(0);
  await page.getByRole('button', { name: 'Empty Trash' }).click();
  const review = page.getByRole('group', { name: 'Confirm Empty Trash' });
  const capture = process.env.MI_CAPTURE_DIR;
  if (capture) {
    await expect(review).toBeVisible();
    await mkdir(capture, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(capture, 'master-archive-confirmation.jpg'), quality: 87, fullPage: true });
  }
  await review.getByRole('button', { name: 'Confirm permanent deletion' }).click();
  await expect(page.getByRole('heading', { name: 'Trash is empty' })).toBeVisible();
  for (const { id } of stories) expect((await page.request.get('/api/brands/mildincident/stories/' + id)).status()).toBe(404);
});
