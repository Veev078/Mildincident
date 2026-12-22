import { expect, test } from '@playwright/test';

test('the discovery controls stay separate and usable at desktop and mobile widths', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Custom research brief', { exact: true }).click();
  const preference = page.getByLabel('Discovery preference');
  const language = page.getByLabel('Writing language');
  for (const width of [1440, 760, 393]) {
    await page.setViewportSize({ width, height: 860 });
    await expect(preference).toBeVisible();
    await expect(language).toBeVisible();
    const a = await preference.boundingBox();
    const b = await language.boundingBox();
    expect(a && b && (a.y + a.height <= b.y || a.x + a.width <= b.x)).toBeTruthy();
    await preference.selectOption('story-first');
    await language.selectOption('pt-BR');
    await expect(preference).toHaveValue('story-first');
    await expect(language).toHaveValue('pt-BR');
  }
});

test('Discover submits Visual-first and Story-first from the same controls', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Custom research brief', { exact: true }).click();
  await page.getByRole('link', { name: 'Intelligence' }).click();
  await page.getByRole('button', { name: 'New publication' }).click();
  await page.getByLabel('Workspace name').fill('Discovery preference fixture');
  await page.getByRole('button', { name: 'Create publication' }).click();
  await expect(page.getByRole('combobox', { name: 'Publication', exact: true }).locator('option:checked')).toHaveText('Discovery preference fixture');
  await page.getByRole('link', { name: 'Discover', exact: true }).click();
  for (const preference of ['visual-first', 'story-first']) {
    await page.getByLabel('Discovery preference', { exact: true }).selectOption(preference);
    await page.getByLabel(/Custom direction/).fill('Preference verification ' + preference);
    const submitted = page.waitForResponse(response => /\/api\/brands\/[^/]+\/discover$/.test(response.url())
      && response.request().method() === 'POST');
    await page.getByRole('button', { name: /Find stories|Generate more ideas/ }).click();
    const response = await submitted;
    expect(response.request().postDataJSON().preference).toBe(preference);
    expect(response.status()).toBe(201);
  }
});
