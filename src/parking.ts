import { first, str, strings, type Data, type Row } from './models';

export type ParkingCategory = 'Car' | 'Two Wheeler';
export function parkingCategory(value: unknown): ParkingCategory | null {
  const name = str(value).toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (name === 'car') return 'Car';
  return ['two wheeler', 'twowheeler', 'bike', 'scooter'].includes(name) ? 'Two Wheeler' : null;
}
export const slotCategory = (d: Data) =>
  parkingCategory(d.slotCategory) || parkingCategory(d.slotType);
export function isAssigned(d: Data): boolean {
  const state = str(d.allocationStatus).toLowerCase();
  return (
    state === 'assigned' || (state !== 'unassigned' && str(d.status).toLowerCase() === 'occupied')
  );
}
export const assignedFlatId = (d: Data) => first(d, ['allocatedFlatId', 'flatId', 'unitId']);
export const vehicleNumber = (d: Data) =>
  first(d, ['vehicleNumber', 'plateNumber', 'registrationNumber']);
export const buildingLabel = (r: Row) => first(r.data, ['buildingName', 'name'], r.id);
export const flatLabel = (r: Row) =>
  first(r.data, ['flatLabel', 'unitId', 'flatId', 'unitLabel', 'flatNumber'], r.id);
export function parkingLimit(d: Data): number {
  const setting = (d.parkingSettings as Data | undefined)?.maxSlotsPerFlat;
  for (const value of [setting, d.maxParkingSlotsPerFlat])
    if (typeof value === 'number' && Number.isInteger(value) && value > 0)
      return Math.min(value, 20);
  return 2;
}
export function parkingSummary(rows: Row[]) {
  const assigned = rows.filter((r) => isAssigned(r.data)).length;
  return {
    total: rows.length,
    assigned,
    unassigned: rows.length - assigned,
    car: rows.filter((r) => slotCategory(r.data) === 'Car').length,
    twoWheeler: rows.filter((r) => slotCategory(r.data) === 'Two Wheeler').length,
  };
}
export function flatAllocationCount(rows: Row[], flatId: string) {
  return rows.filter((r) => isAssigned(r.data) && assignedFlatId(r.data) === flatId).length;
}
export function availableVehicles(
  vehicles: Row[],
  flat: Row | undefined,
  residents: Row[],
  slots: Row[],
  slot: Row,
): Row[] {
  if (!flat) return [];
  const occupantIds = [
    str(flat.data.residentUserId),
    str(flat.data.residentUid),
    ...strings(flat.data.residentIds),
  ];
  return vehicles.filter((v) => {
    const d = v.data;
    if ((parkingCategory(d.vehicleType) || parkingCategory(d.type)) !== slotCategory(slot.data))
      return false;
    if (slots.some((s) => s.id !== slot.id && isAssigned(s.data) && str(s.data.vehicleId) === v.id))
      return false;
    const ownerId = first(d, ['userId', 'ownerId', 'residentId', 'uid']);
    const owner = residents.find((r) => r.id === ownerId);
    return (
      [
        str(d.flatId),
        str(d.unitId),
        str(d.assignedFlatId),
        ...strings(d.authorizedFlatIds),
        ...strings(d.authorizedUnitIds),
        ...strings(d.authorizedFlats),
      ].includes(flat.id) ||
      (!!ownerId && occupantIds.includes(ownerId)) ||
      (!!owner && [str(owner.data.flatId), str(owner.data.unitId)].includes(flat.id))
    );
  });
}
export function filterParking(
  rows: Row[],
  buildings: Row[],
  flats: Row[],
  vehicles: Row[],
  filters: {
    search: string;
    building: string;
    category: string;
    status: string;
  },
) {
  const term = filters.search.trim().toLowerCase();
  return rows
    .filter(({ data: d }) => {
      if (filters.building && d.buildingId !== filters.building) return false;
      if (filters.category && slotCategory(d) !== filters.category) return false;
      if (filters.status && (isAssigned(d) ? 'assigned' : 'unassigned') !== filters.status)
        return false;
      const building = buildings.find((r) => r.id === d.buildingId);
      const flat = flats.find((r) => r.id === assignedFlatId(d));
      const vehicle = vehicles.find((r) => r.id === d.vehicleId);
      return (
        !term ||
        [
          str(d.slotNumber),
          str(d.buildingId),
          building && buildingLabel(building),
          assignedFlatId(d),
          str(d.allocatedUnitLabel),
          flat && flatLabel(flat),
          vehicleNumber(d),
          vehicle && vehicleNumber(vehicle.data),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(term)
      );
    })
    .sort((a, b) =>
      str(a.data.slotNumber).localeCompare(str(b.data.slotNumber), undefined, { numeric: true }),
    );
}
