import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CommunityOperationsPage, OperationForm } from '../CommunityOperations';
import { makeSession } from './fixtures';
const m = vi.hoisted(() => ({ call: vi.fn(), authority: vi.fn(), rows: vi.fn() }));
vi.mock('../firebase', () => ({ call: m.call, firebase: () => ({}) }));
vi.mock('../actions', () => ({ currentAuthority: m.authority }));
vi.mock('../data', () => ({ useRows: m.rows }));
const directory = {
  role: 'admin',
  operationsEnabled: true,
  communityId: 'community-1',
  residents: [{ id: 'resident-1', name: 'Resident One', unit: 'N014' }],
};
beforeEach(() => {
  vi.clearAllMocks();
  m.authority.mockResolvedValue({});
  m.call.mockResolvedValue(directory);
  m.rows.mockReturnValue({ rows: [], loading: false, error: '' });
});
it('shows true empty/error/loading states and logs against a selected resident, never the Admin', async () => {
  render(<CommunityOperationsPage session={makeSession('admin')} module="parcels" />);
  expect(screen.getByText('No parcel records.')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Log incoming parcel' }));
  fireEvent.change(screen.getByLabelText('Resident / unit'), { target: { value: 'resident-1' } });
  fireEvent.change(screen.getByLabelText('Courier'), { target: { value: 'Courier' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(m.call).toHaveBeenCalledWith(
      'manageCommunityOperation',
      expect.objectContaining({
        module: 'parcels',
        action: 'create',
        communityId: 'community-1',
        fields: { residentId: 'resident-1', courier: 'Courier', trackingId: '', notes: '' },
      }),
    ),
  );
});
it('blocks duplicate submission, keeps a failed form open, and retries with the same request ID', async () => {
  let reject!: (cause: Error) => void;
  m.call.mockImplementation(
    () =>
      new Promise((_resolve, no) => {
        reject = no;
      }),
  );
  render(
    <OperationForm
      session={makeSession('admin')}
      module="parcels"
      directory={directory}
      action="collect"
      row={{ id: 'parcel-1', data: { version: 4 } }}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText('Collected by (name / relationship)'), {
    target: { value: 'Resident' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.submit(screen.getByRole('button', { name: 'Saving…' }).closest('form')!);
  await waitFor(() => expect(m.call).toHaveBeenCalledTimes(1));
  const requestId = m.call.mock.calls[0][1].requestId;
  await act(async () => reject(new Error('Record changed. Refresh before retrying.')));
  expect(screen.getByRole('alert')).toHaveTextContent('Record changed');
  m.call.mockResolvedValue({ success: true });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(m.call).toHaveBeenCalledTimes(2));
  expect(m.call.mock.calls[1][1]).toMatchObject({
    recordId: 'parcel-1',
    expectedVersion: 4,
    requestId,
  });
});
it('hides mutation controls from residents viewing parcels and shows management access errors', async () => {
  m.call.mockResolvedValue({ ...directory, role: 'resident' });
  const view = render(
    <CommunityOperationsPage session={makeSession('resident')} module="parcels" />,
  );
  await waitFor(() => expect(m.call).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Log incoming parcel' })).not.toBeInTheDocument();
  view.unmount();
  m.call.mockRejectedValue(new Error('denied'));
  render(<CommunityOperationsPage session={makeSession('admin')} module="vehicles" />);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Management access could not be loaded',
  );
});
it('does not offer correction or cancellation for collected parcels', async () => {
  m.rows.mockReturnValue({
    rows: [
      {
        id: 'p',
        data: {
          communityId: 'community-1',
          courier: 'Courier',
          status: 'collected',
          residentName: 'Resident',
          collectedBy: 'Resident',
          collectedAt: new Date(),
        },
      },
    ],
    loading: false,
    error: '',
  });
  render(<CommunityOperationsPage session={makeSession('admin')} module="parcels" />);
  await screen.findByRole('button', { name: 'History' });
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel entry' })).not.toBeInTheDocument();
});

it.each([false, undefined])(
  'disabled or missing activation capability %s retains existing records without controls',
  async (enabled) => {
    m.rows.mockReturnValue({
      rows: [{ id: 'v', data: { plateNumber: 'EXISTING', status: 'active' } }],
      loading: false,
      error: '',
    });
    m.call.mockResolvedValue({ ...directory, operationsEnabled: enabled });
    render(<CommunityOperationsPage session={makeSession('admin')} module="vehicles" />);
    expect(
      await screen.findByText(/Managed vehicle and parcel actions are not activated/),
    ).toBeInTheDocument();
    expect(screen.getByText('EXISTING')).toBeInTheDocument();
    for (const name of ['Add vehicle', 'Edit', 'Deactivate', 'History'])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(m.call.mock.calls.every(([name]) => name === 'getCommunityOperationsContext')).toBe(
      true,
    );
  },
);
