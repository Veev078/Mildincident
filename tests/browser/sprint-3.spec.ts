import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

test('compact Discover retains a custom Portuguese brief and prepares a photo-aware post', async ({ page }) => {
  const capture = async (name: string) => {
    const dir = process.env.MI_CAPTURE_DIR;
    if (!dir) return;
    await mkdir(dir, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(dir, 'sprint-3-' + name + '.jpg'), quality: 87, fullPage: true });
  };
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Brazil', exact: true }).click();
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Brazil copy' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Writing language').selectOption('pt-BR');
  await page.getByLabel('Story format').selectOption('parallel');
  const direction = 'Dois cartazes de cinemas de bairro no Recife';
  await page.getByLabel(/Custom direction/).fill(direction);
  await page.getByRole('button', { name: 'Find stories' }).click();
  const cards = page.getByRole('article');
  await expect(cards).toHaveCount(3);
  const first = cards.first();
  await expect(first.getByText('Parallel', { exact: true })).toBeVisible();
  const cover = first.locator('.idea-cover');
  await expect.poll(() => cover.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(320);
  await expect(first.getByText('Material fictício de teste.', { exact: false })).not.toBeVisible();
  expect(await first.evaluate(element => element.getBoundingClientRect().top)).toBeLessThan(520);
  await capture('discover');
  await page.setViewportSize({ width: 393, height: 852 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(393);
  await capture('discover-mobile');
  await page.setViewportSize({ width: 1440, height: 1100 });

  await first.getByRole('button', { name: 'Open in Studio' }).click();
  await expect(page.getByText('Copy is provisional until photos are selected.')).toBeVisible();
  await page.getByRole('link', { name: 'Discover', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Brazil copy' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Writing language')).toHaveValue('pt-BR');
  await expect(page.getByLabel('Story format')).toHaveValue('parallel');
  await expect(page.getByLabel(/Custom direction/)).toHaveValue(direction);
  await expect(cards).toHaveCount(2);
  await expect(page.getByRole('heading', { name: 'Um cartaz para cada sessão' })).toBeVisible();

  await page.getByText('Creative reference', { exact: true }).click();
  await page.getByLabel('Reference link or note').fill('The reference starts with a recognizable object.');
  await page.getByRole('button', { name: 'Draft creative guidance' }).click();
  await expect(page.getByLabel('Creative hypothesis')).toHaveValue(/unfamiliar story/);
  await expect(page.getByLabel('Apply to future ideas and captions')).not.toBeChecked();
  await capture('reference-review');
  await page.getByRole('button', { name: 'Save reference' }).click();
  await expect(page.getByText('Reference saved.', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Studio', exact: true }).click();
  await page.getByRole('region', { name: 'Posts in production' }).getByRole('link', { name: /Open .* in Studio/ }).first().click();
  await page.getByRole('button', { name: 'Prepare post', exact: true }).click();
  await expect(page.getByLabel('Instagram caption')).toHaveValue(/A luz muda a geometria/, { timeout: 20_000 });
  await expect(page.locator('.film-slide')).toHaveCount(2);
  await expect(page.locator('.track-selected')).toContainText('Sombra de azulejo');
  await expect(page.getByRole('button', { name: 'Approve & send draft' })).toBeEnabled();
  await capture('studio');
  await page.getByRole('button', { name: 'Approve & send draft' }).click();
  await expect(page.getByText('Fixture draft read back and verified as unscheduled.')).toBeVisible();
  await capture('verified-fixture');
});
