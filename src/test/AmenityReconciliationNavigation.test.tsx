import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ModulePage, ReportsPage } from '../pages';
import { AuthContext } from '../session';
import { makeSession } from './fixtures';

vi.mock('../data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data')>()),
  useRows: vi.fn(() => ({ rows: [], loading: false, error: '' })),
}));
vi.mock('../subscriptionContext', () => ({
  useSubscription: () => ({ entitlement: null, loading: false, error: '' }),
}));
vi.mock('../FacilityReconciliation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../FacilityReconciliation')>()),
  FacilityReconciliation: ({ initialBookingId }: { initialBookingId: string }) =>
    <div data-testid="refund-management">{initialBookingId || 'No selected booking'}</div>,
}));

function mount(path: string) {
  const session = makeSession('admin');
  return render(<MemoryRouter initialEntries={[path]}>
    <AuthContext value={{ session, authenticated: true, loading: false, error: '',
      signOut: vi.fn(), switchCommunity: vi.fn() }}>
      <Routes>
        <Route path="/facilities" element={<ModulePage module="facilities" />} />
        <Route path="/reports" element={<ReportsPage />} />
      </Routes>
    </AuthContext>
  </MemoryRouter>);
}

describe('Amenity reconciliation navigation', () => {
  it('opens refund management from Amenities even without a booking entitlement', async () => {
    mount('/facilities');
    expect(screen.getByRole('heading', { name: 'Amenities' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Bookings' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Reconciliation & refunds' }));
    expect(await screen.findByRole('heading', { name: 'Amenity reconciliation & refunds' })).toBeInTheDocument();
    expect(screen.getByTestId('refund-management')).toHaveTextContent('No selected booking');
    fireEvent.click(screen.getByRole('link', { name: 'Back to Amenities' }));
    expect(await screen.findByRole('heading', { name: 'Amenities' })).toBeInTheDocument();
  });

  it('redirects the existing booking refund deep link to Amenities', async () => {
    mount('/reports?reconcileBooking=booking-123');
    expect(await screen.findByTestId('refund-management')).toHaveTextContent('booking-123');
  });
});
