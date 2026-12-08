import { expect, test } from '@playwright/test';

test('the discovery controls stay separate and usable at desktop and mobile widths', async ({ page }) => {
  await page.goto('/discover');
  await page.getByLabel('Studio password').fill('fixture-browser-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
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
