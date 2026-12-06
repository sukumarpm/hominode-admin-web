import { str, type Row } from './models';
import {
  assignedFlatId,
  buildingLabel,
  flatAllocationCount,
  flatLabel,
  isAssigned,
  parkingCategory,
  slotCategory,
  type ParkingCategory,
} from './parking';
export const bulkLimit = 500;
export interface BulkData {
  buildings: Row[];
  flats: Row[];
  slots: Row[];
  limit: number;
}
export interface ImportRow {
  row: number;
  building: string;
  flat: string;
  number: string;
  category: string;
}
export interface PlanRow extends ImportRow {
  buildingId?: string;
  flatId?: string;
  slotId?: string;
  target?: number;
  status: 'valid' | 'skipped' | 'invalid';
  reason: string;
}
export const normalized = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
export function sequential(
  prefix: string,
  start: number,
  quantity: number,
  padding: number,
): string[] {
  if (
    ![start, quantity, padding].every(Number.isSafeInteger) ||
    start < 0 ||
    quantity < 1 ||
    quantity > bulkLimit ||
    padding < 1 ||
    padding > 10 ||
    !Number.isSafeInteger(start + quantity - 1)
  )
    throw Error('Use a nonnegative start, 1–500 slots and padding from 1–10.');
  const values = Array.from(
    { length: quantity },
    (_, i) => prefix + (start + i).toString().padStart(padding, '0'),
  );
  if (values.some((v) => !v.trim() || v.trim().length > 40))
    throw Error('Slot numbers must contain 1–40 characters.');
  return values;
}
export function csvCells(text: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (quoted) {
        quoted = false;
        closed = true;
      } else if (!cell && !closed) quoted = true;
      else throw Error('Malformed CSV quoting.');
    } else if (!quoted && (c === ',' || c === '\n' || c === '\r')) {
      row.push(cell);
      cell = '';
      closed = false;
      if (c !== ',') {
        records.push(row);
        row = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
      }
    } else {
      if (closed) throw Error('Unexpected content after a CSV quote.');
      cell += c;
    }
  }
  if (quoted) throw Error('Unclosed CSV quote.');
  if (cell || row.length || closed) {
    row.push(cell);
    records.push(row);
  }
  return records;
}
export const template =
  'Building,Flat / Unit,Slot Number,Slot Type\r\nNova,,C-001,Car\r\nNova,N014,TW-001,Two Wheeler\r\n';
