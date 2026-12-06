import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { App } from '../App';
import { V2BillInformation, V2BillTableAmount, readablePaymentReference } from '../pages';
import { AuthContext, type AuthState } from '../session';
import { APP_ROLE } from '../role';
import { makeSession } from './fixtures';
vi.mock('../firebase', () => ({
  call: vi.fn(async (_name: string, p: { slug?: string }) => ({
    communityId: p.slug === 'sunridge' ? 'community-2' : 'community-1',
    slug: p.slug,
    name: p.slug === 'sunridge' ? 'Sunridge' : 'Green Valley',
  })),
  firebase: vi.fn(() => {
    throw Error('No live Firebase in UI tests');
  }),
}));
vi.mock('../data', async () => {
  const actual = await vi.importActual<typeof import('../data')>('../data');
  const empty = { rows: [], loading: false, error: '' };
  return {
    ...actual,
    useRows: vi.fn(() => empty),
    useAdminV2PaymentProofs: vi.fn(() => empty),
    useAdminV2RecurringSchedules: vi.fn(() => empty),
  };
});
const base = APP_ROLE === 'resident' ? '/green-valley' : '/';
function path(module: string) {
  return APP_ROLE === 'resident' ? base + '/' + module : '/' + module;
}
function mount(url = path('visitors'), overrides: Partial<AuthState> = {}) {
  const value: AuthState = {
    session: makeSession(APP_ROLE),
    loading: false,
    error: '',
    authenticated: true,
    signOut: vi.fn(async () => {}),
    switchCommunity: vi.fn(),
    ...overrides,
  };
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <AuthContext value={value}>
            <App />
          </AuthContext>
        ),
      },
    ],
    { initialEntries: [url] },
  );
  const view = render(<RouterProvider router={router} />);
  return { router, value, ...view };
}
beforeEach(() => vi.clearAllMocks());
it('abbreviates only payment list references, not external transaction numbers', () => {
  expect(readablePaymentReference('recurring_012345678901234567890abcdef', 'recurring_012345678901234567890abcdef'))
    .toBe('Payment · 90abcdef');
  expect(readablePaymentReference('UTR-20261129-001', 'payment-abc')).toBe('UTR-20261129-001');
});

it('shows structured bill details and keeps the full internal bill ID', () => {
  render(<V2BillInformation
    recordId="additional_test_record_123"
    data={{
      schemaVersion: 2,
      billingPeriod: '2026-11',
      flatLabel: 'N014',
      reason: 'Water charge',
      chargeLines: [{ label: 'Water', amountMinor: 100 }],
    }}
  />);
  expect(screen.getByRole('region', { name: 'Bill information' })).toBeInTheDocument();
  expect(screen.getByText('2026-11')).toBeInTheDocument();
  expect(screen.getByText('Water')).toBeInTheDocument();
  expect(screen.getByText('₹1.00')).toBeInTheDocument();
  expect(screen.getByText('additional_test_record_123')).toBeInTheDocument();
});



