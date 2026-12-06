// Synthetic parking data for the offline browser harness; no Firebase operations.
import type { Module, Resource } from '../src/data';
import type { Data, Session } from '../src/models';
export function parkingFixture(session: Session, module: Module): Resource | null {
  const fixtures: Partial<Record<Module, Data[]>> = {
    parking: [
      {
        slotNumber: 'C-12',
        slotCategory: 'Car',
        buildingId: 'buildings-0',
        allocationStatus: 'assigned',
        allocatedFlatId: 'units-0',
        allocatedUnitLabel: 'N014',
        vehicleId: 'vehicles-0',
        vehicleNumber: 'TN 01 AB 1234',
      },
      {
        slotNumber: 'TW-03',
        slotType: 'Bike',
        buildingId: 'buildings-0',
        allocationStatus: 'assigned',
        allocatedFlatId: 'units-0',
        vehicleId: 'vehicles-1',
        vehicleNumber: 'TN 09 CD 5678',
      },
      {
        slotNumber: 'C-15',
        slotCategory: 'Car',
        buildingId: 'buildings-0',
        allocationStatus: 'assigned',
        allocatedFlatId: 'units-1',
        allocatedUnitLabel: 'N015',
      },
      {
        slotNumber: 'C-16',
        slotCategory: 'Car',
        buildingId: 'buildings-0',
        allocationStatus: 'unassigned',
      },
    ],
    buildings: [{ name: 'Nova' }, { name: 'Aster' }],
    units: [
      { buildingId: 'buildings-0', flatLabel: 'N014' },
      { buildingId: 'buildings-0', flatLabel: 'N015' },
      { buildingId: 'buildings-1', flatLabel: 'A102' },
    ],
    vehicles: [
      { vehicleNumber: 'TN 01 AB 1234', vehicleType: 'Car', flatId: 'units-0' },
      { vehicleNumber: 'TN 09 CD 5678', vehicleType: 'Scooter', flatId: 'units-0' },
      { vehicleNumber: 'TN 02 ZZ 1111', vehicleType: 'Car', flatId: 'units-1' },
    ],
  };
  const items = fixtures[module];
  return items
    ? {
        rows: items.map((data, i) => ({
          id: module + '-' + i,
          data: { ...data, communityId: session.community?.id },
        })),
        loading: false,
        error: '',
      }
    : null;
}
