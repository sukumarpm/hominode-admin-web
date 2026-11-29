import { test, expect } from '@playwright/test';
test.beforeEach(async ({ page }) => {
  await page.route('https://**/*', (route) => route.abort());
});
for (const width of [360, 1280]) {
  test(`parcel form and legacy bill details at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/__operation-form-test');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByLabel('Resident / unit')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.goto('/__legacy-bill-test');
    await expect(page.getByRole('heading', { name: 'Recorded charges' })).toBeVisible();
    await expect(page.getByText('Legacy bill.', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `test-results/legacy-bill-${width}.png` });
  });
}
test('verified receipt print isolates the complete receipt and permits multiple pages', async ({
  page,
}) => {
  await page.goto('/__receipt-test');
  await expect(page.getByRole('heading', { name: 'HOMINODE-V2-tx-1' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Print / Download PDF' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Payment details', exact: true })).toBeHidden();
  const receipt = page.locator('.admin-v2-receipt-paper');
  await expect(
    receipt.getByText('full-immutable-bill-reference-59', { exact: false }),
  ).toBeVisible();
  const pdf = await page.pdf({ format: 'A4', path: 'test-results/verified-receipt.pdf' });
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length).toBeGreaterThan(1);
});
test('account deletion details use scoped groups, contain keyboard focus and close on Escape', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto('/account-deletion-requests');
  const open = page.getByRole('button', { name: 'Open details' });
  await expect(open).toBeVisible();
  await open.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Request information' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Resident & community' })).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: 'Financial review & dependencies' }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/deletion-details-360.png' });
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
