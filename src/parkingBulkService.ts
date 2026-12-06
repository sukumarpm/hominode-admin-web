import { collection, documentId, getDocsFromServer, query, where } from 'firebase/firestore';
import { currentAuthority } from './actions';
import { call, firebase } from './firebase';
import { mutateParking, requireParkingAdmin, type ParkingResponse } from './parkingService';
import {
  assignedFlatId,
  flatAllocationCount,
  isAssigned,
  parkingLimit,
  slotCategory,
} from './parking';
import { str, type Row, type Session } from './models';
import { normalized, type BulkData, type PlanRow } from './parkingBulk';
export async function loadBulkData(session: Session, buildingId?: string): Promise<BulkData> {
  const id = requireParkingAdmin(session);
  const fresh = await currentAuthority(session);
  if (requireParkingAdmin(fresh) !== id) throw Error('Community access changed.');
  const lists = await Promise.all(
    ['buildings', 'flats', 'parkingSlots'].map(async (name) => {
      const snap = await getDocsFromServer(
        query(
          collection(firebase().db, name),
          where('communityId', '==', id),
          ...(buildingId
            ? [where(name === 'buildings' ? documentId() : 'buildingId', '==', buildingId)]
            : []),
        ),
      );
      return snap.docs
        .map((d) => ({ id: d.id, data: d.data() }))
        .filter((r) => r.data.communityId === id) as Row[];
    }),
  );
  return {
    buildings: lists[0],
    flats: lists[1],
    slots: lists[2],
    limit: parkingLimit(fresh.community!.data),
  };
}
export interface BulkResult {
  record: PlanRow;
  created: boolean;
  allocated: boolean;
  status: 'success' | 'skipped' | 'failed';
  reason: string;
  slotId?: string;
}
export async function executeBulk(
  session: Session,
  rows: PlanRow[],
  progress: (results: BulkResult[]) => void,
  signal: AbortSignal,
  allocationOnly = false,
): Promise<BulkResult[]> {
  const id = requireParkingAdmin(session),
    results: BulkResult[] = [];
  const check = () => {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (requireParkingAdmin(session) !== id) throw Error('Community changed.');
  };
  // One record at a time bounds writes and preserves deterministic ordering.
  for (const record of rows) {
    if (signal.aborted) break;
    const result: BulkResult = {
      record,
      created: false,
      allocated: false,
      status: 'skipped',
      reason: record.reason,
    };
    try {
      check();
      if (record.status !== 'valid') {
        results.push(result);
        progress([...results]);
        continue;
      }
      const data = await loadBulkData(session, record.buildingId);
      check();
      const b = data.buildings.find((b) => b.id === record.buildingId),
        f = data.flats.find((f) => f.id === record.flatId);
      if (
        !b ||
        (record.flatId &&
          (!f ||
            f.data.buildingId !== b.id ||
            f.data.isActive === false ||
            ['deleted', 'removed', 'rejected'].includes(str(f.data.status).toLowerCase())))
      )
        throw Error('Building or flat is no longer available.');
      const matches = data.slots.filter(
        (s) =>
          s.data.buildingId === b.id &&
          normalized(str(s.data.slotNumber)) === normalized(record.number),
      );
      if (matches.length > 1) throw Error('Ambiguous existing slot.');
      let slot = matches[0];
      if (
        slot &&
        (slotCategory(slot.data) !== record.category ||
          (record.slotId && record.slotId !== slot.id))
      )
        throw Error('Slot changed since preview.');
      if (
        slot &&
        (isAssigned(slot.data) || assignedFlatId(slot.data) || str(slot.data.vehicleId))
      ) {
        result.reason = 'Existing assignment preserved.';
      } else if (
        record.flatId &&
        flatAllocationCount(data.slots, record.flatId) >=
          Math.min(record.target ?? data.limit, data.limit)
      ) {
        result.reason = 'Flat already meets target or limit.';
      } else {
        if (!slot) {
          if (allocationOnly) throw Error('Previewed slot is no longer available.');
          const made = await mutateParking(
            session,
            {
              name: 'createParkingSlot',
              payload: {
                buildingId: b.id,
                slotNumber: record.number,
                slotType: record.category as 'Car' | 'Two Wheeler',
                notes: '',
              },
            },
            signal,
          );
          result.created = true;
          slot = { id: made.slotId, data: {} };
        }
        result.slotId = slot.id;
        check();
        if (record.flatId) {
          const authority = await currentAuthority(session);
          check();
          if (requireParkingAdmin(authority) !== id) throw Error('Community access changed.');
          const response = await call<ParkingResponse>('allocateParkingSlotIfNeeded', {
            slotId: slot.id,
            flatId: record.flatId,
            targetTotal: Math.min(record.target ?? data.limit, data.limit),
            slotType: record.category,
            buildingId: b.id,
          });
          if (
            response.communityId !== id ||
            response.slotId !== slot.id ||
            response.flatId !== record.flatId
          )
            throw Error('Allocation response could not be verified. Refresh before retrying.');
          result.allocated = true;
        }
        result.status = result.created || result.allocated ? 'success' : 'skipped';
        result.reason = result.allocated
          ? 'Allocated without a vehicle.'
          : result.created
            ? 'Created unassigned slot.'
            : 'Existing slot preserved.';
      }
    } catch (e) {
      result.status = 'failed';
      result.reason =
        (result.created ? 'Created slot; allocation was not confirmed. ' : '') +
        (e instanceof Error ? e.message : 'Operation failed.');
    }
    results.push(result);
    progress([...results]);
  }
  return results;
}
