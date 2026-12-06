import { beforeEach, expect, it, vi } from 'vitest';
import { mutateParking } from '../parkingService';
import { makeSession } from './fixtures';
const m = vi.hoisted(() => ({ call: vi.fn(), authority: vi.fn(), get: vi.fn() }));
vi.mock('../firebase', () => ({ call: m.call, firebase: () => ({ db: {} }) }));
vi.mock('../actions', () => ({ currentAuthority: m.authority }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, c: string, id: string) => `${c}/${id}`,
  getDocFromServer: m.get,
}));
beforeEach(() => {
  vi.clearAllMocks();
  m.authority.mockImplementation(async (s) => s);
  m.get.mockResolvedValue({
    exists: () => true,
    data: () => ({ communityId: 'community-1', allocationStatus: 'unassigned' }),
  });
  m.call.mockResolvedValue({ communityId: 'community-1', slotId: 's1' });
});
it('uses the exact six P1 request contracts and unwraps the existing call helper response', async () => {
  const requests = [
    {
      name: 'createParkingSlot',
      payload: { buildingId: 'b1', slotNumber: 'C-16', slotType: 'Car', notes: '' },
    },
    { name: 'allocateParkingSlot', payload: { slotId: 's1', flatId: 'f1', vehicleId: null } },
    { name: 'unallocateParkingSlot', payload: { slotId: 's1' } },
    { name: 'setParkingSlotVehicleAssociation', payload: { slotId: 's1', vehicleId: null } },
    {
      name: 'updateParkingSlotMetadata',
      payload: { slotId: 's1', slotNumber: 'C-17', slotType: 'Two Wheeler', notes: 'Covered' },
    },
    { name: 'deleteParkingSlot', payload: { slotId: 's1' } },
  ] as const;
  for (const request of requests) {
    expect(await mutateParking(makeSession('admin'), request)).toMatchObject({ slotId: 's1' });
    expect(m.call).toHaveBeenLastCalledWith(request.name, request.payload);
  }
  expect(m.get.mock.calls.map(([path]) => path)).toEqual([
    'buildings/b1',
    ...Array(5).fill('parkingSlots/s1'),
  ]);
});
it('rejects resident and Super Admin access before reads or calls', async () => {
  for (const session of [makeSession(), { ...makeSession('admin'), role: 'superAdmin' as const }])
    await expect(
      mutateParking(session, { name: 'deleteParkingSlot', payload: { slotId: 's1' } }),
    ).rejects.toThrow(/Community Admin/);
  expect(m.get).not.toHaveBeenCalled();
  expect(m.call).not.toHaveBeenCalled();
});
it.each([
  { allocationStatus: 'assigned' },
  { allocationStatus: 'assigned', vehicleId: null },
  { status: 'occupied' },
  { allocationStatus: 'unassigned', flatId: 'f1' },
  { allocationStatus: 'unassigned', vehicleId: 'v1' },
])('prevents assigned or uncleared slot deletion using current server data %j', async (data) => {
  m.get.mockResolvedValue({
    exists: () => true,
    data: () => ({ communityId: 'community-1', ...data }),
  });
  await expect(
    mutateParking(makeSession('admin'), { name: 'deleteParkingSlot', payload: { slotId: 's1' } }),
  ).rejects.toThrow(/unassigned/);
  expect(m.call).not.toHaveBeenCalled();
});
it('rejects foreign resources and a revoked or switched community', async () => {
  m.get.mockResolvedValueOnce({ exists: () => true, data: () => ({ communityId: 'community-2' }) });
  await expect(
    mutateParking(makeSession('admin'), { name: 'deleteParkingSlot', payload: { slotId: 's1' } }),
  ).rejects.toThrow(/outside/);
  const s = makeSession('admin');
  m.authority.mockResolvedValueOnce(s).mockResolvedValueOnce({ ...s, community: s.communities[1] });
  await expect(
    mutateParking(s, { name: 'deleteParkingSlot', payload: { slotId: 's1' } }),
  ).rejects.toThrow(/access changed/);
  expect(m.call).not.toHaveBeenCalled();
});
it('preserves backend validation errors without retrying', async () => {
  const error = Object.assign(Error('Vehicle is already associated with another parking slot.'), {
    code: 'functions/already-exists',
  });
  m.call.mockRejectedValue(error);
  await expect(
    mutateParking(makeSession('admin'), {
      name: 'allocateParkingSlot',
      payload: { slotId: 's1', flatId: 'f1', vehicleId: 'v1' },
    }),
  ).rejects.toBe(error);
  expect(m.call).toHaveBeenCalledTimes(1);
});
it('cancels preflight on screen unmount without sending a late write', async () => {
  const s = makeSession('admin'),
    controller = new AbortController();
  let finish!: (value: typeof s) => void;
  m.authority.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pending = mutateParking(
    s,
    { name: 'deleteParkingSlot', payload: { slotId: 's1' } },
    controller.signal,
  );
  controller.abort();
  finish(s);
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(m.call).not.toHaveBeenCalled();
});
it('rejects mismatched response communities', async () => {
  m.call.mockResolvedValue({ communityId: 'community-2', slotId: 's1' });
  await expect(
    mutateParking(makeSession('admin'), { name: 'deleteParkingSlot', payload: { slotId: 's1' } }),
  ).rejects.toThrow(/response/);
});