export function spreadsheetRows(cells: unknown[][]): ImportRow[] {
  if (cells.length > bulkLimit + 1) throw Error('Import at most 500 rows.');
  const headers = (cells[0] || []).map((v) => normalized(String(v ?? '')).replace(/[^a-z]/g, ''));
  if (
    new Set(headers).size !== headers.length ||
    headers.some((h) => !['building', 'flatunit', 'slotnumber', 'slottype'].includes(h))
  )
    throw Error('Use the template column names without duplicate columns.');
  for (const h of ['building', 'slotnumber', 'slottype'])
    if (!headers.includes(h)) throw Error('Missing required column: ' + h);
  const val = (r: unknown[], h: string) => String(r[headers.indexOf(h)] ?? '').trim();
  return cells.slice(1).flatMap((r, i) => {
    if (r.every((v) => v == null || String(v).trim() === '')) return [];
    if (
      r.length > headers.length &&
      r.slice(headers.length).some((v) => v != null && String(v).trim())
    )
      throw Error(`Row ${i + 2} has extra values.`);
    return [
      {
        row: i + 2,
        building: val(r, 'building'),
        flat: val(r, 'flatunit'),
        number: val(r, 'slotnumber'),
        category: val(r, 'slottype'),
      },
    ];
  });
}
export function previewImport(rows: ImportRow[], data: BulkData, createOnly = false): PlanRow[] {
  if (rows.length > bulkLimit) throw Error('Preview at most 500 records.');
  const seen = new Set<string>(),
    counts = new Map<string, number>();
  return rows.map((input) => {
    const r: PlanRow = { ...input, status: 'valid', reason: '' };
    const fail = (reason: string, status: PlanRow['status'] = 'invalid') => ({
      ...r,
      status,
      reason,
    });
    const bs = data.buildings.filter((b) =>
      [b.id, buildingLabel(b)].some((v) => normalized(v) === normalized(r.building)),
    );
    if (bs.length !== 1) return fail(bs.length ? 'Ambiguous building.' : 'Building not found.');
    r.buildingId = bs[0].id;
    r.building = buildingLabel(bs[0]);
    const category = parkingCategory(r.category);
    if (!category) return fail('Slot Type must be Car or Two Wheeler (Bike/Scooter accepted).');
    r.category = category;
    if (!r.number.trim() || r.number.length > 40)
      return fail('Slot number must contain 1–40 characters.');
    const key = r.buildingId + '|' + normalized(r.number);
    if (seen.has(key)) return fail('Duplicate slot in input.');
    seen.add(key);
    const matches = data.slots.filter(
      (s) =>
        s.data.buildingId === r.buildingId &&
        normalized(str(s.data.slotNumber)) === normalized(r.number),
    );
    if (matches.length > 1) return fail('Ambiguous existing slot.');
    const existing = matches[0];
    r.slotId = existing?.id;
    if (existing && slotCategory(existing.data) !== category)
      return fail('Existing slot has a different category.');
    if (!r.flat) {
      if (existing) return fail('Slot already exists; preserved.', 'skipped');
      r.reason = 'Create unassigned slot.';
      return r;
    }
    const fs = data.flats.filter(
      (f) =>
        f.data.buildingId === r.buildingId &&
        [f.id, flatLabel(f)].some((v) => normalized(v) === normalized(r.flat)),
    );
    if (fs.length !== 1)
      return fail(fs.length ? 'Ambiguous flat / unit.' : 'Flat / unit not found in this building.');
    const flat = fs[0];
    r.flatId = flat.id;
    r.flat = flatLabel(flat);
    if (
      flat.data.isActive === false ||
      ['deleted', 'removed', 'rejected'].includes(str(flat.data.status).toLowerCase())
    )
      return fail('Flat is inactive or unavailable.');
    if (
      existing &&
      (isAssigned(existing.data) || assignedFlatId(existing.data) || str(existing.data.vehicleId))
    )
      return fail('Existing allocation or vehicle association preserved.', 'skipped');
    const count = counts.get(flat.id) ?? flatAllocationCount(data.slots, flat.id);
    if (count >= data.limit) return fail('Flat parking limit reached.');
    counts.set(flat.id, count + 1);
    r.target = data.limit;
    r.reason = existing ? 'Reuse unassigned slot and allocate.' : 'Create slot and allocate.';
    return createOnly ? fail('Flat is not supported in slot creation.') : r;
  });
}
export function previewAllocation(
  data: BulkData,
  building: string,
  category: ParkingCategory,
  target: number,
  selected: string[] | null,
): PlanRow[] {
  if (!Number.isInteger(target) || target < 1 || target > data.limit)
    throw Error(`Target must be from 1 to ${data.limit}.`);
  const flats = data.flats
    .filter(
      (f) =>
        (!building || f.data.buildingId === building) &&
        (!selected || selected.includes(f.id)) &&
        f.data.isActive !== false &&
        !['deleted', 'removed', 'rejected'].includes(str(f.data.status).toLowerCase()),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const pool = data.slots
    .filter(
      (s) =>
        !isAssigned(s.data) &&
        !assignedFlatId(s.data) &&
        !str(s.data.vehicleId) &&
        slotCategory(s.data) === category,
    )
    .sort(
      (a, b) =>
        normalized(str(a.data.slotNumber)).localeCompare(
          normalized(str(b.data.slotNumber)),
          undefined,
          { numeric: true },
        ) || a.id.localeCompare(b.id),
    );
  const plan: PlanRow[] = [];
  for (const f of flats) {
    const b = data.buildings.find((b) => b.id === f.data.buildingId);
    if (!b) continue;
    const base = {
      row: plan.length + 1,
      building: buildingLabel(b),
      buildingId: b.id,
      flat: flatLabel(f),
      flatId: f.id,
      category,
      target,
      number: '',
    };
    const need = target - flatAllocationCount(data.slots, f.id);
    if (need <= 0) {
      plan.push({ ...base, status: 'skipped', reason: 'Flat already meets target.' });
      continue;
    }
    const candidates = pool.filter((s) => s.data.buildingId === b.id);
    if (candidates.length < need) {
      plan.push({
        ...base,
        status: 'invalid',
        reason: `Insufficient capacity: needs ${need}, available ${candidates.length}.`,
      });
      continue;
    }
    for (const s of candidates.slice(0, need)) {
      pool.splice(pool.indexOf(s), 1);
      plan.push({
        ...base,
        row: plan.length + 1,
        number: str(s.data.slotNumber),
        slotId: s.id,
        status: 'valid',
        reason: 'Allocate additional slot.',
      });
    }
  }
  if (plan.length > bulkLimit)
    throw Error('Select fewer flats: at most 500 preview records per run.');
  return plan;
}
export function reportCsv(rows: (string | number)[][]): string {
  return rows
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v)
              .replace(/^[=+@\-\t\r]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(','),
    )
    .join('\r\n');
}
export function downloadCsv(name: string, content: string) {
  const url = URL.createObjectURL(
    new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
