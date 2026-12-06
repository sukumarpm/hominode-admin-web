import { beforeEach, expect, it, vi } from 'vitest';
import { executeBulk } from '../parkingBulkService';
import { makeSession } from './fixtures';
const m = vi.hoisted(() => ({ call: vi.fn(), mutate: vi.fn(), get: vi.fn(), authority: vi.fn() }));
vi.mock('../firebase', () => ({ call: m.call, firebase: () => ({ db: {} }) }));
vi.mock('../actions', () => ({ currentAuthority: m.authority }));
vi.mock('../parkingService', async () => ({
  ...(await vi.importActual<typeof import('../parkingService')>('../parkingService')),
  mutateParking: m.mutate,
}));
vi.mock('firebase/firestore', () => ({
  documentId: () => '__name__',
  collection: (_db: unknown, n: string) => n,
  where: () => null,
  query: (n: string) => n,
  getDocsFromServer: m.get,
}));
let assigned = false,
  exists = false;
const record = {
  row: 1,
  building: 'Nova',
  buildingId: 'b',
  flat: 'N014',
  flatId: 'f',
  number: 'C-001',
  category: 'Car',
  target: 1,
  status: 'valid' as const,
  reason: '',
};
beforeEach(() => {
  vi.clearAllMocks();
  assigned = false;
  exists = false;
  m.authority.mockImplementation(async (s) => s);
  m.get.mockImplementation(async (name) => ({
    docs: (name === 'buildings'
      ? [{ id: 'b', name: 'Nova' }]
      : name === 'flats'
        ? [{ id: 'f', buildingId: 'b' }]
        : exists
          ? [
              {
                id: 's',
                buildingId: 'b',
                slotNumber: 'C-001',
                slotType: 'Car',
                allocationStatus: assigned ? 'assigned' : 'unassigned',
                allocatedFlatId: assigned ? 'f' : null,
              },
            ]
          : []
    ).map(({ id, ...d }) => ({ id, data: () => ({ communityId: 'community-1', ...d }) })),
  }));
  m.mutate.mockImplementation(async () => {
    exists = true;
    return { slotId: 's' };
  });
  m.call.mockResolvedValue({ slotId: 's', communityId: 'community-1', flatId: 'f' });
});
it('reports partial creation failure and safely reuses the slot on retry', async () => {
  m.call.mockRejectedValueOnce(Error('Unavailable'));
  const first = await executeBulk(
    makeSession('admin'),
    [record],
    () => {},
    new AbortController().signal,
  );
  expect(first[0]).toMatchObject({
    created: true,
    allocated: false,
    status: 'failed',
    slotId: 's',
  });
  const retry = await executeBulk(
    makeSession('admin'),
    [record],
    () => {},
    new AbortController().signal,
  );
  expect(retry[0]).toMatchObject({ created: false, allocated: true, status: 'success' });
  expect(m.mutate).toHaveBeenCalledTimes(1);
  expect(m.call).toHaveBeenLastCalledWith('allocateParkingSlotIfNeeded', {
    slotId: 's',
    flatId: 'f',
    targetTotal: 1,
    slotType: 'Car',
    buildingId: 'b',
  });
});
it('preserves assignments that changed after preview', async () => {
  assigned = true;
  exists = true;
  const r = await executeBulk(
    makeSession('admin'),
    [record],
    () => {},
    new AbortController().signal,
  );
  expect(r[0].status).toBe('skipped');
  expect(m.call).not.toHaveBeenCalled();
});
it('does not mutate skipped preview rows or aborts', async () => {
  await executeBulk(
    makeSession('admin'),
    [{ ...record, status: 'invalid' }],
    () => {},
    new AbortController().signal,
  );
  const c = new AbortController();
  c.abort();
  await executeBulk(makeSession('admin'), [record], () => {}, c.signal);
  expect(m.call).not.toHaveBeenCalled();
  expect(m.mutate).not.toHaveBeenCalled();
});
