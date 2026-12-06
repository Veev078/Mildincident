import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

test('use the editorial UI to approve and independently verify an unscheduled fixture draft', async ({ page }) => {
  const screenshot = async (name: string) => {
    const path = process.env.MI_CAPTURE_DIR;
    if (!path) return;
    await mkdir(path, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(path, name + '.jpg'), quality: 89, fullPage: true });
  };
  const start = Date.now();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Fixture mode', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Brazil', exact: true }).click();
  await page.getByLabel(/Custom direction/).fill('Recife exhibition archives');
  await page.getByRole('button', { name: 'Find stories' }).click();
  await expect(page.getByRole('heading', { name: 'Passagem cromática' })).toBeVisible();
  await page.getByRole('button', { name: 'Art & Design', exact: true }).click();
  await page.getByLabel(/Custom direction/).clear();
  await page.getByRole('button', { name: 'Find stories' }).click();
  await expect(page.getByRole('heading', { name: 'Light Study No. 4' })).toBeVisible();
  await screenshot('discover-fixture');
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Light Study No. 4' }) }).getByRole('button', { name: 'Open in Studio' }).click();
  await expect(page).toHaveURL(/\/studio\/[a-f0-9-]+$/);

  await page.getByRole('button', { name: 'Find better photos' }).click();
  await page.getByLabel('Photo direction').fill('No credible photos');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText(/No verified photos in this view/)).toBeVisible();
  await page.getByRole('button', { name: 'Find better photos' }).click();
  await page.getByLabel('Photo direction').fill('Contact sheets and different viewpoints');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Use suggested sequence' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.photo-grid .photo-card')).toHaveCount(2, { timeout: 15_000 });
  await expect.poll(() => page.locator('.photo-grid img').evaluateAll(images =>
    images.every(image => {
      const { naturalWidth } = image as HTMLImageElement;
      return naturalWidth > 0 && naturalWidth <= 384;
    }),
  )).toBeTruthy();
  await page.getByRole('button', { name: 'Use suggested sequence' }).click();
  await page.getByRole('button', { name: 'Move slide 2 earlier' }).click();
  await page.getByRole('button', { name: 'Remove slide 2' }).click();
  await page.getByRole('button', { name: /^Research \d/ }).click();
  await expect(page.locator('.photo-grid .photo-card')).toHaveCount(1);
  await page.getByText('Sources without previews', { exact: false }).click();
  await expect(page.locator('.photo-leads')).toContainText('The image record identifies a different exhibition.');
  await expect(page.locator('.photo-leads img')).toHaveCount(0);
  await screenshot('photo-research-fixture');
  await page.getByRole('button', { name: 'Preview in carousel' }).click();
  await expect(page.getByRole('button', { name: 'Approve & send draft' })).toBeDisabled();
  await page.getByRole('button', { name: 'Replace with a ready photo' }).click();
  await page.getByRole('button', { name: 'View slide 1' }).click();
  await page.getByRole('button', { name: /^Ready to use \d/ }).click();
  const firstSlide = page.locator('.stage img');
  await expect(firstSlide).toHaveAttribute('alt', 'Light Study No. 4 — Folded surface detail');
  await expect.poll(() => firstSlide.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1080);
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await page.getByLabel('Frame').selectOption('square');
  await page.getByRole('button', { name: 'Crop', exact: true }).click();

  await page.getByRole('button', { name: 'Generate caption' }).click();
  await page.getByRole('button', { name: 'Use caption' }).click();
  await expect(page.getByLabel('Instagram caption')).toHaveValue(/An installation in two distances/);
  const copy = 'Light changes the geometry.\n\nLight Study No. 4 begins with the room and ends at the fold. A second photograph makes the space feel smaller and the surface feel larger.';
  await page.getByLabel('Instagram caption').fill(copy);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Caption and carousel saved.')).toBeVisible();
  const usable = Date.now();
  await page.reload();
  await expect(page.getByLabel('Instagram caption')).toHaveValue(copy);
  await expect(firstSlide).toHaveAttribute('alt', 'Light Study No. 4 — Folded surface detail');
  await expect.poll(() => firstSlide.evaluate((element: HTMLImageElement) => element.naturalHeight)).toBe(1080);
  await page.getByText('Final caption and credits', { exact: true }).click();
  await expect(page.getByText(/CC BY 4.0/)).toBeVisible();
  await page.getByText('Final caption and credits', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Approve & send draft' })).toBeEnabled();
  await screenshot('studio-fixture');
  await page.setViewportSize({ width: 393, height: 852 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(393);
  await screenshot('studio-mobile-fixture');
  await page.setViewportSize({ width: 1440, height: 1100 });

  await page.getByRole('button', { name: 'Approve & send draft' }).click();
  await expect(page.getByText('Verified unscheduled draft')).toBeVisible();
  await expect(page.getByText('Fixture draft read back and verified as unscheduled.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve & send draft' })).toHaveCount(0);
  await screenshot('draft-fixture');
  await page.reload();
  await expect(page.getByText('Verified unscheduled draft')).toBeVisible();
  expect(errors).toEqual([]);
  console.log('Fixture timing: login through saved usable carousel ' + ((usable - start) / 1000).toFixed(2) + ' s. Manual rights clicks 0; final approval clicks 1.');
});
