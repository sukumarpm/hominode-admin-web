import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ParkingManagement } from '../ParkingManagement';
import { AuthContext } from '../session';
import { makeSession } from './fixtures';
import type { Row, Session } from '../models';
const m = vi.hoisted(() => ({ rows: vi.fn(), mutate: vi.fn() }));
vi.mock('../data', () => ({ useRows: m.rows }));
vi.mock('../parkingService', async () => ({
  ...(await vi.importActual<typeof import('../parkingService')>('../parkingService')),
  mutateParking: m.mutate,
}));
vi.mock('../firebase', () => ({
  firebase: () => {
    throw Error('No live Firebase in parking tests');
  },
  call: vi.fn(),
}));
const row = (id: string, data: Row['data']): Row => ({
  id,
  data: { communityId: 'community-1', ...data },
});
let resources: Record<string, { rows: Row[]; loading: boolean; error: string }>;
function mount(session: Session = makeSession('admin')) {
  return render(
    <MemoryRouter>
      <AuthContext
        value={{
          session,
          loading: false,
          error: '',
          authenticated: true,
          signOut: vi.fn(),
          switchCommunity: vi.fn(),
        }}
      >
        <ParkingManagement />
      </AuthContext>
    </MemoryRouter>,
  );
}
const slot = (number: string) => screen.getByRole('article', { name: `Parking slot ${number}` });
beforeEach(() => {
  vi.clearAllMocks();
  const data: Record<string, Row[]> = {
    parking: [
      row('s1', {
        slotNumber: 'C-12',
        slotType: 'Car',
        buildingId: 'b1',
        allocationStatus: 'assigned',
        allocatedFlatId: 'f1',
        vehicleId: 'v1',
        vehicleNumber: 'TN 01 AB 1234',
      }),
      row('s2', {
        slotNumber: 'TW-03',
        slotType: 'Bike',
        buildingId: 'b1',
        allocationStatus: 'assigned',
        allocatedFlatId: 'f1',
        vehicleId: 'v2',
      }),
      row('s3', {
        slotNumber: 'C-15',
        slotType: 'Car',
        buildingId: 'b1',
        allocationStatus: 'assigned',
        allocatedFlatId: 'f2',
      }),
      row('s4', {
        slotNumber: 'C-16',
        slotType: 'Car',
        buildingId: 'b1',
        allocationStatus: 'unassigned',
      }),
    ],
    buildings: [row('b1', { name: 'Nova' }), row('b2', { name: 'Aster' })],
    units: [
      row('f1', { buildingId: 'b1', flatLabel: 'N014' }),
      row('f2', { buildingId: 'b1', flatLabel: 'N015' }),
      row('f3', { buildingId: 'b2', flatLabel: 'A102' }),
    ],
    vehicles: [
      row('v1', { flatId: 'f1', vehicleType: 'Car', vehicleNumber: 'TN 01 AB 1234' }),
      row('v2', { flatId: 'f1', vehicleType: 'Scooter', vehicleNumber: 'TN 09 CD 5678' }),
      row('v3', { flatId: 'f2', type: 'Car', vehicleNumber: 'TN 02 ZZ 1111' }),
    ],
    residents: [],
  };
  resources = Object.fromEntries(
    Object.entries(data).map(([k, rows]) => [k, { rows, loading: false, error: '' }]),
  );
  m.rows.mockImplementation((_session, module) => resources[module]);
  m.mutate.mockResolvedValue({ communityId: 'community-1', slotId: 's4' });
});
it('renders actual summary counts, category illustrations and assigned slots without vehicles', () => {
  mount();
  const summary = screen.getByRole('region', { name: 'Parking summary' });
  for (const [label, count] of [
    ['Total Slots', '4'],
    ['Assigned', '3'],
    ['Unassigned', '1'],
    ['Car Slots', '3'],
    ['Two Wheeler', '1'],
  ])
    expect(within(summary).getByText(label).parentElement).toHaveTextContent(count);
  expect(within(slot('C-12')).getByRole('img', { name: 'Top view car' })).toBeInTheDocument();
  expect(
    within(slot('TW-03')).getByRole('img', { name: 'Top view two wheeler' }),
  ).toBeInTheDocument();
  expect(
    within(slot('C-15')).getByRole('img', { name: 'Empty parking space' }),
  ).toBeInTheDocument();
  expect(within(slot('C-15')).getByText('Assigned')).toBeInTheDocument();
  expect(within(slot('C-15')).getByText('N015')).toBeInTheDocument();
  expect(
    within(slot('C-15')).queryByRole('button', { name: 'Delete Slot' }),
  ).not.toBeInTheDocument();
  expect(within(slot('C-16')).getByRole('button', { name: 'Delete Slot' })).toBeInTheDocument();
});
it('assigns a canonical flat without a vehicle and shows its count and limit', async () => {
  mount();
  fireEvent.click(within(slot('C-16')).getByRole('button', { name: 'Assign Parking' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('combobox', { name: 'Building' })).toHaveValue('b1');
  expect(within(dialog).queryByRole('option', { name: 'A102' })).not.toBeInTheDocument();
  fireEvent.change(within(dialog).getByRole('combobox', { name: 'Flat / Unit' }), {
    target: { value: 'f2' },
  });
  expect(within(dialog).getByRole('status')).toHaveTextContent('1 / 2');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Assign Slot' }));
  await waitFor(() =>
    expect(m.mutate).toHaveBeenCalledWith(
      expect.anything(),
      { name: 'allocateParkingSlot', payload: { slotId: 's4', flatId: 'f2', vehicleId: null } },
      expect.any(AbortSignal),
    ),
  );
  await screen.findByText('Parking updated successfully.');
  expect(
    m.rows.mock.calls.some(([, module, revision]) => module === 'parking' && revision === 1),
  ).toBe(true);
});
it('disables assigning a flat at its configured limit', () => {
  mount();
  fireEvent.click(within(slot('C-16')).getByRole('button', { name: 'Assign Parking' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Flat / Unit' }), {
    target: { value: 'f1' },
  });
  expect(screen.getByRole('status')).toHaveTextContent('2 / 2');
  expect(screen.getByRole('button', { name: 'Assign Slot' })).toBeDisabled();
});
it('allows selecting a compatible vehicle and surfaces backend errors', async () => {
  m.mutate.mockRejectedValue(Error('Vehicle is already associated with another parking slot.'));
  mount();
  fireEvent.click(within(slot('C-16')).getByRole('button', { name: 'Assign Parking' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Flat / Unit' }), {
    target: { value: 'f2' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: 'Associate vehicle (optional)' }), {
    target: { value: 'v3' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Assign Slot' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Vehicle is already associated');
  expect(m.mutate).toHaveBeenCalledWith(
    expect.anything(),
    { name: 'allocateParkingSlot', payload: { slotId: 's4', flatId: 'f2', vehicleId: 'v3' } },
    expect.anything(),
  );
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});
it('creates and edits only P1 metadata fields', async () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Add Parking Slot' }));
  fireEvent.change(within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Building' }), {
    target: { value: 'b1' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Slot number' }), {
    target: { value: 'TW-16' },
  });
  fireEvent.change(
    within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Parking category' }),
    { target: { value: 'Two Wheeler' } },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Create Slot' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(m.mutate).toHaveBeenLastCalledWith(
    expect.anything(),
    {
      name: 'createParkingSlot',
      payload: { buildingId: 'b1', slotNumber: 'TW-16', slotType: 'Two Wheeler', notes: '' },
    },
    expect.anything(),
  );
  fireEvent.click(within(slot('C-15')).getByRole('button', { name: 'Edit Slot' }));
  expect(
    within(screen.getByRole('dialog')).queryByRole('combobox', { name: 'Building' }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Slot number' }), {
    target: { value: 'C-17' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(m.mutate).toHaveBeenLastCalledWith(
      expect.anything(),
      {
        name: 'updateParkingSlotMetadata',
        payload: { slotId: 's3', slotNumber: 'C-17', slotType: 'Car', notes: '' },
      },
      expect.anything(),
    ),
  );
});
it('views flat allocation and independently removes a vehicle without unassigning the flat', async () => {
  mount();
  fireEvent.click(within(slot('C-15')).getByRole('button', { name: 'View allocation' }));
  expect(within(screen.getByRole('dialog')).getByText('N015')).toBeInTheDocument();
  expect(within(screen.getByRole('dialog')).getByText('No associated vehicle')).toBeInTheDocument();
  expect(
    within(screen.getByRole('dialog')).queryByRole('button', { name: 'Save changes' }),
  ).not.toBeInTheDocument();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
  fireEvent.click(within(slot('C-12')).getByRole('button', { name: 'Change / remove vehicle' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Associate vehicle (optional)' }), {
    target: { value: '' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(m.mutate).toHaveBeenCalledWith(
      expect.anything(),
      { name: 'setParkingSlotVehicleAssociation', payload: { slotId: 's1', vehicleId: null } },
      expect.anything(),
    ),
  );
});
it.each([
  ['C-12', 'Unassign Parking', 'Unassign Slot', 'unallocateParkingSlot', 's1'],
  ['C-16', 'Delete Slot', 'Delete Slot', 'deleteParkingSlot', 's4'],
])('confirms %s %s', async (number, open, confirm, name, slotId) => {
  mount();
  fireEvent.click(within(slot(number)).getByRole('button', { name: open }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: confirm }));
  await waitFor(() =>
    expect(m.mutate).toHaveBeenCalledWith(
      expect.anything(),
      { name, payload: { slotId } },
      expect.anything(),
    ),
  );
});
it('prevents duplicate submissions while a request is pending', async () => {
  let finish!: (v: unknown) => void;
  m.mutate.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  mount();
  fireEvent.click(within(slot('C-16')).getByRole('button', { name: 'Delete Slot' }));
  const button = within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete Slot' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(button).toBeDisabled();
  expect(m.mutate).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await act(async () => finish({}));
});
it('filters status, category, building and search then resets all filters', () => {
  mount();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search parking' }), {
    target: { value: 'TN 09' },
  });
  expect(screen.getAllByRole('article')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  fireEvent.click(screen.getByRole('button', { name: 'Unassigned' }));
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(slot('C-16')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Building' }), { target: { value: 'b2' } });
  expect(screen.getByText('No parking slots match your filters.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Parking category' }), {
    target: { value: 'Two Wheeler' },
  });
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(slot('TW-03')).toBeInTheDocument();
});
it.each(['loading', 'error', 'empty'])(
  'shows a %s state and avoids fabricated statistics',
  (state) => {
    resources.parking = {
      rows: [],
      loading: state === 'loading',
      error: state === 'error' ? 'Parking access denied.' : '',
    };
    mount();
    if (state === 'loading')
      expect(screen.getByRole('status', { name: 'Loading information' })).toBeInTheDocument();
    if (state === 'error')
      expect(screen.getByRole('alert')).toHaveTextContent('Parking access denied.');
    if (state === 'empty')
      expect(
        screen.getByText('No parking slots yet. Add a slot to get started.'),
      ).toBeInTheDocument();
  },
);
it('denies non-Admin access without subscribing to operational data', () => {
  mount(makeSession());
  expect(screen.getByRole('alert')).toHaveTextContent('Community Admin');
  expect(m.rows).not.toHaveBeenCalled();
});
it('aborts pending work on unmount', () => {
  const view = mount();
  fireEvent.click(within(slot('C-16')).getByRole('button', { name: 'Delete Slot' }));
  m.mutate.mockReturnValue(new Promise(() => {}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete Slot' }));
  const signal = m.mutate.mock.calls[0][2] as AbortSignal;
  view.unmount();
  expect(signal.aborted).toBe(true);
});
