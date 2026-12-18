import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { App } from '../App';
import { AuthContext, type AuthState } from '../session';
import { makeSession } from './fixtures';
import type { Row, Session } from '../models';

const mocks = vi.hoisted(() => ({ call: vi.fn(), communities: [] as Row[] }));
vi.mock('../firebase', () => ({
  call: mocks.call,
  firebase: () => {
    throw Error('No live Firebase in UI tests');
  },
}));
vi.mock('../data', async () => {
  const actual = await vi.importActual<typeof import('../data')>('../data');
  const empty = { rows: [], loading: false, error: '' };
  return {
    ...actual,
    useRows: vi.fn((_session, module) =>
      module === 'communities' ? { ...empty, rows: mocks.communities } : empty,
    ),
    useAdminV2PaymentProofs: vi.fn(() => empty),
    useAdminV2RecurringSchedules: vi.fn(() => empty),
  };
});

const starts = Date.now() - 86400000;
const ends = starts + 365 * 86400000;
const price = {
  annualPriceMinor: 1078800,
  totalMinor: 1078800,
  discountBps: 0,
  discountMinor: 0,
  surchargeMinor: 0,
  paymentSchedule: 'yearly',
};
const entitlement = {
  communityId: 'GREEN-WAVE',
  planId: 'premium',
  planName: 'Hominode Premium',
  status: 'active',
  schemaVersion: 2,
  startsAtMs: starts,
  contractEndsAtMs: ends,
  limits: { maxBuildings: 30 },
  features: { newBillGeneration: true, paidFacilityBooking: true },
};
let approved = false;
let subscription: typeof entitlement | null;
function details() {
  return {
    ...entitlement,
    contractStartsAtMs: starts,
    price,
    renewal: null,
    obligations: [
      {
        installment: 1,
        amountMinor: 1078800,
        verifiedPaidMinor: approved ? 1078800 : 100000,
        outstandingMinor: approved ? 0 : 978800,
        dueAtMs: starts + 10 * 86400000,
        paymentStatus: approved ? 'paid' : 'partial',
      },
    ],
  };
}
beforeEach(() => {
  approved = false;
  subscription = entitlement;
  mocks.communities = [
    { id: 'GREEN-WAVE', data: { name: 'Green Wave Residences', slug: 'green-wave', status: 'active' } },
    { id: 'OTHER', data: { name: 'Other Community', slug: 'other', status: 'active' } },
  ];
  mocks.call.mockReset();
  mocks.call.mockImplementation(async (name: string) => {
    if (name === 'getCommunitySubscription') return subscription;
    if (name === 'getCommercialSubscriptionDetails') return details();
    if (name === 'listMobileInstallations') return { used: 1, limit: null, installations: [] };
    if (name === 'listCommercialSubscriptionPaymentSubmissions')
      return [
        {
          communityId: 'GREEN-WAVE',
          submissionId: 'test-submission',
          installment: 1,
          amountMinor: 978800,
          contractStartsAtMs: starts,
          paidAtMs: starts,
          submittedBy: 'test-admin',
          method: 'upi',
          reference: 'QA-SUB-TEST',
          status: approved ? 'approved' : 'pending',
        },
      ];
    if (name === 'reviewCommercialSubscriptionPayment') {
      approved = true;
      return { saved: true };
    }
    if (name === 'configureCommercialSubscriptionRenewal')
      return {
        settings: { mode: 'manual', discountBps: 0, paymentSchedule: 'yearly' },
        configured: true,
        outstandingMinor: 978800,
        quoteToken: 'test-quote',
        contract: {
          startsAtMs: ends,
          endsAtMs: ends + 365 * 86400000,
          price,
          obligations: [{ installment: 1, amountMinor: 1078800, originalDueAtMs: ends }],
        },
      };
    if (name === 'getSubscriptionPaymentConfig')
      return { upi: { enabled: true, vpa: 'test@example', payeeName: 'Test' } };
    if (name === 'configurePromotionalConversion') return { minimumStartAtMs: Date.now() + 86400000 };
    throw Error('Unexpected callable ' + name);
  });
});

