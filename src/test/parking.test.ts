import { expect, it } from 'vitest';
import {
  assignedFlatId,
  availableVehicles,
  filterParking,
  flatAllocationCount,
  isAssigned,
  parkingCategory,
  parkingLimit,
  parkingSummary,
} from '../parking';
import type { Row } from '../models';
const row = (id: string, data: Row['data']): Row => ({ id, data });
const slots = [
  row('s1', {
    slotNumber: 'C-12',
    slotType: 'Car',
    allocationStatus: 'assigned',
    allocatedFlatId: 'f1',
  }),
  row('s2', {
    slotNumber: 'TW-03',
    slotType: 'Bike',
    status: 'occupied',
    flatId: 'f1',
    vehicleId: 'v2',
  }),
  row('s3', {
    slotNumber: 'C-15',
    slotCategory: 'Car',
    allocationStatus: 'unassigned',
    status: 'occupied',
    buildingId: 'b1',
  }),
];
it('counts flat assignments independently of vehicle presence and normalizes P1/legacy status', () => {
  expect(parkingSummary(slots)).toEqual({
    total: 3,
    assigned: 2,
    unassigned: 1,
    car: 2,
    twoWheeler: 1,
  });
  expect(isAssigned(slots[0].data)).toBe(true);
  expect(isAssigned(slots[2].data)).toBe(false);
  expect(flatAllocationCount(slots, 'f1')).toBe(2);
  expect(assignedFlatId({ unitId: 'canonical-flat' })).toBe('canonical-flat');
});
it('uses P1 category and configured limit compatibility', () => {
  expect(
    ['Car', 'Two Wheeler', 'Bike', 'Scooter', 'two_wheeler', 'twowheeler'].map(parkingCategory),
  ).toEqual(['Car', 'Two Wheeler', 'Two Wheeler', 'Two Wheeler', 'Two Wheeler', 'Two Wheeler']);
  expect(parkingCategory('Truck')).toBeNull();
  expect(parkingLimit({})).toBe(2);
  expect(parkingLimit({ parkingSettings: { maxSlotsPerFlat: 4 }, maxParkingSlotsPerFlat: 3 })).toBe(
    4,
  );
  expect(parkingLimit({ parkingSettings: { maxSlotsPerFlat: 0 }, maxParkingSlotsPerFlat: 3 })).toBe(
    3,
  );
  expect(parkingLimit({ maxParkingSlotsPerFlat: 99 })).toBe(20);
});
it('searches labels, canonical IDs and registrations and intersects filters', () => {
  const buildings = [row('b1', { name: 'Nova' })],
    flats = [row('f1', { flatLabel: 'N014' })];
  const vehicles = [row('v2', { vehicleNumber: 'TN 09 CD 5678' })];
  const filter = { search: '', building: '', category: '', status: '' };
  expect(
    filterParking(slots, buildings, flats, vehicles, { ...filter, search: 'n014' }).map(
      (r) => r.id,
    ),
  ).toEqual(['s1', 's2']);
  expect(
    filterParking(slots, buildings, flats, vehicles, { ...filter, search: 'Nova' }).map(
      (r) => r.id,
    ),
  ).toEqual(['s3']);
  expect(
    filterParking(slots, buildings, flats, vehicles, { ...filter, search: 'cd 5678' }).map(
      (r) => r.id,
    ),
  ).toEqual(['s2']);
  expect(
    filterParking(slots, buildings, flats, vehicles, {
      ...filter,
      search: 'C-',
      category: 'Car',
      status: 'unassigned',
      building: 'b1',
    }).map((r) => r.id),
  ).toEqual(['s3']);
});
it('offers only flat-compatible vehicles and excludes vehicles already associated elsewhere', () => {
  const flat = row('f1', { residentUid: 'resident-1' }),
    slot = slots[0];
  const vehicles = [
    row('direct', { flatId: 'f1', vehicleType: 'Car' }),
    row('occupant', { ownerId: 'resident-1', type: 'Car' }),
    row('profile', { userId: 'resident-2', type: 'Car' }),
    row('authorized', { authorizedFlatIds: ['f1'], type: 'Car' }),
    row('wrong-type', { flatId: 'f1', type: 'Scooter' }),
    row('foreign', { flatId: 'f2', type: 'Car' }),
    row('used', { flatId: 'f1', type: 'Car' }),
  ];
  const residents = [row('resident-2', { flatId: 'f1' })];
  expect(
    availableVehicles(
      vehicles,
      flat,
      residents,
      [...slots, row('s4', { allocationStatus: 'assigned', vehicleId: 'used' })],
      slot,
    ).map((r) => r.id),
  ).toEqual(['direct', 'occupant', 'profile', 'authorized']);
  expect(
    availableVehicles(
      [row('bike', { flatId: 'f1', type: 'Scooter' })],
      flat,
      [],
      slots,
      slots[1],
    ).map((r) => r.id),
  ).toEqual(['bike']);
});