it('renders compact Billing V2 total and remaining amount without a full breakdown', () => {
  const data = {
    schemaVersion: 2,
    currency: 'INR',
    currentRevisionId: 'revision-1',
    amountMinor: 190000,
    paidAmountMinor: 50000,
    creditAppliedMinor: 0,
    outstandingAmountMinor: 140000,
    billingPeriod: '2026-11',
    chargeLines: [{ label: 'Maintenance', amountMinor: 190000 }],
  };
  const { rerender } = render(<V2BillTableAmount data={data} />);
  expect(screen.getByText('₹1,900.00')).toBeInTheDocument();
  expect(screen.getByText('Outstanding: ₹1,400.00')).toBeInTheDocument();
  expect(screen.queryByText('Maintenance')).not.toBeInTheDocument();
  rerender(<V2BillTableAmount data={{ ...data, paidAmountMinor: 190000, outstandingAmountMinor: 0 }} />);
  expect(screen.getByText('Paid in full')).toBeInTheDocument();
  rerender(<V2BillTableAmount data={{ ...data, outstandingAmountMinor: -1 }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Financial details unavailable');
});


describe('protected nested routes', () => {
  if (APP_ROLE === 'admin') {
    it('opens the dedicated inbox from navigation and the existing toolbar bell', async () => {
      const { router } = mount('/notifications');
      expect(
        await screen.findByRole('heading', { name: 'Notifications', level: 1 }),
      ).toBeInTheDocument();
      expect(screen.getByText('You have no notifications in this community.')).toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: 'Notifications' }).length).toBeGreaterThan(1);
      await act(() => router.navigate('/settings'));
      fireEvent.click(await screen.findByRole('link', { name: 'Open notifications' }));
      expect(
        await screen.findByRole('heading', { name: 'Notifications', level: 1 }),
      ).toBeInTheDocument();
    });
  }
  if (APP_ROLE === 'admin')
    it('shows only Complaints in the Admin sidebar while preserving the legacy requests route', async () => {
      mount('/requests');
      const nav = screen.getAllByRole('navigation', { name: 'Main navigation' })[0];
      expect(nav.querySelector('a[href="/complaints"]')).not.toBeNull();
      expect(nav.querySelector('a[href="/requests"]')).toBeNull();
      expect(await screen.findByRole('heading', { name: 'Complaints', level: 1 })).toBeInTheDocument();
    });

  if (APP_ROLE === 'admin')
    it('uses distinct Billing and Payments headings with links in both directions', async () => {
      const { router } = mount('/billing');
      expect(await screen.findByRole('heading', { name: 'Billing', level: 1 })).toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: /^Payments/ }).some((link) => link.getAttribute('href') === '/payments')).toBe(true);
      await act(() => router.navigate('/payments'));
      expect(await screen.findByRole('heading', { name: 'Payments', level: 1 })).toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: /^Billing/ }).some((link) => link.getAttribute('href') === '/billing')).toBe(true);
    });

  if (APP_ROLE === 'admin')
    it('uses Payments terminology on the existing payments route', async () => {
      mount('/payments');
      expect(
        await screen.findByRole('heading', { name: 'Payments', level: 1 }),
      ).toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: 'Payments' }).length).toBeGreaterThan(0);
    });

  it('renders direct deep links after tenant resolution', async () => {
    mount();
    expect(await screen.findByRole('heading', { name: 'Visitors', level: 1 })).toBeInTheDocument();
  });
  it('retains the shell and sidebar node across navigation and history', async () => {
    const { router } = mount();
    const shell = await screen.findByTestId('app-shell');
    const nav = screen.getAllByRole('navigation', { name: 'Main navigation' })[0];
    await act(() => router.navigate(path('complaints')));
    expect(
      await screen.findByRole('heading', { name: 'Complaints', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('app-shell')).toBe(shell);
    expect(screen.getAllByRole('navigation', { name: 'Main navigation' })[0]).toBe(nav);
    await act(() => router.navigate(-1));
    expect(await screen.findByRole('heading', { name: 'Visitors', level: 1 })).toBeInTheDocument();
    await act(() => router.navigate(1));
    expect(
      await screen.findByRole('heading', { name: 'Complaints', level: 1 }),
    ).toBeInTheDocument();
  });
  it('renders a login form without a session', async () => {
    mount(path('visitors'), { session: null, authenticated: false });
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });
  it('shows revoked profile access without rendering the shell', async () => {
    mount(path('visitors'), { session: null, error: 'Your account is inactive.' });
    expect(await screen.findByText('Your account is inactive.')).toBeInTheDocument();
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });
  it('uses localized module empty states', async () => {
    mount(path('facilities'));
    expect(await screen.findByText('No facilities to display yet.')).toBeInTheDocument();
    expect(screen.getByTestId('app-shell')).toBeInTheDocument();
  });
  it('signs out through the session lifecycle', async () => {
    const { value } = mount();
    await screen.findByTestId('app-shell');
    fireEvent.click(screen.getAllByRole('button', { name: 'Log out' })[0]);
    await waitFor(() => expect(value.signOut).toHaveBeenCalledOnce());
  });
  if (APP_ROLE === 'resident')
    it('rejects a cross-tenant deep link without mounting the shell', async () => {
      mount('/sunridge/visitors');
      expect(
        await screen.findByText('This account does not belong to the community in this address.'),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
    });
  if (APP_ROLE === 'admin')
    it('community switch calls the authorized selection boundary', async () => {
      const { value } = mount();
      await screen.findByTestId('app-shell');
      fireEvent.change(screen.getByRole('combobox', { name: 'Selected community' }), {
        target: { value: 'community-2' },
      });
      expect(value.switchCommunity).toHaveBeenCalledWith('community-2');
    });
});

if (APP_ROLE === 'admin') it('opens the enhanced Parking module through the existing route and aliases while retaining Vehicles', async () => {
  const {router} = mount('/parking_management');
  expect(await screen.findByRole('heading', {name:'Parking Management',level:1})).toBeInTheDocument();
  const shell = screen.getByTestId('app-shell');
  expect(screen.getAllByRole('link',{name:'Parking'}).some(link=>link.getAttribute('href')==='/parking')).toBe(true);
  await act(()=>router.navigate('/resident-vehicles'));
  expect(await screen.findByRole('heading',{name:'Vehicles',level:1})).toBeInTheDocument();
  await act(()=>router.navigate('/admin/parking'));
  expect(await screen.findByRole('heading',{name:'Parking Management',level:1})).toBeInTheDocument();
  expect(screen.getByTestId('app-shell')).toBe(shell);
});