function mount(url: string, role: 'superAdmin' | 'admin' = 'superAdmin') {
  const admin = makeSession('admin');
  const session: Session =
    role === 'superAdmin'
      ? { ...admin, role, community: null, communities: [], profile: { ...admin.profile, role } }
      : admin;
  const value: AuthState = {
    session,
    loading: false,
    error: '',
    authenticated: true,
    signOut: vi.fn(async () => {}),
    switchCommunity: vi.fn(),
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
  return { router, ...view };
}
function sections() {
  return screen.getByRole('navigation', { name: 'Community sections' });
}
function openTab(name: string) {
  fireEvent.click(within(sections()).getByRole('link', { name }));
}

it('opens a dedicated community page from the registry, keeps navigation active and supports browser Back', async () => {
  const { router } = mount('/communities');
  const shell = screen.getByTestId('app-shell');
  fireEvent.click(await screen.findByRole('link', { name: 'View Green Wave Residences' }));
  expect(await screen.findByRole('heading', { name: 'Green Wave Residences', level: 1 })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/communities/GREEN-WAVE');
  expect(screen.getByRole('heading', { name: 'Community information' })).toBeInTheDocument();
  expect(await screen.findByText('₹9,788.00')).toBeInTheDocument();
  expect(screen.queryByRole('dialog', { name: 'Green Wave Residences' })).not.toBeInTheDocument();
  const mainNav = screen.getAllByRole('navigation', { name: 'Main navigation' })[0];
  expect(within(mainNav).getByRole('link', { name: 'Communities' })).toHaveAttribute('aria-current', 'page');
  openTab('Capacity & Devices');
  expect(await screen.findByRole('button', { name: 'Manage Admin devices' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Community information' })).not.toBeInTheDocument();
  expect(
    screen.queryByRole('heading', { name: 'Subscription payment verification' }),
  ).not.toBeInTheDocument();
  expect(router.state.location.search).toBe('?tab=capacity');
  openTab('Subscription');
  expect(await screen.findByRole('button', { name: 'Edit subscription terms' })).toBeInTheDocument();
  openTab('Renewal');
  expect(await screen.findByRole('button', { name: 'Activate manual renewal' })).toBeInTheDocument();
  await act(() => router.navigate(-1));
  expect(await screen.findByRole('button', { name: 'Edit subscription terms' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Back to Communities' }));
  expect(await screen.findByRole('heading', { name: 'Communities', level: 1 })).toBeInTheDocument();
  expect(screen.getByTestId('app-shell')).toBe(shell);
});

it('supports direct payment links and refreshes outstanding balance after the existing review action', async () => {
  const { router } = mount('/communities/GREEN-WAVE?tab=payments');
  expect(
    await screen.findByRole('heading', { name: 'Subscription payment verification' }),
  ).toBeInTheDocument();
  expect(within(sections()).getByRole('link', { name: 'Payments' })).toHaveAttribute('aria-current', 'page');
  expect(
    screen.queryByRole('heading', { name: 'Hominode subscription payment details' }),
  ).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: /^View$/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Approve & generate receipt' }));
  await screen.findByText('Payment approved and receipt generated.');
  await waitFor(() =>
    expect(screen.getByText('All current contract installments are paid.')).toBeInTheDocument(),
  );
  expect(mocks.call).toHaveBeenCalledWith('reviewCommercialSubscriptionPayment', {
    submissionId: 'test-submission',
    decision: 'approve',
  });
  expect(router.state.location.search).toBe('?tab=payments');
});

it('redirects legacy links and refuses unknown community records before loading their subscriptions', async () => {
  const { router } = mount('/communities?record=GREEN-WAVE');
  expect(await screen.findByRole('heading', { name: 'Green Wave Residences', level: 1 })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/communities/GREEN-WAVE');
  await act(() => router.navigate('/communities/UNKNOWN'));
  expect(await screen.findByRole('heading', { name: 'Community not found' })).toBeInTheDocument();
  expect(mocks.call).not.toHaveBeenCalledWith('getCommunitySubscription', { communityId: 'UNKNOWN' });
});

it('keeps subscription assignment available and centralizes receiving details', async () => {
  subscription = null;
  const { router } = mount('/communities/GREEN-WAVE?tab=subscription');
  expect(await screen.findByRole('button', { name: 'Assign subscription' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Assign subscription' }));
  expect(screen.getByRole('combobox', { name: 'Plan' })).toBeInTheDocument();
  expect(mocks.call).not.toHaveBeenCalledWith('getSubscriptionPaymentConfig', expect.anything());
  await act(() => router.navigate('/subscription-settings'));
  expect(await screen.findByRole('heading', { name: 'Subscription Settings', level: 1 })).toBeInTheDocument();
  expect(await screen.findByLabelText('UPI ID')).toHaveValue('test@example');
  expect(mocks.call).toHaveBeenCalledWith('getSubscriptionPaymentConfig', { communityId: 'GREEN-WAVE' });
  expect(screen.getByText('These settings apply to every community.')).toBeInTheDocument();
});

it('does not expose community management or central payment settings to Community Admins', async () => {
  const { router } = mount('/communities/GREEN-WAVE?tab=payments', 'admin');
  await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'));
  expect(screen.queryByRole('navigation', { name: 'Community sections' })).not.toBeInTheDocument();
  expect(mocks.call).not.toHaveBeenCalledWith(
    'listCommercialSubscriptionPaymentSubmissions',
    expect.anything(),
  );
  await act(() => router.navigate('/subscription-settings'));
  await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'));
  expect(mocks.call).not.toHaveBeenCalledWith('getSubscriptionPaymentConfig', expect.anything());
});
