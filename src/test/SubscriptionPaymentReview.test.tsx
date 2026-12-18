import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SubscriptionPaymentReview } from '../SubscriptionPaymentReview';

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  ref: vi.fn(),
  getBytes: vi.fn(),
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
  getBytes: mocks.getBytes,
  getDownloadURL: mocks.getDownloadURL,
}));

const path = 'subscription-payment-proofs/GREEN-WAVE/qa-admin/proof.jpg';
const submission = {
  submissionId: 'qa-submission', communityId: 'GREEN-WAVE', submittedBy: 'qa-admin',
  contractStartsAtMs: Date.UTC(2026, 11, 13), installment: 1, amountMinor: 978800,
  paidAtMs: Date.UTC(2026, 11, 18), method: 'upi', reference: 'QA-TEST-SUB-001',
  proofStoragePath: path, status: 'pending',
};
// Bounded Firebase downloads are raw bytes, without a usable MIME type.
const image = () => Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10).buffer;
const maxBytes = 10 * 1024 * 1024;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.call.mockResolvedValue([{ ...submission }]);
  mocks.ref.mockImplementation((_storage, name) => ({ fullPath: name }));
  mocks.getBytes.mockResolvedValue(image());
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
  fireEvent.click(await screen.findByRole('button', { name: /^View$/ }));
}

it('loads the authenticated proof in the current review and revokes it on close', async () => {
  await openDetails();
  expect(mocks.getBytes).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'View payment proof' }));
  const preview = await screen.findByRole('img', { name: 'Uploaded payment proof' });
  expect(preview).toHaveAttribute('src', 'blob:payment-proof-test');
  expect(mocks.ref).toHaveBeenCalledWith(mocks.storage, path);
  expect(mocks.getBytes).toHaveBeenCalledWith({ fullPath: path }, maxBytes + 1);
  expect(mocks.createObjectURL.mock.calls[0][0]).toBeInstanceOf(Blob);
  expect(mocks.createObjectURL.mock.calls[0][0]).toMatchObject({ type: 'image/jpeg', size: image().byteLength });
  expect(mocks.getDownloadURL).not.toHaveBeenCalled();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Reject$/ })).toBeEnabled();

  fireEvent.click(screen.getByRole('button', { name: 'Close proof preview' }));
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(mocks.revokeObjectURL).toHaveBeenCalledWith('blob:payment-proof-test');

  fireEvent.click(screen.getByRole('button', { name: 'View payment proof' }));
  await screen.findByRole('img', { name: 'Uploaded payment proof' });
  fireEvent.click(screen.getByRole('button', { name: /^Close$/ }));
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(mocks.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it('discards an outstanding download if the proof details are closed', async () => {
  let resolveDownload!: (bytes: ArrayBuffer) => void;
  mocks.getBytes.mockImplementationOnce(() => new Promise<ArrayBuffer>(resolve => {
    resolveDownload = resolve;
  }));
  await openDetails();
  fireEvent.click(screen.getByRole('button', { name: 'View payment proof' }));
  expect(screen.getByText('Loading payment proof…')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Close$/ }));
  await act(async () => { resolveDownload(image()); });
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(mocks.createObjectURL).not.toHaveBeenCalled();
});

it('handles an unavailable or invalid image without falling back to a download URL', async () => {
  mocks.getBytes.mockRejectedValueOnce(Error('Unauthorized'));
  mocks.getBytes.mockResolvedValueOnce(Uint8Array.of(0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e).buffer);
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

it.each([
  ['PNG', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png'],
  ['WebP', [0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50], 'image/webp'],
] as const)('constructs a correctly typed %s preview from raw bytes', async (_name, signature, type) => {
  mocks.getBytes.mockResolvedValueOnce(Uint8Array.from(signature).buffer);
  await openDetails();
  fireEvent.click(screen.getByRole('button', { name: 'View payment proof' }));
  await screen.findByRole('img', { name: 'Uploaded payment proof' });
  expect(mocks.createObjectURL.mock.calls[0][0]).toMatchObject({ type, size: signature.length });
  expect(mocks.getDownloadURL).not.toHaveBeenCalled();
});

it('rejects empty and oversized downloads, including valid image signatures', async () => {
  const oversized = new Uint8Array(maxBytes + 1);
  oversized.set(new Uint8Array(image()));
  mocks.getBytes.mockResolvedValueOnce(new ArrayBuffer(0));
  mocks.getBytes.mockResolvedValueOnce(oversized.buffer);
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
