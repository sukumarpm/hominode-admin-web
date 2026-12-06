import { expect, it } from 'vitest';
import {
  sequential,
  csvCells,
  spreadsheetRows,
  previewImport,
  previewAllocation,
  reportCsv,
  type BulkData,
} from '../parkingBulk';
const row = (id: string, data: Record<string, unknown>) => ({ id, data });
const data: BulkData = {
  buildings: [row('b', { name: 'Nova' })],
  flats: [
    row('f', { buildingId: 'b', flatLabel: 'N014' }),
    row('g', { buildingId: 'b', flatLabel: 'N015' }),
  ],
  slots: [
    row('s', {
      buildingId: 'b',
      slotNumber: 'C-002',
      slotType: 'Car',
      allocationStatus: 'unassigned',
    }),
    row('t', {
      buildingId: 'b',
      slotNumber: 'C-001',
      slotType: 'Car',
      allocationStatus: 'unassigned',
    }),
  ],
  limit: 2,
};
const input = { row: 2, building: 'Nova', flat: 'N014', number: 'C-003', category: 'Car' };
it('generates padded sequential numbers with bounded quantities', () => {
  expect(sequential('C-', 1, 3, 3)).toEqual(['C-001', 'C-002', 'C-003']);
  expect(() => sequential('', 1, 501, 3)).toThrow();
});
it('parses quoted CSV, optional flat and legacy categories', () => {
  const rows = spreadsheetRows(
    csvCells('\uFEFFBuilding,Flat / Unit,Slot Number,Slot Type\r\nNova,,"TW,001",Scooter\r\n'),
  );
  expect(rows[0].number).toBe('TW,001');
  expect(previewImport(rows, data)[0]).toMatchObject({ status: 'valid', category: 'Two Wheeler' });
  expect(() => csvCells('"unclosed')).toThrow();
});
it('rejects duplicate inputs and detects existing slots without overwriting', () => {
  expect(previewImport([input, input], data).map((r) => r.status)).toEqual(['valid', 'invalid']);
  expect(previewImport([{ ...input, flat: '', number: 'C-001' }], data)[0].status).toBe('skipped');
  expect(previewImport([{ ...input, number: 'C-001' }], data)[0]).toMatchObject({
    slotId: 't',
    status: 'valid',
  });
});
it('rejects unmatched and ambiguous buildings and flats', () => {
  for (const d of [
    { ...data, buildings: [...data.buildings, row('b2', { name: 'Nova' })] },
    { ...data, flats: [...data.flats, row('f2', { buildingId: 'b', flatLabel: 'N014' })] },
  ])
    expect(previewImport([input], d)[0].reason).toMatch(/Ambiguous/);
  expect(previewImport([{ ...input, flat: 'Unknown' }], data)[0].status).toBe('invalid');
});
it('protects existing allocations and enforces limits across import rows', () => {
  const assigned = {
    ...data,
    slots: [
      row('s', {
        buildingId: 'b',
        slotNumber: 'C-003',
        slotType: 'Car',
        allocationStatus: 'assigned',
        allocatedFlatId: 'f',
      }),
    ],
  };
  expect(previewImport([input], assigned)[0].status).toBe('skipped');
  expect(
    previewImport([input, { ...input, number: 'C-004' }, { ...input, number: 'C-005' }], data).map(
      (r) => r.status,
    ),
  ).toEqual(['valid', 'valid', 'invalid']);
});
it('deterministically allocates only additional slots and reports insufficient capacity', () => {
  expect(previewAllocation(data, '', 'Car', 1, null).map((r) => r.slotId)).toEqual(['t', 's']);
  const d = {
    ...data,
    slots: [...data.slots, row('u', { allocationStatus: 'assigned', allocatedFlatId: 'f' })],
  };
  expect(previewAllocation(d, '', 'Car', 1, null)[0].status).toBe('skipped');
  expect(previewAllocation(data, '', 'Car', 2, null).map((r) => r.status)).toEqual([
    'valid',
    'valid',
    'invalid',
  ]);
  expect(() => previewAllocation(data, '', 'Car', 3, null)).toThrow();
});
it('escapes CSV report formulas and quoted values', () => {
  expect(reportCsv([['=SUM(1)', 'a"b']])).toBe('"\'=SUM(1)","a""b"');
});
