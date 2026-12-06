import { doc, getDocFromServer } from 'firebase/firestore';
import { currentAuthority } from './actions';
import { firebase, call } from './firebase';
import { assertScope } from './policy';
import { assignedFlatId, isAssigned, type ParkingCategory } from './parking';
import { str, type Session } from './models';

type ParkingRequest =
  | {
      name: 'createParkingSlot';
      payload: { buildingId: string; slotNumber: string; slotType: ParkingCategory; notes: string };
    }
  | {
      name: 'allocateParkingSlot';
      payload: { slotId: string; flatId: string; vehicleId: string | null };
    }
  | { name: 'unallocateParkingSlot' | 'deleteParkingSlot'; payload: { slotId: string } }
  | {
      name: 'setParkingSlotVehicleAssociation';
      payload: { slotId: string; vehicleId: string | null };
    }
  | {
      name: 'updateParkingSlotMetadata';
      payload: { slotId: string; slotNumber: string; slotType: ParkingCategory; notes: string };
    };
export interface ParkingResponse {
  communityId: string;
  slotId: string;
  slotNumber: string;
  allocationStatus?: 'assigned' | 'unassigned';
  vehicleId?: string | null;
  flatId?: string;
  deleted?: boolean;
}
export function requireParkingAdmin(session: Session): string {
  if (session.role !== 'admin' || session.profile.role !== 'admin')
    throw Error('A Community Admin is required.');
  return assertScope(session);
}
/** P1 payloads intentionally exclude communityId: the backend derives authority from the resource. */
export async function mutateParking(
  session: Session,
  request: ParkingRequest,
  signal?: AbortSignal,
): Promise<ParkingResponse> {
  const communityId = requireParkingAdmin(session);
  const check = () => {
    if (signal?.aborted) throw new DOMException('Parking action cancelled.', 'AbortError');
    if (requireParkingAdmin(session) !== communityId)
      throw Error('Community access changed. Reopen Parking.');
  };
  check();
  const authority = await currentAuthority(session);
  check();
  if (requireParkingAdmin(authority) !== communityId)
    throw Error('Community access changed. Reopen Parking.');
  const creating = request.name === 'createParkingSlot';
  const id = 'slotId' in request.payload ? request.payload.slotId : request.payload.buildingId;
  if (!id || id.includes('/') || id.length > 128)
    throw Error('A valid parking resource is required.');
  const snapshot = await getDocFromServer(
    doc(firebase().db, creating ? 'buildings' : 'parkingSlots', id),
  );
  check();
  const data = snapshot.data();
  if (!snapshot.exists() || !data || data.communityId !== communityId)
    throw Error('Parking resource is unavailable or outside the selected community.');
  if (
    request.name === 'deleteParkingSlot' &&
    (isAssigned(data) || assignedFlatId(data) || str(data.vehicleId))
  )
    throw Error('Parking slot must be unassigned and its vehicle cleared before deletion.');
  // Recheck revocation after the resource read; unmount/tenant changes cancel pending preflight.
  if (requireParkingAdmin(await currentAuthority(session)) !== communityId)
    throw Error('Community access changed. Reopen Parking.');
  check();
  const result = await call<ParkingResponse>(request.name, request.payload);
  check();
  if (result.communityId !== communityId || !result.slotId || (!creating && result.slotId !== id))
    throw Error('Parking response could not be verified. Refresh before continuing.');
  return result;
}
