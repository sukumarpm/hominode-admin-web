import { facilityPaymentStatus } from '../facilityPresentation';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FacilityBookingActions } from '../FacilityBookingActions';
import { facilityAmount, refundActivity, facilityReportText } from '../facilityFinance';
import { makeSession } from './fixtures';
const m = vi.hoisted(() => ({ call: vi.fn(), get: vi.fn(), query: vi.fn() }));
vi.mock('../firebase', () => ({ call: m.call, firebase: () => ({ db: {} }) }));
vi.mock('../actions', () => ({ currentAuthority: async (s: unknown) => s }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, c: string, i: string) => ({ c, i }),
  collection: () => ({}),
  query: () => ({}),
  where: () => ({}),
  getDocFromServer: m.get,
  getDocsFromServer: m.query,
}));
const base = {
  facilityFinancialVersion: 1,
  communityId: 'community-1',
  status: 'pending',
  paymentStatus: 'awaiting_payment',
  amountMinor: 25000,
  reservationExpiresAt: { toMillis: () => Date.now() + 1800000 },
};
beforeEach(() => {
  vi.clearAllMocks();
  m.get.mockResolvedValue({ exists: () => true, data: () => base });
  m.query.mockResolvedValue({ docs: [] });
  m.call.mockResolvedValue({ success: true });
});
it('parses paise and validates signed net collection reports', () => {
  expect(facilityAmount('250.05')).toBe(25005);
  expect(() => facilityAmount('1.001')).toThrow();
  const a = { grossReceivedMinor: 0, facilityRefundsMinor: 5000, netCollectionsMinor: -5000 };
  expect(refundActivity(a)).toEqual(a);
  expect(facilityReportText(refundActivity(a))).toContain('-50.00');
  expect(() => refundActivity({ ...a, netCollectionsMinor: 5000 })).toThrow();
});
it('requires attestation and an explicit receipt time, then submits the exact verification contract', async () => {
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={base} />);
  await waitFor(() => expect(m.get).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Verify payment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await screen.findByRole('alert');
  expect(m.call).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(await screen.findByText('Select when the payment was actually received.')).toBeVisible();
  expect(m.call).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Actual payment received/), {
    target: { value: '2025-01-01T10:30' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(m.call).toHaveBeenCalledWith(
      'verifyFacilityPayment',
      expect.objectContaining({
        bookingId: 'b',
        amountMinor: 25000,
        paymentReceived: true,
        paymentMethod: 'cash',
        receivedAtMs: new Date('2025-01-01T10:30').getTime(),
      }),
    ),
  );
});
it('reported payments are confirmation-only: method and reference come from the resident report', async () => {
  const reportedAt = Date.now() - 3600000;
  const reported = {
    ...base,
    paymentStatus: 'payment_reported',
    bookingStartAt: { toMillis: () => Date.now() + 3600000 },
    paymentReport: {
      status: 'reported',
      paymentMethod: 'upi',
      transactionReference: 'UTR-9',
      reportedAtMs: reportedAt,
    },
  };
  m.get.mockResolvedValue({ exists: () => true, data: () => reported });
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={reported} />);
  fireEvent.click(screen.getByRole('button', { name: 'Verify payment' }));
  expect(screen.queryByLabelText('Amount (INR)')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Method')).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Transaction reference/)).not.toBeInTheDocument();
  expect(screen.getByText(/recorded automatically by the server/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByLabelText(/Actual payment received/), {
    target: { value: '2025-01-01T10:30' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() => expect(m.call).toHaveBeenCalled());
  const [name, payload] = m.call.mock.calls[0];
  expect(name).toBe('verifyFacilityPayment');
  expect(payload).toMatchObject({
    amountMinor: 25000,
    paymentMethod: 'upi',
    paymentReference: 'UTR-9',
  });
  expect(payload.receivedAtMs).toBe(new Date('2025-01-01T10:30').getTime());
  expect(payload.receivedAtMs).not.toBe(reportedAt);
});
it('lays out verify and cancel together and reject as the final action', async () => {
  const reported = {
    ...base,
    paymentStatus: 'payment_reported',
    bookingStartAt: { toMillis: () => Date.now() + 3600000 },
    paymentReport: { status: 'reported', paymentMethod: 'upi', transactionReference: 'UTR-1' },
  };
  m.get.mockResolvedValue({ exists: () => true, data: () => reported });
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={reported} />);
  const buttons = within(document.querySelector('.facility-booking-actions') as HTMLElement).getAllByRole(
    'button',
  );
  expect(buttons.map((b) => b.textContent)).toEqual([
    'Verify payment',
    'Cancel booking',
    'Reject report',
  ]);
  expect(buttons[0]).toHaveClass('primary');
  expect(buttons[1]).toHaveClass('danger');
  expect(buttons[2]).toHaveClass('danger');
});
it('shows the building name, canonical DD/MM/YYYY date and formatted slot, never internal IDs', async () => {
  const booking = {
    ...base,
    amenityName: 'Clubhouse',
    buildingId: 'internal-building-doc-id',
    bookingDateKey: '2026-12-09',
    timeSlot: '06:00 - 07:00',
    numberOfPeople: 1,
    residentName: 'Asha',
    flatLabel: 'A-1203',
  };
  m.get.mockImplementation(async (ref: { c?: string }) =>
    ref.c === 'buildings'
      ? { exists: () => true, data: () => ({ communityId: 'community-1', buildingName: 'Tower A' }) }
      : { exists: () => true, data: () => booking },
  );
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={booking} />);
  expect(await screen.findByText('Tower A')).toBeInTheDocument();
  expect(screen.getByText('09/12/2026')).toBeInTheDocument();
  expect(screen.getByText('6:00 AM – 7:00 AM')).toBeInTheDocument();
  expect(screen.getByText('1 person')).toBeInTheDocument();
  expect(screen.queryByText(/internal-building-doc-id/)).not.toBeInTheDocument();
});
it('shows remaining funds and records only a completed community-funded refund', async () => {
  const paid = { ...base, status: 'confirmed', paymentStatus: 'paid', facilityTransactionId: 'tx' };
  m.get.mockResolvedValue({ exists: () => true, data: () => paid });
  m.query.mockResolvedValue({ docs: [{ data: () => ({ amountMinor: 5000 }) }] });
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={paid} />);
  await screen.findByText('Remaining refundable');
  await screen.findByText('₹200.00');
  fireEvent.click(screen.getByRole('button', { name: 'Record refund' }));
  fireEvent.change(screen.getByLabelText('Amount (INR)'), { target: { value: '50' } });
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Exceptional decision' } });
  fireEvent.change(screen.getByLabelText('Transaction reference / cash voucher'), {
    target: { value: 'voucher-1' },
  });
  fireEvent.change(screen.getByLabelText(/Actual payout date/), {
    target: { value: '2025-01-01T10:30' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(m.call).toHaveBeenCalledWith(
      'recordFacilityRefund',
      expect.objectContaining({
        transactionId: 'tx',
        amountMinor: 5000,
        fundingSource: 'community',
        communityFundsConfirmed: true,
        payoutCompleted: true,
      }),
    ),
  );
});
it('cancels managed bookings through the trusted callable', async () => {
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={base} />);
  await waitFor(() => expect(m.get).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(m.call).toHaveBeenCalledWith('confirmFacilityCancellation', { bookingId: 'b' }),
  );
});
it('leaves legacy booking actions unchanged', () => {
  render(<FacilityBookingActions session={makeSession('admin')} id="old" data={{ status: 'pending' }} />);
  expect(m.get).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('expired reservations cannot be verified and unavailable refund history does not enable refunds', async () => {
  const expired = { ...base, reservationExpiresAt: { toMillis: () => Date.now() - 1000 } };
  m.get.mockResolvedValue({ exists: () => true, data: () => expired });
  const view = render(<FacilityBookingActions session={makeSession('admin')} id="b" data={expired} />);
  await waitFor(() => expect(m.get).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Verify payment' })).not.toBeInTheDocument();
  view.unmount();
  const paid = { ...base, status: 'confirmed', paymentStatus: 'paid', facilityTransactionId: 'tx' };
  m.get.mockResolvedValue({ exists: () => true, data: () => paid });
  m.query.mockRejectedValue(Error('denied'));
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={paid} />);
  await screen.findByRole('alert');
  expect(
    screen.queryByRole('button', { name: 'Record refund' }),
  ).not.toBeInTheDocument();
});

it('timely reported payments remain verifiable after original deadline and can be rejected', async () => {
  const reported = {
    ...base,
    paymentStatus: 'payment_reported',
    reservationExpiresAt: { toMillis: () => Date.now() - 60000 },
    bookingStartAt: { toMillis: () => Date.now() + 3600000 },
    paymentReport: { status: 'reported', transactionReference: 'UTR-123' },
    cancellationStatus: 'requested',
  };
  m.get.mockResolvedValue({ exists: () => true, data: () => reported });
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={reported} />);
  expect(screen.getByRole('button', { name: 'Verify payment' })).toBeEnabled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Reject report' }),
  );
  fireEvent.change(screen.getByLabelText('Rejection reason'), {
    target: { value: 'Not received' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(m.call).toHaveBeenCalledWith('rejectFacilityPaymentReport', {
      bookingId: 'b',
      reason: 'Not received',
    }),
  );
});
it('cancellation with a completed external refund uses one atomic callable', async () => {
  const paid = { ...base, status: 'confirmed', paymentStatus: 'paid', facilityTransactionId: 'tx' };
  m.get.mockResolvedValue({ exists: () => true, data: () => paid });
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={paid} />);
  await screen.findByText(/Remaining refundable/);
  fireEvent.click(
    screen.getByRole('button', { name: 'Cancel + refund' }),
  );
  fireEvent.change(screen.getByLabelText('Amount (INR)'), { target: { value: '50' } });
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Exceptional decision' } });
  fireEvent.change(screen.getByLabelText('Transaction reference / cash voucher'), {
    target: { value: 'voucher-1' },
  });
  fireEvent.change(screen.getByLabelText(/Actual payout date/), {
    target: { value: '2025-01-01T10:30' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(m.call).toHaveBeenCalledWith(
      'confirmFacilityCancellation',
      expect.objectContaining({
        bookingId: 'b',
        refund: expect.objectContaining({
          amountMinor: 5000,
          payoutCompleted: true,
          communityFundsConfirmed: true,
        }),
      }),
    ),
  );
  expect(m.call).not.toHaveBeenCalledWith('recordFacilityRefund', expect.anything());
});

it('expired reservation prohibits all new payment verification', async () => {
  const expired = { ...base, reservationExpiresAt: { toMillis: () => Date.now() - 1000 } };
  m.get.mockResolvedValue({ exists: () => true, data: () => expired });
  render(<FacilityBookingActions session={makeSession('admin')} id="b" data={expired} />);
  await waitFor(() => expect(m.get).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Record late receipt' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Verify payment' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();
  expect(m.call).not.toHaveBeenCalled();
});

it('expired reservation retains late payment evidence status', () => {
  const late = { ...base, status: 'expired', paymentReport: { status: 'reported' } };
  expect(facilityPaymentStatus(late, true)).toBe('report_expired');
  expect(facilityPaymentStatus({ ...late, paymentStatus: 'paid' }, true)).toBe('paid');
  expect(facilityPaymentStatus({ ...late, paymentStatus: 'report_rejected' }, true)).toBe('report_rejected');
  expect(facilityPaymentStatus({ ...late, paymentReport: undefined }, true)).toBe('payment_not_reported');
});
