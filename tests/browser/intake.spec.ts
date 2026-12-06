import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

test('quick source intake recovers from an inaccessible link and saves a reviewed story in Studio', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Start from a source', { exact: true }).click();
  await page.getByLabel('Source link or short description').fill('https://cinema.example.org/missing');
  await page.getByRole('button', { name: 'Research and draft' }).click();
  await expect(page.getByRole('alert')).toContainText('Add an excerpt or screenshot');
  await page.getByRole('textbox', { name: 'Research excerpt' }).fill('The ticket printer used red ink for the screenings that ended after midnight.');
  await page.getByRole('button', { name: 'Research and draft' }).click();
  await expect(page.getByLabel('Headline')).toHaveValue('The Last Ticket Stub');
  await page.getByLabel('Headline').fill('Red ink for a midnight screening');
  await page.getByText('Subject, evidence and photo lead', { exact: true }).click();
  await expect(page.getByLabel('What the source establishes')).toHaveValue(/red ink/);
  const directory = process.env.MI_CAPTURE_DIR;
  if (directory) {
    await mkdir(directory, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(directory, 'studio-quick-source-fixture.jpg'), quality: 87, fullPage: true });
  }
  await page.getByRole('button', { name: 'Open sourced story in Studio' }).click();
  await expect(page).toHaveURL(/\/studio\/[a-f0-9-]+$/);
  await expect(page.getByRole('heading', { name: 'Red ink for a midnight screening' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Red ink for a midnight screening' })).toBeVisible();
});
