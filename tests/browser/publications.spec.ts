import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

test('switches to a Portuguese-first publication and creates an independent editable workspace', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Custom research brief', { exact: true }).click();
  const picker = page.getByRole('combobox', { name: 'Publication', exact: true });
  await expect(picker).toHaveValue('mildincident');
  await picker.selectOption('mildincident-brasil');
  await expect(page.getByRole('button', { name: 'Cultura brasileira' })).toBeVisible();
  await expect(page.getByLabel('Writing language')).toHaveValue('pt-BR');
  await page.getByRole('button', { name: 'New preset', exact: true }).click();
  await expect(page.getByLabel('Default writing language')).toHaveValue('pt-BR');
  await page.getByRole('button', { name: 'Close preset editor' }).click();
  await page.getByRole('link', { name: 'Intelligence' }).click();
  await expect(page.getByText('No publishing destination')).toBeVisible();
  await expect(page.getByText('Português de dentro da cena')).toBeVisible();
  const capture = process.env.MI_CAPTURE_DIR;
  if (capture) {
    await mkdir(capture, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(capture, 'brasil-intelligence-fixture.jpg'), quality: 90, fullPage: true });
  }
  await page.getByRole('button', { name: 'New publication' }).click();
  await page.getByLabel('Workspace name').fill('Street design');
  await page.getByRole('button', { name: 'Create publication' }).click();
  await expect(picker.locator('option:checked')).toHaveText('Street design');
  await page.getByRole('button', { name: 'Edit settings' }).click();
  await page.getByLabel('Workspace name').fill('Street design review');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(picker.locator('option:checked')).toHaveText('Street design review');
  await page.reload();
  await expect(picker.locator('option:checked')).toHaveText('Street design review');
  await picker.selectOption('mildincident');
  await page.getByRole('link', { name: 'Intelligence' }).click();
  await expect(page.getByText('@fixture-instagram')).toBeVisible();
  await expect(page.getByText('Português de dentro da cena')).toHaveCount(0);
});
