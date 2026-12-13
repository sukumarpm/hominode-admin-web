import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { SubscriptionPricingPage } from '../SubscriptionPricingPage';
const mocks = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../firebase', () => ({ call: mocks.call }));
const defaults = { annualPricesMinor: { essential: 718800, premium: 1078800 },
  halfYearlySurchargeBps: 1000, configured: false };
beforeEach(() => {
  mocks.call.mockReset();
  mocks.call.mockResolvedValue(defaults);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => vi.restoreAllMocks());
it('loads defaults, previews installments, and saves the initial configuration', async () => {
  render(<SubscriptionPricingPage />);
  const essential = await screen.findByLabelText('Essential annual price (₹)');
  expect(essential).toHaveValue('7188');
  expect(screen.getByLabelText('Premium annual price (₹)')).toHaveValue('10788');
  expect(screen.getByLabelText('Half-yearly surcharge (%)')).toHaveValue('10');
  const table = screen.getByRole('table');
  for (const label of ['Half-yearly — first installment', 'Half-yearly — second installment']) {
    const row = within(table).getByRole('row', { name: new RegExp(label) });
    expect(within(row).getByText('₹3,953.40')).toBeInTheDocument();
    expect(within(row).getByText('₹5,933.40')).toBeInTheDocument();
  }
  const total = within(table).getByRole('row', { name: /Half-yearly total/ });
  expect(within(total).getByText('₹7,906.80')).toBeInTheDocument();
  expect(within(total).getByText('₹11,866.80')).toBeInTheDocument();
  mocks.call.mockResolvedValueOnce({ ...defaults, configured: true });
  fireEvent.click(screen.getByRole('button', { name: 'Save pricing' }));
  await screen.findByText('Subscription pricing saved.');
  expect(mocks.call).toHaveBeenLastCalledWith('updateCommercialPricing', {
    annualPricesMinor: defaults.annualPricesMinor, halfYearlySurchargeBps: 1000,
  });
  expect(screen.getByRole('button', { name: 'Save pricing' })).toBeDisabled();
});
it('rejects invalid input and sends exact minor units for valid edits', async () => {
  render(<SubscriptionPricingPage />);
  const essential = await screen.findByLabelText('Essential annual price (₹)');
  fireEvent.change(essential, { target: { value: '0' } });
  expect(screen.getByRole('button', { name: 'Save pricing' })).toBeDisabled();
  fireEvent.change(essential, { target: { value: '7188.01' } });
  const surcharge = screen.getByLabelText('Half-yearly surcharge (%)');
  fireEvent.change(surcharge, { target: { value: '101' } });
  expect(screen.getByRole('button', { name: 'Save pricing' })).toBeDisabled();
  fireEvent.change(surcharge, { target: { value: '10.25' } });
  mocks.call.mockResolvedValueOnce({ ...defaults, configured: true,
    annualPricesMinor: { essential: 718801, premium: 1078800 }, halfYearlySurchargeBps: 1025 });
  fireEvent.click(screen.getByRole('button', { name: 'Save pricing' }));
  await waitFor(() => expect(mocks.call).toHaveBeenLastCalledWith('updateCommercialPricing', {
    annualPricesMinor: { essential: 718801, premium: 1078800 }, halfYearlySurchargeBps: 1025,
  }));
  await screen.findByText('Subscription pricing saved.');
});
it('allows retry after load failure without writing pricing', async () => {
  mocks.call.mockRejectedValueOnce(new Error('failed'));
  render(<SubscriptionPricingPage />);
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Save pricing' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh pricing' }));
  await screen.findByLabelText('Essential annual price (₹)');
  expect(mocks.call.mock.calls).toEqual([['getCommercialPricing'], ['getCommercialPricing']]);
});
