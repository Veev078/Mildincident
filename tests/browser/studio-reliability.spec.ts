import { expect, test, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Workspace } from '../../shared/domain.ts';

async function capture(page: Page, name: string) {
  const directory = process.env.MI_CAPTURE_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(directory, name + '-fixture.jpg'), quality: 88, fullPage: true });
}

async function discover(page: Page, preset: string) {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Custom research brief', { exact: true }).click();
  await page.getByRole('button', { name: preset, exact: true }).click();
  await page.getByRole('button', { name: 'Find stories' }).click();
  const ideas = page.locator('.idea-card');
  await expect(ideas).toHaveCount(3, { timeout: 20_000 });
  return ideas;
}

test('refreshes a stale idea on its card and opens it on a separate explicit action', async ({ page }) => {
  const ideas = await discover(page, 'Forgotten Pop Culture');
  const card = ideas.first();
  let decisionCalls = 0;
  await page.route('**/stories/*/decision', async route => {
    decisionCalls++;
    if (decisionCalls === 1) {
      const details = route.request().postDataJSON() as { revision: number };
      const endpoint = route.request().url().replace(/\/decision$/, '');
      const changed = await page.request.patch(endpoint, {
        headers: { 'X-MI-Action': '1' },
        data: { revision: details.revision, title: 'Revised in another Studio tab' },
      });
      expect(changed.ok()).toBeTruthy();
    }
    await route.continue();
  });
  await card.getByRole('button', { name: 'Open in Studio' }).click();
  await expect(card.getByRole('alert')).toHaveText('This idea changed while you were viewing it. Review the updated card and try again.');
  await expect(card.getByRole('heading')).toHaveText('Revised in another Studio tab');
  await expect(page).toHaveURL(/\/discover$/);
  expect(decisionCalls).toBe(1);
  await card.getByRole('button', { name: 'Open in Studio' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Revised in another Studio tab' })).toBeVisible();
  expect(decisionCalls).toBe(2);
  await page.goBack();
  await expect(ideas).toHaveCount(2);
});

test('recovers a committed approval, retries a failed Studio read and opens the exact Archive idea', async ({ page }) => {
  const ideas = await discover(page, 'Strange History');
  const card = ideas.first();
  const storyId = (await card.getAttribute('id'))!.slice('idea-'.length);
  const reviewId = (await ideas.nth(1).getAttribute('id'))!.slice('idea-'.length);
  const reviewTitle = (await ideas.nth(1).getByRole('heading').textContent())!;
  const title = (await card.getByRole('heading').textContent())!;
  let decisionCalls = 0;
  let storyReads = 0;
  await page.route('**/stories/' + storyId, async route => {
    expect(route.request().method()).toBe('GET');
    storyReads++;
    if (storyReads === 1 || storyReads === 3) await route.fulfill({ status: 503, body: 'Restarting' });
    else await route.continue();
  });
  await page.route('**/stories/' + storyId + '/decision', async route => {
    decisionCalls++;
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    const saved = await response.json() as Workspace;
    expect(saved.story.status).toBe('approved');
    await route.abort('connectionreset');
  });

  await card.getByRole('button', { name: 'Open in Studio' }).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect(card.getByRole('alert')).toContainText('Check the saved story');
  await expect(page).toHaveURL(/\/discover$/);
  expect(decisionCalls).toBe(1);
  await card.getByRole('button', { name: 'Check saved story' }).click();
  await expect(page).toHaveURL(new RegExp('/studio/' + storyId + '$'));
  await expect(page.getByRole('alert')).toContainText('Studio couldn’t load this story');
  await page.getByRole('button', { name: 'Retry opening story' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  expect(decisionCalls).toBe(1);
  expect(storyReads).toBe(4);
  await page.getByRole('link', { name: 'Archive', exact: true }).click();
  const opened = page.locator('.archive-row').filter({ has: page.locator('a[href="/studio/' + storyId + '"]') });
  await expect(opened).toContainText('Needs photos and caption');
  await expect(opened).toContainText('Strange History');
  await expect(opened.locator('.archive-copy p')).not.toBeEmpty();
  await expect.poll(() => opened.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await capture(page, 'archive');
  await page.setViewportSize({ width: 393, height: 852 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(393);
  const openButton = opened.getByRole('link');
  const bounds = await openButton.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThan(393);
  await capture(page, 'archive-mobile');
  await page.getByRole('link', { name: 'Review ' + reviewTitle, exact: true })
    .and(page.locator('a[href="/discover?story=' + reviewId + '"]')).click();
  const reviewed = page.locator('#idea-' + reviewId);
  await expect(reviewed).toBeFocused();
  await page.reload();
  await expect(reviewed).toBeFocused();
  await expect(ideas).toHaveCount(2);
});
