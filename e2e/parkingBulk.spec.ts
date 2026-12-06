import { test, expect } from '@playwright/test';
for (const width of [1440, 360])
  for (const mode of [
    'Bulk Create Parking Slots',
    'Allocate Parking by Flat',
    'Upload Excel / CSV',
  ])
    test(`${mode} preview at ${width}`, async ({ page }) => {
      await page.route('https://**/*', (r) => r.abort());
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('/parking');
      await page.getByText('Bulk Manage ▾', { exact: true }).click();
      await page.getByRole('button', { name: mode, exact: true }).click();
      const d = page.getByRole('dialog');
      await expect(d).toBeVisible();
      if (mode === 'Bulk Create Parking Slots') {
        await d
          .getByRole('combobox', { name: 'Building', exact: true })
          .selectOption('buildings-0');
        await d.getByRole('spinbutton', { name: 'Number of slots' }).fill('3');
      }
      if (mode === 'Upload Excel / CSV')
        await d.getByLabel('Parking file').setInputFiles({
          name: 'parking.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(
            'Building,Flat / Unit,Slot Number,Slot Type\nNova,N015,C-020,Car\nNova,,TW-020,Bike\nUnknown,,C-030,Car\n',
          ),
        });
      if (mode === 'Allocate Parking by Flat')
        await d.getByRole('spinbutton', { name: 'Target total slots per flat' }).fill('2');
      const slug = mode.startsWith('Bulk')
        ? 'create'
        : mode.startsWith('Allocate')
          ? 'allocate'
          : 'upload';
      if (width === 1440) await page.screenshot({ path: `/private/tmp/p4b-${slug}-configure.png` });
      await d.getByRole('button', { name: 'Preview', exact: true }).click();
      await expect(d.getByRole('table')).toBeVisible();
      await expect(d.getByRole('button', { name: 'Execute valid records' })).toBeDisabled();
      await d.getByRole('checkbox').check();
      await expect(d.getByRole('button', { name: 'Execute valid records' })).toBeEnabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (width === 1440) await page.screenshot({ path: `/private/tmp/p4b-${slug}-preview.png` });
    });

test('reads a real XLSX workbook using the offline fixture', async ({ page }) => {
  await page.route('https://**/*', (r) => r.abort());
  await page.goto('/parking');
  await page.getByText('Bulk Manage ▾', { exact: true }).click();
  await page.getByRole('button', { name: 'Upload Excel / CSV', exact: true }).click();
  const d = page.getByRole('dialog');
  await d
    .getByLabel('Parking file')
    .setInputFiles({
      name: 'parking.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(
        'UEsDBBQAAAAIANSehl0cdPw42AAAAPYBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbK2RvU4DMQzHX+WUtWpcGDqgXhfKCgy8gJvz9aLLl2K3XN++uVAYUIGFyUr+Hz9L3rydE3EzeRe4VYNIegBgM5BH1jFRKEofs0cpz3yAhGbEA8H9arUGE4NQkKXMHWq72VGPRyfN01S+2cbQqkyOVfP4YZxZrcKUnDUoRYdT6L5RlleCLsnq4cEmXhSDgpuEWfkZcM29nChn21Hzilme0RcXTA7eYx73MY7695IbW8a+t4a6aI6+RDSnTNjxQCTe6Tq1RxsWf/OrmaGOu39e5Kv/cw+o595eAFBLAwQUAAAACADUnoZd/luGcooAAADwAAAACwAAAF9yZWxzLy5yZWxzjc8xDsIwDAXQq1Q+QF0YGFDaiaUr4gImddqqTRw5QZTbk7EgBkbrf70vmyuvlGcJaZpjqja/htTClHM8IyY7sadUS+RQEifqKZdTR4xkFxoZj01zQt0b0Jm9WfVDC9oPB6hur8j/2OLcbPki9uE55B8TX40ik46cW9hWfIoud5GlLihgZ/Djwe4NUEsDBBQAAAAIANSehl2aMqBokwAAAOUAAAAPAAAAeGwvd29ya2Jvb2sueG1sjY8xDoMwDEWvEvkANXTogICpC1uvkAZDIkgc2ana4xdB2TvZ/3/5fbl9syxP5sV84pq0A19KbhDVeYpWL5wpbcnEEm3ZpMyoWciO6olKXPFaVTeMNiQ4CI38w+BpCo7u7F6RUjkgQqstgZP6kBX6dm/Q3zTJRurgYWUJaQazm8PYQQ1GmrAtMow1YN/ieYfna/0XUEsDBBQAAAAIANSehl22VKrPjgAAAPEAAAAaAAAAeGwvX3JlbHMvd29ya2Jvb2sueG1sLnJlbHONzz0OwjAMBeCrVDlA3TIwoCYTS1fEBaLUbaI2P7KNgNsTMaAiMTBZfpa+Jw8X3KyEnNiHws0jbom18iLlBMDOY7Tc5oKpXuZM0UpdaYFi3WoXhEPXHYH2hjLD3mzGSSsap14112fBf+w8z8HhObtbxCQ/KuCeaWWPKBW1tKBo9YkY3qNvq6rADPD1oXkBUEsDBBQAAAAIANSehl2y14MI0wAAACkCAAAYAAAAeGwvd29ya3NoZWV0cy9zaGVldDEueG1sfZLdSgMxEEZfJeReJ7tQLyQbsC1e9qb6AOM2dkPzs0ymVt/etMiikHiXfPOdwCGjL4lOebKWxWfwMQ9yYp4fAfI42YD5Ps02lsl7ooBcrnSEPJPFww0KHnqlHiCgi9LoW7ZFRqMpXQQNsivpeD08dVLwIF30Lto9U8ldNprN+uz8wcWjBjYarhmMP8y6xTx7ZAHiNTquYJsWtveJxe4c3ixVsO2/2MvXbP9CUBQXz37x7Buv7NIH1hybfdWtanKt/uZOrVRNqwkg1YTg1yfCsh3mG1BLAQIUAxQAAAAIANSehl0cdPw42AAAAPYBAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgA1J6GXf5bhnKKAAAA8AAAAAsAAAAAAAAAAAAAAIABCQEAAF9yZWxzLy5yZWxzUEsBAhQDFAAAAAgA1J6GXZoyoGiTAAAA5QAAAA8AAAAAAAAAAAAAAIABvAEAAHhsL3dvcmtib29rLnhtbFBLAQIUAxQAAAAIANSehl22VKrPjgAAAPEAAAAaAAAAAAAAAAAAAACAAXwCAAB4bC9fcmVscy93b3JrYm9vay54bWwucmVsc1BLAQIUAxQAAAAIANSehl2y14MI0wAAACkCAAAYAAAAAAAAAAAAAACAAUIDAAB4bC93b3Jrc2hlZXRzL3NoZWV0MS54bWxQSwUGAAAAAAUABQBFAQAASwQAAAAA',
        'base64',
      ),
    });
  await d.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(d.getByRole('table')).toBeVisible();
  await expect(d.getByText('C-050', { exact: true })).toBeVisible();
  await expect(d.getByRole('status')).toContainText('1 valid');
});
