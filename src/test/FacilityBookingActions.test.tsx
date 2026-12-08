import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FacilityBookingActions } from '../FacilityBookingActions';
import { facilityAmount, refundActivity, facilityReportText } from '../facilityFinance';
import { makeSession } from './fixtures';
const m = vi.hoisted(() => ({ call: vi.fn(), get: vi.fn(), query: vi.fn() }));
vi.mock('../firebase', () => ({ call: m.call, firebase: () => ({ db: {} }) }));
vi.mock('../actions', () => ({ currentAuthority: async (s: unknown) => s }));
vi.mock('firebase/firestore', () => ({
  doc: () => ({}),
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
it('requires attestation and submits the exact verification contract', async () => {
  render(<FacilityBookingActions session={makeSession()} id="b" data={base} />);
  await waitFor(() => expect(m.get).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Verify payment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await screen.findByRole('alert');
  expect(m.call).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(m.call).toHaveBeenCalledWith(
      'verifyFacilityPayment',
      expect.objectContaining({
        bookingId: 'b',
        amountMinor: 25000,
        paymentReceived: true,
        paymentMethod: 'cash',
      }),
    ),
  );
});
it('shows remaining funds and records only a completed community-funded refund', async () => {
  const paid = { ...base, status: 'confirmed', paymentStatus: 'paid', facilityTransactionId: 'tx' };
  m.get.mockResolvedValue({ exists: () => true, data: () => paid });
  m.query.mockResolvedValue({ docs: [{ data: () => ({ amountMinor: 5000 }) }] });
  render(<FacilityBookingActions session={makeSession()} id="b" data={paid} />);
  await screen.findByText(/Remaining refundable: ₹200.00/);
  fireEvent.click(screen.getByRole('button', { name: 'Record exceptional refund' }));
  fireEvent.change(screen.getByLabelText('Amount (INR)'), { target: { value: '50' } });
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Exceptional decision' } });
  fireEvent.change(screen.getByLabelText('Transaction reference / cash voucher'), {
    target: { value: 'voucher-1' },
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
  render(<FacilityBookingActions session={makeSession()} id="b" data={base} />);
  await waitFor(() => expect(m.get).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() =>
    expect(m.call).toHaveBeenCalledWith('confirmFacilityCancellation', { bookingId: 'b' }),
  );
});
it('leaves legacy booking actions unchanged', () => {
  render(<FacilityBookingActions session={makeSession()} id="old" data={{ status: 'pending' }} />);
  expect(m.get).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('expired reservations cannot be verified and unavailable refund history does not enable refunds', async () => {
  const expired = { ...base, reservationExpiresAt: { toMillis: () => Date.now() - 1000 } };
  m.get.mockResolvedValue({ exists: () => true, data: () => expired });
  const view = render(<FacilityBookingActions session={makeSession()} id="b" data={expired} />);
  await waitFor(() => expect(m.get).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Verify payment' })).not.toBeInTheDocument();
  view.unmount();
  const paid = { ...base, status: 'confirmed', paymentStatus: 'paid', facilityTransactionId: 'tx' };
  m.get.mockResolvedValue({ exists: () => true, data: () => paid });
  m.query.mockRejectedValue(Error('denied'));
  render(<FacilityBookingActions session={makeSession()} id="b" data={paid} />);
  await screen.findByRole('alert');
  expect(
    screen.queryByRole('button', { name: 'Record exceptional refund' }),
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
  render(<FacilityBookingActions session={makeSession()} id="b" data={reported} />);
  expect(screen.getByRole('button', { name: 'Verify payment' })).toBeEnabled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Reject payment report and release reservation' }),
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
  render(<FacilityBookingActions session={makeSession()} id="b" data={paid} />);
  await screen.findByText(/Remaining refundable/);
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm cancellation with exceptional refund' }),
  );
  fireEvent.change(screen.getByLabelText('Amount (INR)'), { target: { value: '50' } });
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Exceptional decision' } });
  fireEvent.change(screen.getByLabelText('Transaction reference / cash voucher'), {
    target: { value: 'voucher-1' },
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
