import { test, expect } from '@playwright/test';
test.beforeEach(async ({ page }) => {
  // Block external requests; all resource data comes from the existing offline harness.
  await page.route('https://**/*', (route) => route.abort());
});
for (const width of [360, 768, 1280, 1440])
  test(`parking grid and dialogs fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/parking');
    await expect(page.getByRole('heading', { name: 'Parking Management', level: 1 })).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(4);
    await expect(page.getByRole('img', { name: 'Top view car', exact: true })).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'Top view two wheeler', exact: true }),
    ).toBeVisible();
    const withoutVehicle = page.getByRole('article', { name: 'Parking slot C-15' });
    await expect(withoutVehicle.getByText('Assigned', { exact: true })).toBeVisible();
    await expect(withoutVehicle.getByRole('button', { name: 'Delete Slot' })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const columns = await page
      .locator('.parking-grid')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(width === 360 ? 1 : width === 768 ? 2 : width === 1280 ? 3 : 4);
    if (width === 1440) await page.screenshot({ path: 'test-results/parking-desktop.png' });
    if (width === 360) await page.screenshot({ path: 'test-results/parking-narrow.png' });
    await page
      .getByRole('article', { name: 'Parking slot C-16' })
      .getByRole('button', { name: 'Assign Parking' })
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('combobox', { name: 'Flat / Unit', exact: true })
      .selectOption('units-1');
    await expect(dialog.getByRole('status')).toContainText('1 / 2');
    await expect(
      dialog.getByRole('combobox', { name: 'Associate vehicle (optional)', exact: true }),
    ).toHaveValue('');
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const bounds = await dialog.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    if (width === 1440 || width === 360)
      await page.screenshot({ path: `test-results/parking-assignment-${width}.png` });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Add Parking Slot', exact: true }).click();
    await expect(dialog.getByLabel('Slot number')).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
