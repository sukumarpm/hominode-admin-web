// Offline preview adapter. Mutations are deliberately disabled.
import type { Session } from '../src/models';
import { parkingFixture } from './parkingFixture';
export async function loadBulkData(session: Session) {
  return {
    buildings: parkingFixture(session, 'buildings')!.rows,
    flats: parkingFixture(session, 'units')!.rows,
    slots: parkingFixture(session, 'parking')!.rows,
    limit: 2,
  };
}
export async function executeBulk(): Promise<never> {
  throw Error('Bulk mutations are disabled in the offline browser harness.');
}
