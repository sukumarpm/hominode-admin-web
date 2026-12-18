import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SubscriptionPaymentReview } from '../SubscriptionPaymentReview';

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  ref: vi.fn(),
  getBlob: vi.fn(),
  getDownloadURL: vi.fn(),
  createObjectURL: vi.fn(),
  revokeObjectURL: vi.fn(),
  storage: {},
  auth: { currentUser: { uid: 'super-admin' } },
}));

vi.mock('../firebase', () => ({
  call: mocks.call,
  firebase: () => ({ storage: mocks.storage, auth: mocks.auth }),
}));
vi.mock('firebase/storage', () => ({
  ref: mocks.ref,
  getBlob: mocks.getBlob,
  getDownloadURL: mocks.getDownloadURL,
}));

const path = 'subscription-payment-proofs/GREEN-WAVE/qa-admin/proof.jpg';
const submission = {
  submissionId: 'qa-submission', communityId: 'GREEN-WAVE', submittedBy: 'qa-admin',
  contractStartsAtMs: Date.UTC(2026, 11, 13), installment: 1, amountMinor: 978800,
  paidAtMs: Date.UTC(2026, 11, 18), method: 'upi', reference: 'QA-TEST-SUB-001',
  proofStoragePath: path, status: 'pending',
};
const image = () => new Blob(['test proof'], { type: 'image/jpeg' });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.call.mockResolvedValue([{ ...submission }]);
  mocks.ref.mockImplementation((_storage, name) => ({ fullPath: name }));
  mocks.getBlob.mockResolvedValue(image());
  mocks.createObjectURL.mockReturnValue('blob:payment-proof-test');
  // jsdom does not implement object URLs; retain the real URL constructor.
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = mocks.createObjectURL;
    static revokeObjectURL = mocks.revokeObjectURL;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openDetails() {
  render(<SubscriptionPaymentReview communityId="GREEN-WAVE" />);
  fireEvent.click(await screen.findByRole('button', { name: 'View', exact: true }));
}

it('loads the authenticated proof in the current review and revokes it on close', async () => {
  await openDetails();
  expect(mocks.getBlob).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'View payment proof' }));
  const preview = await screen.findByRole('img', { name: 'Uploaded payment proof' });
  expect(preview).toHaveAttribute('src', 'blob:payment-proof-test');
  expect(mocks.ref).toHaveBeenCalledWith(mocks.storage, path);
  expect(mocks.getBlob).toHaveBeenCalledWith({ fullPath: path }, 10 * 1024 * 1024);
  expect(mocks.getDownloadURL).not.toHaveBeenCalled();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reject', exact: true })).toBeEnabled();

  fireEvent.click(screen.getByRole('button', { name: 'Close proof preview' }));
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(mocks.revokeObjectURL).toHaveBeenCalledWith('blob:payment-proof-test');

  fireEvent.click(screen.getByRole('button', { name: 'View payment proof' }));
  await screen.findByRole('img', { name: 'Uploaded payment proof' });
  fireEvent.click(screen.getByRole('button', { name: 'Close', exact: true }));
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(mocks.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it('discards an outstanding download if the proof details are closed', async () => {
  let resolveDownload!: (blob: Blob) => void;
  mocks.getBlob.mockImplementationOnce(() => new Promise<Blob>(resolve => {
    resolveDownload = resolve;
  }));
  await openDetails();
  fireEvent.click(screen.getByRole('button', { name: 'View payment proof' }));
  expect(screen.getByText('Loading payment proof…')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close', exact: true }));
  await act(async () => { resolveDownload(image()); });
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(mocks.createObjectURL).not.toHaveBeenCalled();
});

it('handles an unavailable or invalid image without falling back to a download URL', async () => {
  mocks.getBlob.mockRejectedValueOnce(Error('Unauthorized'));
  mocks.getBlob.mockResolvedValueOnce(new Blob(['not an image'], { type: 'text/html' }));
  await openDetails();
  for (let attempt = 0; attempt < 2; attempt++) {
    fireEvent.click(screen.getByRole('button', { name: 'View payment proof' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Payment proof could not be loaded.'));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close proof preview' }));
  }
  expect(mocks.createObjectURL).not.toHaveBeenCalled();
  expect(mocks.getDownloadURL).not.toHaveBeenCalled();
});
