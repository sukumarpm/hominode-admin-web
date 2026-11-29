import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  createComplaint,
  createFacility,
  createVisitor,
  currentAuthority,
  uploadEventImages,
  deleteFacilityImage,
  getCommunityPaymentConfig,
  parseCommunityPaymentConfig,
  recordOfflinePayment,
  recordOfflinePaymentV2,
  updateCommunityPaymentConfig,
  communityPaymentConfigPayload,
  setFacilityAvailability,
  submitProof,
  updateFacility,
  updateScoped,
  uploadFacilityImages,
} from '../actions';
import { type CreateFacilityInput, type Data, type UpdateFacilityInput } from '../models';
import { adminData, makeSession, residentData } from './fixtures';
import { saveOfflinePaymentAttemptV2, type OfflinePaymentAttemptV2 } from '../offlinePaymentV2';
const m = vi.hoisted(() => ({
  user: {
    uid: 'resident-1',
    phoneNumber: '+639171234567',
    getIdTokenResult: async () => ({ signInProvider: 'phone' }),
  } as {
    uid: string;
    phoneNumber: string;
    getIdTokenResult: () => Promise<{ signInProvider: string }>;
  } | null,
  profile: {} as Data,
  get: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  upload: vi.fn(),
  downloadUrl: vi.fn(),
  deleteObject: vi.fn(),
  storageRef: vi.fn(),
  call: vi.fn(),
}));
vi.mock('../firebase', () => ({
  firebase: () => ({ auth: { get currentUser() { return m.user; } }, db: {}, storage: {} }),
  call: m.call,
}));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => name,
  doc: (_db: unknown, col: string, id: string) => col + '/' + id,
  getDocFromServer: m.get,
  addDoc: m.add,
  updateDoc: m.update,
  serverTimestamp: () => 'SERVER_TIMESTAMP',
  Timestamp: { fromDate: (date: Date) => date, now: () => new Date() },
  getDocs: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  setDoc: m.set,
}));
vi.mock('firebase/storage', () => ({
  ref: m.storageRef,
  uploadBytes: m.upload,
  getDownloadURL: m.downloadUrl,
  deleteObject: m.deleteObject,
  getBlob: vi.fn(),
  getMetadata: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
  m.user = {
    uid: 'resident-1',
    phoneNumber: '+639171234567',
    getIdTokenResult: async () => ({ signInProvider: 'phone' }),
  };
  m.profile = { ...residentData };
  m.storageRef.mockImplementation((_storage: unknown, path: string) => path);
  m.downloadUrl.mockImplementation(
    async (path: string) => `https://storage.example/${encodeURIComponent(path)}`,
  );
  m.deleteObject.mockResolvedValue(undefined);
  m.get.mockImplementation(async (path: string) => ({
    data: () =>
      path.startsWith('communities/')
        ? { name: 'Green Valley', slug: 'green-valley', isActive: true }
        : m.profile,
  }));
});
afterEach(() => vi.restoreAllMocks());

function adminPaymentSession() {
  m.user = {
    uid: 'admin-1',
    phoneNumber: '+639171234567',
    getIdTokenResult: async () => ({ signInProvider: 'phone' }),
  };
  m.profile = { ...adminData };
  return makeSession('admin');
}

function storedPaymentConfig(
  directUpi: Data = {
    enabled: true,
    vpa: ' association@upi-bank ',
    payeeName: ' Green Valley Association ',
  },
): Data {
  return {
    communityId: 'community-1',
    version: 1,
    directUpi,
    updatedBy: 'admin-1',
    updatedAt: new Date('2026-01-02T03:04:05Z'),
  };
}

function mockPaymentDocument(data?: Data) {
  m.get.mockImplementation(async (path: string) => {
    if (path === 'admins/admin-1') return { data: () => m.profile };
    if (path === 'communities/community-1')
      return { data: () => ({ name: 'Green Valley', slug: 'green-valley', isActive: true }) };
    if (path.startsWith('communityPaymentConfigs/'))
      return { exists: () => data !== undefined, data: () => data };
    return { data: () => m.profile };
  });
}

function mockOfflinePaymentBill(
  data: Data = {
    communityId: 'community-1',
    status: 'pending',
    amount: 1250,
  },
) {
  m.get.mockImplementation(async (path: string) => {
    if (path === 'admins/admin-1') return { data: () => m.profile };
    if (path === 'communities/community-1')
      return { data: () => ({ name: 'Green Valley', slug: 'green-valley', isActive: true }) };
    if (path === 'bills/bill-1') return { exists: () => true, data: () => data };
    return { exists: () => false, data: () => undefined };
  });
}

describe('Admin offline payment action', () => {
  it.each([
    ['cash', 'cash'],
    ['bank_transfer', 'bank_transfer'],
    ['cheque', 'cheque'],
  ] as const)(
    'calls trusted settlement for %s only after authority and bill checks',
    async (method, expected) => {
      const session = adminPaymentSession();
      mockOfflinePaymentBill();

      await recordOfflinePayment(session, {
        billId: 'bill-1',
        paymentMethod: method,
        paymentReference: '  RCPT-18  ',
      });

      expect(m.call).toHaveBeenCalledExactlyOnceWith('recordManualPayment', {
        billId: 'bill-1',
        paymentMethod: expected,
        paymentReference: 'RCPT-18',
      });
      expect(m.get.mock.invocationCallOrder.at(-1)).toBeLessThan(
        m.call.mock.invocationCallOrder[0],
      );
    },
  );

  it.each([
    ['paid', { status: 'paid' }],
    ['settlement ID', { status: 'pending', paymentId: 'payment-1' }],
    ['paid timestamp', { status: 'overdue', paidAt: new Date() }],
    ['non-zero paid amount', { status: 'overdue', paidAmount: 1250 }],
    ['foreign community', { status: 'pending', communityId: 'community-2' }],
  ])('does not call settlement for a bill with %s', async (_label, overrides) => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill({ communityId: 'community-1', amount: 1250, ...overrides });

    await expect(
      recordOfflinePayment(session, {
        billId: 'bill-1',
        paymentMethod: 'cash',
        paymentReference: '',
      }),
    ).rejects.toThrow();
    expect(m.call).not.toHaveBeenCalled();
  });

  it('rejects an overlong reference before settlement', async () => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();

    await expect(
      recordOfflinePayment(session, {
        billId: 'bill-1',
        paymentMethod: 'cash',
        paymentReference: 'x'.repeat(201),
      }),
    ).rejects.toThrow('200 characters or fewer');
    expect(m.call).not.toHaveBeenCalled();
  });

  it('does not settle after current admin authority is revoked', async () => {
    const session = adminPaymentSession();
    m.profile = { ...adminData, authorizedCommunityIds: ['community-2'] };
    mockOfflinePaymentBill();

    await expect(
      recordOfflinePayment(session, {
        billId: 'bill-1',
        paymentMethod: 'cash',
        paymentReference: '',
      }),
    ).rejects.toThrow('Community access revoked');
    expect(m.get).toHaveBeenCalledTimes(2);
    expect(m.call).not.toHaveBeenCalled();
  });

  it('turns callable rejection into a safe bill-refresh message', async () => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();
    m.call.mockRejectedValueOnce(Error('internal permission detail'));

    await expect(
      recordOfflinePayment(session, {
        billId: 'bill-1',
        paymentMethod: 'cash',
        paymentReference: '',
      }),
    ).rejects.toThrow('Payment could not be recorded. Refresh the bill and try again.');
    expect(m.call.mock.calls[0][1]).toEqual({
      billId: 'bill-1',
      paymentMethod: 'cash',
      paymentReference: '',
    });
  });
});

describe('Admin Billing V2 offline payment action', () => {
  const attempt: OfflinePaymentAttemptV2 = {
    communityId: 'community-1',
    residentId: 'resident-1',
    amountMinor: 125050,
    paymentMethod: 'bank_transfer',
    paymentReference: 'REF-18',
    idempotencyKey: 'offline_attempt-18',
  };
  const successfulResult = {
    success: true,
    transactionId: 'txn-18',
    allocations: [{ billId: 'bill-2', amountMinor: 125000 }],
    excessCreditMinor: 50,
    alreadyCompleted: false,
  };

  beforeEach(() => {
    localStorage.clear();
  });

  it('calls only the V2 callable with the exact saved request and document-independent idempotency key', async () => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();
    saveOfflinePaymentAttemptV2(attempt);
    m.call.mockResolvedValue(successfulResult);

    await expect(recordOfflinePaymentV2(session, attempt)).resolves.toEqual(successfulResult);
    expect(m.call).toHaveBeenCalledExactlyOnceWith('recordOfflinePaymentV2', attempt);
    expect(localStorage.length).toBe(0);
    expect(m.add).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
    expect(m.set).not.toHaveBeenCalled();
    expect(m.get.mock.invocationCallOrder.at(-1)).toBeLessThan(
      m.call.mock.invocationCallOrder[0],
    );
  });

  it('allows retrying the exact persisted request and key after an ambiguous callable error', async () => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();
    saveOfflinePaymentAttemptV2(attempt);
    m.call.mockRejectedValueOnce(Error('timeout')).mockResolvedValueOnce({
      ...successfulResult,
      alreadyCompleted: true,
    });

    await expect(recordOfflinePaymentV2(session, attempt)).rejects.toThrow('timeout');
    await expect(recordOfflinePaymentV2(session, attempt)).resolves.toMatchObject({
      alreadyCompleted: true,
    });
    expect(localStorage.length).toBe(0);
    expect(m.call.mock.calls.map(([name, payload]) => [name, payload])).toEqual([
      ['recordOfflinePaymentV2', attempt],
      ['recordOfflinePaymentV2', attempt],
    ]);
  });

  it('clears an exact attempt after a fully credit result accounts for the whole payment', async () => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();
    saveOfflinePaymentAttemptV2(attempt);
    m.call.mockResolvedValue({
      ...successfulResult,
      allocations: [],
      excessCreditMinor: attempt.amountMinor,
    });

    await expect(recordOfflinePaymentV2(session, attempt)).resolves.toMatchObject({
      allocations: [],
      excessCreditMinor: attempt.amountMinor,
    });
    expect(localStorage.length).toBe(0);
  });

  it('requires an exact saved attempt before any callable request', async () => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();
    await expect(recordOfflinePaymentV2(session, attempt)).rejects.toThrow('Save this exact');
    expect(m.call).not.toHaveBeenCalled();

    saveOfflinePaymentAttemptV2(attempt);
    await expect(
      recordOfflinePaymentV2(session, { ...attempt, idempotencyKey: 'fresh-key' }),
    ).rejects.toThrow('exact payment attempt');
    expect(m.call).not.toHaveBeenCalled();
  });

  it('does not reach the callable when saving the attempt fails', async () => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw Error('quota exceeded');
    });
    expect(() => saveOfflinePaymentAttemptV2(attempt)).toThrow('quota exceeded');
    await expect(recordOfflinePaymentV2(session, attempt)).rejects.toThrow('Save this exact');
    expect(m.call).not.toHaveBeenCalled();
  });

  it('rejects a community other than the currently authorized selection', async () => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();
    const otherCommunityAttempt = { ...attempt, communityId: 'community-2' };
    saveOfflinePaymentAttemptV2(otherCommunityAttempt);
    await expect(recordOfflinePaymentV2(session, otherCommunityAttempt)).rejects.toThrow(
      'authorized community',
    );
    expect(m.call).not.toHaveBeenCalled();
  });

  it('does not call V2 after current admin access is revoked', async () => {
    const session = adminPaymentSession();
    m.profile = { ...adminData, authorizedCommunityIds: ['community-2'] };
    mockOfflinePaymentBill();
    saveOfflinePaymentAttemptV2(attempt);
    await expect(recordOfflinePaymentV2(session, attempt)).rejects.toThrow('Community access revoked');
    expect(m.call).not.toHaveBeenCalled();
  });

  it('uses no direct financial ledger writes in the V2 action', () => {
    const source = readFileSync('src/actions.ts', 'utf8');
    const start = source.indexOf('export async function recordOfflinePaymentV2(');
    const end = source.indexOf('\n}\n', start);
    expect(start).toBeGreaterThanOrEqual(0);
    const actionSource = source.slice(start, end);
    expect(actionSource).toContain("call('recordOfflinePaymentV2'");
    expect(actionSource).not.toMatch(
      /paymentTransactions|paymentAllocations|residentCreditEntries|residentFinancialAccounts|paymentSettlementsV2|\b(addDoc|setDoc|updateDoc)\s*\(/,
    );
  });

  it.each([
    ['failed response', { ...successfulResult, success: false }],
    ['missing transaction id', { ...successfulResult, transactionId: '' }],
    ['missing allocations', { ...successfulResult, allocations: undefined }],
    ['unsafe excess credit', { ...successfulResult, excessCreditMinor: Number.MAX_SAFE_INTEGER + 1 }],
    ['allocation plus credit total mismatch', { ...successfulResult, excessCreditMinor: 49 }],
    ['malformed allocation mixed with valid allocation', {
      ...successfulResult,
      allocations: [...successfulResult.allocations, { billId: '', amountMinor: 1 }],
      excessCreditMinor: 0,
    }],
  ])('rejects %s and leaves the saved attempt unresolved', async (_label, response) => {
    const session = adminPaymentSession();
    mockOfflinePaymentBill();
    saveOfflinePaymentAttemptV2(attempt);
    m.call.mockResolvedValue(response);
    await expect(recordOfflinePaymentV2(session, attempt)).rejects.toThrow('response could not be validated');
    expect(localStorage.length).toBe(1);
  });
});

describe('community payment config actions', () => {
  it('returns a safe disabled representation when the config document is missing', async () => {
    mockPaymentDocument();
    const config = await getCommunityPaymentConfig(adminPaymentSession());
    expect(config).toMatchObject({
      communityId: 'community-1',
      version: 1,
      directUpi: { enabled: false },
      updatedAt: null,
      configured: false,
    });
    expect(m.get.mock.calls.map(([path]) => path)).toEqual([
      'admins/admin-1',
      'communities/community-1',
      'communityPaymentConfigs/community-1',
    ]);
  });

  it('parses enabled config and trims destination values', () => {
    const config = parseCommunityPaymentConfig('community-1', storedPaymentConfig());
    expect(config).toMatchObject({
      communityId: 'community-1',
      directUpi: {
        enabled: true,
        vpa: 'association@upi-bank',
        payeeName: 'Green Valley Association',
      },
      updatedBy: 'admin-1',
      configured: true,
    });
    expect(config.updatedAt).toEqual(new Date('2026-01-02T03:04:05Z'));
  });

  it('never exposes stale destination data for a disabled config', async () => {
    mockPaymentDocument(
      storedPaymentConfig({ enabled: false, vpa: 'stale@upi', payeeName: 'Old name' }),
    );
    const config = await getCommunityPaymentConfig(adminPaymentSession());
    expect(config.directUpi).toEqual({ enabled: false });
  });

  it.each([
    { version: 2 },
    { communityId: 'community-2' },
    { directUpi: { enabled: true, vpa: 'missing-handle', payeeName: 'Association' } },
    { directUpi: { enabled: true, vpa: 'a@@b', payeeName: 'Association' } },
    { directUpi: { enabled: true, vpa: 'a@b', payeeName: '  ' } },
    { updatedBy: '  ' },
    { updatedAt: 'not a timestamp' },
  ])('rejects malformed stored configuration %#', (override) => {
    expect(() =>
      parseCommunityPaymentConfig('community-1', {
        ...storedPaymentConfig(),
        ...override,
      }),
    ).toThrow('Payment configuration is invalid.');
  });

  it('revalidates authority before reading the payment config', async () => {
    await expect(getCommunityPaymentConfig(makeSession('resident'))).rejects.toThrow(
      'An administrator is required.',
    );
    expect(m.get.mock.calls.map(([path]) => path)).toEqual([
      'users/resident-1',
      'communities/community-1',
    ]);
  });

  it('builds enabled and disabled payloads without stale disabled fields', () => {
    expect(
      communityPaymentConfigPayload({
        enabled: true,
        vpa: ' assoc@upi ',
        payeeName: ' Green Valley ',
      }),
    ).toEqual({
      directUpi: { enabled: true, vpa: 'assoc@upi', payeeName: 'Green Valley' },
    });
    expect(
      communityPaymentConfigPayload({
        enabled: false,
        vpa: 'stale@upi',
        payeeName: 'Stale Name',
      }),
    ).toEqual({ directUpi: { enabled: false } });
    expect(() => communityPaymentConfigPayload({ enabled: true, vpa: 'a@b' })).toThrow(
      'A VPA and payee name are required',
    );
  });

  it('does not allow a resident to update payment config', async () => {
    await expect(
      updateCommunityPaymentConfig(makeSession('resident'), { enabled: false }),
    ).rejects.toThrow('An administrator is required.');
    expect(m.call).not.toHaveBeenCalled();
    expect(m.get.mock.calls.map(([path]) => path)).toEqual([
      'users/resident-1',
      'communities/community-1',
    ]);
  });

  it('does not allow an Admin whose community access was revoked to update', async () => {
    const session = adminPaymentSession();
    m.profile = { ...adminData, authorizedCommunityIds: ['community-2'] };
    await expect(updateCommunityPaymentConfig(session, { enabled: false })).rejects.toThrow(
      'Community access revoked.',
    );
    expect(m.call).not.toHaveBeenCalled();
    expect(m.get.mock.calls.map(([path]) => path)).toEqual([
      'admins/admin-1',
      'communities/community-1',
    ]);
  });

  it('sends trimmed enabled values for the revalidated selected community', async () => {
    mockPaymentDocument(
      storedPaymentConfig({
        enabled: true,
        vpa: 'server@upi-bank',
        payeeName: 'Server Association',
      }),
    );
    await updateCommunityPaymentConfig(adminPaymentSession(), {
      enabled: true,
      vpa: ' submitted@upi-bank ',
      payeeName: ' Submitted Name ',
    });
    expect(m.call).toHaveBeenCalledExactlyOnceWith('updateCommunityPaymentConfig', {
      communityId: 'community-1',
      directUpi: {
        enabled: true,
        vpa: 'submitted@upi-bank',
        payeeName: 'Submitted Name',
      },
    });
    expect(m.get.mock.calls.map(([path]) => path)).toEqual([
      'admins/admin-1',
      'communities/community-1',
      'communityPaymentConfigs/community-1',
    ]);
  });

  it('sends exactly the disabled payload without destination fields', async () => {
    mockPaymentDocument(storedPaymentConfig({ enabled: false }));
    await updateCommunityPaymentConfig(adminPaymentSession(), {
      enabled: false,
      vpa: 'stale@upi',
      payeeName: 'Stale Name',
    });
    expect(m.call).toHaveBeenCalledExactlyOnceWith('updateCommunityPaymentConfig', {
      communityId: 'community-1',
      directUpi: { enabled: false },
    });
    expect(m.call.mock.calls[0][1]).not.toHaveProperty('vpa');
    expect(m.call.mock.calls[0][1]).not.toHaveProperty('payeeName');
  });

  it('ignores caller-supplied community IDs and returns the authoritative reread', async () => {
    mockPaymentDocument(
      storedPaymentConfig({
        enabled: true,
        vpa: 'server@upi-bank',
        payeeName: 'Server Association',
      }),
    );
    const input = {
      enabled: true,
      vpa: 'client@upi-bank',
      payeeName: 'Client Association',
      communityId: 'community-2',
    } as unknown as Parameters<typeof updateCommunityPaymentConfig>[1];
    const config = await updateCommunityPaymentConfig(adminPaymentSession(), input);
    expect(m.call.mock.calls[0][1]).toMatchObject({ communityId: 'community-1' });
    expect(config.directUpi).toEqual({
      enabled: true,
      vpa: 'server@upi-bank',
      payeeName: 'Server Association',
    });
    expect(m.get.mock.calls.at(-1)?.[0]).toBe('communityPaymentConfigs/community-1');
  });
});
it('creates complaints with canonical ownership and pending status', async () => {
  await createComplaint(makeSession(), {
    title: 'Broken tap',
    description: 'Kitchen tap is leaking',
    category: 'Plumbing',
  });
  expect(m.add).toHaveBeenCalledWith(
    'complaints',
    expect.objectContaining({
      userId: 'resident-1',
      residentId: 'resident-1',
      communityId: 'community-1',
      flatId: 'unit-1',
      status: 'pending',
      category: 'plumbing',
      createdAt: 'SERVER_TIMESTAMP',
    }),
  );
});
it('creates visitor invitations through the protected callable without client credentials', async () => {
  m.call.mockResolvedValue({ visitorId: 'visitor-1' });
  const session = makeSession();
  session.community = { ...session.community!, data: { ...session.community!.data, timeZone: 'Asia/Manila' } };
  m.get.mockImplementation(async (path: string) => ({ data: () =>
    path.startsWith('communities/') ? { ...session.community!.data, name: 'Green Valley',
      slug: 'green-valley', isActive: true } : m.profile }));
  await createVisitor(session, {
    visitorName: 'Test Visitor',
    purpose: 'Friend',
    expectedArrival: '2099-09-09T12:00',
  });
  expect(m.call).toHaveBeenCalledWith('createVisitorInvitation', expect.objectContaining({
    visitorName: 'Test Visitor',
    purpose: 'Friend',
    expectedArrival: Date.parse('2099-09-09T04:00:00Z'),
  }));
  const request = m.call.mock.calls[0][1];
  expect(request).not.toHaveProperty('qrToken');
  expect(request).not.toHaveProperty('visitorPassCode');
  expect(request).not.toHaveProperty('communityId');
  expect(request).not.toHaveProperty('flatId');
  expect(m.add).not.toHaveBeenCalledWith('visitors', expect.anything());
});
it('blocks legacy visitor direct writes before Firestore access', async () => {
  await expect(updateScoped(makeSession('admin'), 'visitors', 'visitor-1', {
    status: 'approved', isApproved: true, authorizationState: 'admin_authorized',
    qrToken: 'forged', visitorPassCode: 'FORGED',
  })).rejects.toThrow(/decideVisitorInvitation/);
  expect(m.get).not.toHaveBeenCalled();
  expect(m.update).not.toHaveBeenCalled();
});
it('refuses stale unit assignments before writing', async () => {
  m.profile = { ...residentData, flatId: 'different-unit' };
  await expect(
    createComplaint(makeSession(), { title: 'Test', description: 'Test', category: 'other' }),
  ).rejects.toThrow('assignment changed');
  expect(m.add).not.toHaveBeenCalled();
});
it('refuses expired authentication before reading or writing data', async () => {
  m.user = null;
  await expect(currentAuthority(makeSession())).rejects.toThrow('Sign in again');
  expect(m.get).not.toHaveBeenCalled();
});
it('revalidates current admin assignments before mutations', async () => {
  const session = makeSession('admin');
  m.user = {
    uid: 'admin-1',
    phoneNumber: '+639171234567',
    getIdTokenResult: async () => ({ signInProvider: 'phone' }),
  };
  m.profile = { ...adminData, authorizedCommunityIds: ['community-2'] };
  await expect(currentAuthority(session)).rejects.toThrow('Community access revoked');
});
it('starts profile and community authority reads together and rejects auth changes during them', async () => {
  const session = makeSession('admin');
  const admin = adminPaymentSession();
  m.get.mockClear();
  const pending: Array<(value: { exists: () => boolean; data: () => Data }) => void> = [];
  m.get.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  const result = currentAuthority(admin);
  while (m.get.mock.calls.length < 2) await Promise.resolve();
  expect(m.get).toHaveBeenCalledTimes(2);
  const profile = { ...adminData };
  const community = { name: 'Green Valley', slug: 'green-valley', isActive: true };
  pending[0]({ exists: () => true, data: () => profile });
  m.user = { ...m.user!, uid: 'different-user' };
  pending[1]({ exists: () => true, data: () => community });
  await expect(result).rejects.toThrow('Sign in again');
  expect(session.community?.id).toBe('community-1');
});
it('measures two independent authority reads under controlled server latency', async () => {
  const admin = adminPaymentSession();
  const delayMs = 25;
  m.get.mockImplementation(async (path: string) => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return {
      exists: () => true,
      data: () => path.startsWith('communities/')
        ? { name: 'Green Valley', slug: 'green-valley', isActive: true }
        : adminData,
    };
  });
  const start = performance.now();
  await currentAuthority(admin);
  const elapsed = performance.now() - start;
  expect(m.get).toHaveBeenCalledTimes(2);
  console.info(`[synthetic authority] reads=2 delayEachMs=${delayMs} parallelMs=${elapsed.toFixed(1)} sequentialCounterfactualMs=${(2 * delayMs).toFixed(1)}`);
});
it('rejects either failed authority read and detects a changed selected community', async () => {
  const admin = adminPaymentSession();
  m.get.mockImplementation(async (path: string) => {
    if (path.startsWith('communities/')) throw Error('community read failed');
    return { exists: () => true, data: () => adminData };
  });
  await expect(currentAuthority(admin)).rejects.toThrow('community read failed');
  m.get.mockImplementation(async (path: string) => {
    if (!path.startsWith('communities/')) throw Error('profile read failed');
    return { exists: () => true, data: () => ({ name: 'Green Valley', slug: 'green-valley', isActive: true }) };
  });
  await expect(currentAuthority(admin)).rejects.toThrow('profile read failed');
  const releases: Array<(value: { exists: () => boolean; data: () => Data }) => void> = [];
  m.get.mockClear();
  m.get.mockImplementation(() => new Promise((resolve) => releases.push(resolve)));
  const switched = currentAuthority(admin);
  while (m.get.mock.calls.length < 2) await Promise.resolve();
  expect(m.get).toHaveBeenCalledTimes(2);
  admin.community = { ...admin.community!, id: 'community-2' };
  releases[0]({ exists: () => true, data: () => adminData });
  releases[1]({ exists: () => true, data: () => ({ name: 'Green Valley', slug: 'green-valley', isActive: true }) });
  await expect(switched).rejects.toThrow('community changed');
});
describe('Admin event image upload', () => {
  function setupEventRead() {
    const admin = adminPaymentSession();
    m.get.mockImplementation(async (path: string) => ({
      exists: () => true,
      data: () => path.startsWith('communities/')
        ? { name: 'Green Valley', slug: 'green-valley', isActive: true }
        : path.startsWith('events_announcements/')
          ? { communityId: 'community-1', images: [] }
          : adminData,
    }));
    return admin;
  }
  const files = (count: number) => Array.from({ length: count }, (_, index) =>
    new File([`image-${index}`], `image-${index}.jpg`, { type: 'image/jpeg' }),
  );
  it.each([1, 3, 6])('uploads %i images with concurrency capped at three', async (count) => {
    const admin = setupEventRead();
    const selected = files(count);
    let active = 0, maximum = 0;
    m.upload.mockImplementation(async () => {
      active++; maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active--;
    });
    const sequentialStart = performance.now();
    for (const file of selected) {
      const object = m.storageRef({}, `synthetic-sequential/${file.name}`);
      await m.upload(object, file, { contentType: file.type });
      await m.downloadUrl(object);
    }
    const sequentialMs = performance.now() - sequentialStart;
    active = 0; maximum = 0;
    const start = performance.now();
    let transferStart = 0, transferMs = 0;
    const result = await uploadEventImages(admin, 'event-1', selected, (stage) => {
      if (stage === 'uploading') transferStart = performance.now();
      if (stage === 'finalizing') transferMs = performance.now() - transferStart;
    });
    const elapsed = performance.now() - start;
    expect(result).toHaveLength(count);
    expect(result.map((image) => image.name)).toEqual(selected.map((file) => file.name));
    expect(maximum).toBeLessThanOrEqual(3);
    expect(m.update).toHaveBeenCalledTimes(1);
    console.info(`[synthetic upload] count=${count} sequentialBaselineMs=${sequentialMs.toFixed(1)} parallelTransfersMs=${transferMs.toFixed(1)} endToEndMs=${elapsed.toFixed(1)} maxConcurrent=${maximum}`);
  });
  it('preserves input order when independent uploads complete out of order', async () => {
    const admin = setupEventRead();
    m.upload.mockImplementation(async (_path: string, file: File) => {
      const delay = file.name === 'image-0.jpg' ? 40 : file.name === 'image-1.jpg' ? 20 : 5;
      await new Promise((resolve) => setTimeout(resolve, delay));
    });
    const chosen = files(3);
    const result = await uploadEventImages(admin, 'event-1', chosen);
    expect(result.map((image) => image.name)).toEqual(chosen.map((file) => file.name));
  });
  it('waits for in-flight uploads, cleans all paths after partial failure, and allows retry', async () => {
    const admin = setupEventRead();
    const stages: string[] = [];
    let call = 0;
    m.upload.mockImplementation(async () => {
      const current = call++;
      await new Promise((resolve) => setTimeout(resolve, current === 0 ? 5 : 30));
      if (current === 0) throw Error('synthetic upload failure');
    });
    await expect(uploadEventImages(admin, 'event-1', files(3), (stage) => stages.push(stage)))
      .rejects.toThrow('synthetic upload failure');
    expect(stages).toEqual(['preparing', 'uploading']);
    expect(m.deleteObject).toHaveBeenCalledTimes(3);
    expect(m.update).not.toHaveBeenCalled();
    m.upload.mockResolvedValue(undefined);
    stages.length = 0;
    await expect(uploadEventImages(admin, 'event-1', files(3), (stage) => stages.push(stage)))
      .resolves.toHaveLength(3);
    expect(stages).toEqual(['preparing', 'uploading', 'finalizing', 'completed']);
    expect(m.update).toHaveBeenCalledTimes(1);
  });
  it('rejects invalid selections before uploading any image', async () => {
    const admin = setupEventRead();
    await expect(uploadEventImages(admin, 'event-1', [
      new File(['bad'], 'bad.gif', { type: 'image/gif' }),
    ])).rejects.toThrow('Choose JPG, PNG or WebP');
    expect(m.upload).not.toHaveBeenCalled();
  });
});
it('rejects invalid receipt files without uploading', async () => {
  await expect(
    submitProof(makeSession(), 'bill-1', new File(['text'], 'receipt.txt', { type: 'text/plain' })),
  ).rejects.toThrow('Choose a JPG');
  expect(m.upload).not.toHaveBeenCalled();
});

describe('facility writes', () => {
  let records: Record<string, Data | undefined>;
  const input = (): CreateFacilityInput => ({
    name: '  Function Hall  ',
    type: '  Hall  ',
    buildingId: 'tower-1',
    description: '  Shared hall  ',
    iconName: '  meeting_room  ',
    imageUrl: '  https://example.com/hall.jpg  ',
    timeSlots: ['  09:00–10:00  ', 'Evening'],
    isAvailable: true,
    isFree: false,
    pricePerDay: 150,
  });
  beforeEach(() => {
    m.user!.uid = 'admin-1';
    m.profile = { ...adminData, name: 'Current Admin' };
    records = {
      'buildings/tower-1': { communityId: 'community-1', buildingName: 'Tower A' },
      'amenities/facility-1': {
        communityId: 'community-1',
        buildingId: 'tower-1',
        buildingName: 'Tower A',
        name: 'Old hall',
        isFree: false,
        pricePerDay: 150,
        adminId: 'original-admin',
        createdAt: 'ORIGINAL_TIMESTAMP',
        maxCapacity: 50,
        allowMultipleBookings: true,
        bookingDurations: ['2 hours'],
        hasSubscriptionPackages: true,
        subscriptionPackages: { monthly: { price: 1000 } },
        legacyField: { nested: ['keep me'] },
      },
    };
    m.get.mockImplementation(async (path: string) => ({
      data: () =>
        path.startsWith('communities/')
          ? { name: 'Green Valley', slug: 'green-valley', isActive: true }
          : path.startsWith('admins/') || path.startsWith('users/')
            ? m.profile
            : records[path],
    }));
    m.add.mockResolvedValue({ id: 'new-facility' });
    m.update.mockImplementation(async (path: string, fields: Data) => {
      records[path] = { ...records[path], ...fields };
    });
  });

  it('creates in the current community with normalized fields, defaults and current attribution', async () => {
    await expect(createFacility(makeSession('admin'), input())).resolves.toEqual({
      id: 'new-facility',
    });
    expect(m.get.mock.calls.map(([path]) => path)).toEqual([
      'admins/admin-1',
      'communities/community-1',
      'buildings/tower-1',
    ]);
    expect(m.add).toHaveBeenCalledExactlyOnceWith('amenities', {
      name: 'Function Hall',
      type: 'Hall',
      buildingId: 'tower-1',
      buildingName: 'Tower A',
      description: 'Shared hall',
      iconName: 'meeting_room',
      imageUrl: 'https://example.com/hall.jpg',
      timeSlots: ['09:00–10:00', 'Evening'],
      isAvailable: true,
      isFree: false,
      pricingMode: 'flat',
      pricePerDay: 150,
      communityId: 'community-1',
      adminId: 'admin-1',
      authorId: 'admin-1',
      authorName: 'Current Admin',
      maxCapacity: 1,
      allowMultipleBookings: false,
      bookingDurations: ['1 hour'],
      hasSubscriptionPackages: false,
      subscriptionPackages: {},
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    });
    expect(m.call).not.toHaveBeenCalled();
  });

  it('ignores forged community, building name, metadata and advanced defaults on create', async () => {
    const values = {
      ...input(),
      communityId: 'community-2',
      buildingName: 'Forged',
      adminId: 'forged',
      authorId: 'forged',
      authorName: 'Forged',
      createdAt: 'forged',
      updatedAt: 'forged',
      maxCapacity: 99,
      subscriptionPackages: { forged: true },
      arbitrary: true,
    };
    await createFacility(makeSession('admin'), values);
    expect(m.add.mock.calls[0][1]).toMatchObject({
      communityId: 'community-1',
      buildingName: 'Tower A',
      adminId: 'admin-1',
      authorId: 'admin-1',
      authorName: 'Current Admin',
      maxCapacity: 1,
      subscriptionPackages: {},
      createdAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    });
    expect(m.add.mock.calls[0][1]).not.toHaveProperty('arbitrary');
  });

  it.each([
    [undefined, 'Building does not exist'],
    [{ communityId: 'community-2', name: 'Other tower' }, 'outside your community'],
    [{ name: 'Unscoped tower' }, 'outside your community'],
  ])('rejects a missing or out-of-scope building (%j)', async (building, message) => {
    records['buildings/tower-1'] = building;
    await expect(createFacility(makeSession('admin'), input())).rejects.toThrow(message);
    expect(m.add).not.toHaveBeenCalled();
  });

  it('supports legacy building names, optional text and facilities without slots', async () => {
    records['buildings/tower-1'] = { communityId: 'community-1', name: '  Legacy Tower  ' };
    const values = input();
    delete values.timeSlots;
    delete values.description;
    delete values.iconName;
    delete values.imageUrl;
    await createFacility(makeSession('admin'), values);
    expect(m.add.mock.calls[0][1]).toMatchObject({ buildingName: 'Legacy Tower', timeSlots: [] });
    expect(m.add.mock.calls[0][1]).not.toHaveProperty('description');
  });

  it('applies allowlisted partial edits while preserving ownership, metadata and advanced fields', async () => {
    const original = structuredClone(records['amenities/facility-1']);
    await updateFacility(makeSession('admin'), 'facility-1', {
      name: '  Updated hall  ',
      type: '  Event space  ',
      description: '  New description  ',
      iconName: '  event  ',
      imageUrl: '  http://example.com/new.jpg  ',
      timeSlots: ['  Anytime  '],
      isAvailable: false,
      isFree: false,
      pricingMode: 'flat',
      pricePerDay: 200,
    });
    const expected = {
      name: 'Updated hall',
      type: 'Event space',
      description: 'New description',
      iconName: 'event',
      imageUrl: 'http://example.com/new.jpg',
      timeSlots: ['Anytime'],
      isAvailable: false,
      isFree: false,
      pricingMode: 'flat',
      pricePerDay: 200,
      updatedAt: 'SERVER_TIMESTAMP',
    };
    expect(m.update).toHaveBeenCalledExactlyOnceWith('amenities/facility-1', expected);
    expect(records['amenities/facility-1']).toEqual({ ...original, ...expected });
  });

  it.each([
    'communityId',
    'buildingId',
    'buildingName',
    'adminId',
    'authorName',
    'createdAt',
    'updatedAt',
    'maxCapacity',
    'subscriptionPackages',
    'arbitrary',
    'legacyField.nested',
  ])('rejects noneditable update field %s', async (key) => {
    const values = { name: 'Hall', [key]: 'forged' };
    await expect(updateFacility(makeSession('admin'), 'facility-1', values)).rejects.toThrow(
      'not editable',
    );
    expect(m.update).not.toHaveBeenCalled();
  });

  it('allows unrelated edits to legacy documents without imposing create defaults or pricing validation', async () => {
    records['amenities/facility-1'] = {
      communityId: 'community-1',
      legacyField: 'keep',
      pricePerDay: 'legacy',
    };
    await updateFacility(makeSession('admin'), 'facility-1', { name: '  Hall  ' });
    expect(records['amenities/facility-1']).toEqual({
      communityId: 'community-1',
      legacyField: 'keep',
      pricePerDay: 'legacy',
      name: 'Hall',
      updatedAt: 'SERVER_TIMESTAMP',
    });
  });

  it.each([true, false])(
    'toggles availability to %s with only its timestamp',
    async (available) => {
      const original = structuredClone(records['amenities/facility-1']);
      await setFacilityAvailability(makeSession('admin'), 'facility-1', available);
      expect(m.update).toHaveBeenCalledExactlyOnceWith('amenities/facility-1', {
        isAvailable: available,
        updatedAt: 'SERVER_TIMESTAMP',
      });
      expect(records['amenities/facility-1']).toEqual({
        ...original,
        isAvailable: available,
        updatedAt: 'SERVER_TIMESTAMP',
      });
    },
  );

  const targetMutations = [
    ['update', (s = makeSession('admin')) => updateFacility(s, 'facility-1', { name: 'Hall' })],
    ['availability', (s = makeSession('admin')) => setFacilityAvailability(s, 'facility-1', false)],
  ] as const;
  describe.each(targetMutations)('%s target checks', (_label, mutate) => {
    it.each([undefined, { communityId: 'community-2' }, {}])(
      'rejects a missing or foreign target (%j)',
      async (target) => {
        records['amenities/facility-1'] = target;
        await expect(mutate()).rejects.toThrow(
          target ? 'outside your community' : 'does not exist',
        );
        expect(m.update).not.toHaveBeenCalled();
      },
    );
  });
  describe.each([
    ['create', (s = makeSession('admin')) => createFacility(s, input())],
    ...targetMutations,
  ] as const)('%s authority checks', (_label, mutate) => {
    it('revalidates admin and community from the server', async () => {
      m.profile = { ...adminData, authorizedCommunityIds: ['community-2'] };
      await expect(mutate()).rejects.toThrow('Community access revoked');
      expect(m.get).toHaveBeenCalledWith('admins/admin-1');
      expect(m.get).toHaveBeenCalledWith('communities/community-1');
      expect(m.add).not.toHaveBeenCalled();
      expect(m.update).not.toHaveBeenCalled();
    });
    it('rejects unauthenticated and non-phone sessions', async () => {
      m.user!.getIdTokenResult = async () => ({ signInProvider: 'password' });
      await expect(mutate()).rejects.toThrow('Phone verification');
      m.user = null;
      await expect(mutate()).rejects.toThrow('Sign in again');
      expect(m.get).not.toHaveBeenCalled();
      expect(m.add).not.toHaveBeenCalled();
      expect(m.update).not.toHaveBeenCalled();
    });
    it('rejects resident accounts', async () => {
      m.user!.uid = 'resident-1';
      m.profile = { ...residentData };
      await expect(mutate(makeSession())).rejects.toThrow('An administrator is required');
      expect(m.add).not.toHaveBeenCalled();
      expect(m.update).not.toHaveBeenCalled();
    });
    it('rejects an admin session whose current profile became a platform account', async () => {
      m.profile = { ...adminData, role: 'superAdmin' };
      await expect(mutate()).rejects.toThrow('An administrator is required');
      expect(m.add).not.toHaveBeenCalled();
      expect(m.update).not.toHaveBeenCalled();
    });
  });

  it('writes zero price for free facilities on create and update', async () => {
    await createFacility(makeSession('admin'), { ...input(), isFree: true });
    expect(m.add.mock.calls[0][1]).toMatchObject({ isFree: true, pricePerDay: 0 });
    await updateFacility(makeSession('admin'), 'facility-1', { isFree: true, pricePerDay: 999 });
    expect(m.update).toHaveBeenLastCalledWith('amenities/facility-1', {
      isFree: true,
      pricingMode: 'free',
      pricePerDay: 0,
      updatedAt: 'SERVER_TIMESTAMP',
    });
    await updateFacility(makeSession('admin'), 'facility-1', { pricePerDay: 100 });
    expect(m.update).toHaveBeenLastCalledWith('amenities/facility-1', {
      isFree: true,
      pricingMode: 'free',
      pricePerDay: 0,
      updatedAt: 'SERVER_TIMESTAMP',
    });
  });
  it('supports differentiated owner and tenant facility pricing', async () => {
    await createFacility(makeSession('admin'), {
      ...input(),
      pricingMode: 'resident_type',
      isFree: false,
      pricePerDay: 999,
      ownerPricePerDay: 100,
      tenantPricePerDay: 150,
    });

    expect(m.add.mock.calls[0][1]).toMatchObject({
      pricingMode: 'resident_type',
      isFree: false,
      pricePerDay: 0,
      ownerPricePerDay: 100,
      tenantPricePerDay: 150,
    });

    m.add.mockClear();
    m.update.mockClear();

    await updateFacility(makeSession('admin'), 'facility-1', {
      pricingMode: 'resident_type',
      isFree: false,
      ownerPricePerDay: 120,
      tenantPricePerDay: 175,
    });

    expect(m.update).toHaveBeenLastCalledWith('amenities/facility-1', {
      pricingMode: 'resident_type',
      isFree: false,
      pricePerDay: 0,
      ownerPricePerDay: 120,
      tenantPricePerDay: 175,
      updatedAt: 'SERVER_TIMESTAMP',
    });
  });
  it('requires both owner and tenant prices for resident-type pricing', async () => {
    await expect(
      createFacility(makeSession('admin'), {
        ...input(),
        pricingMode: 'resident_type',
        isFree: false,
        ownerPricePerDay: 100,
      }),
    ).rejects.toThrow('Tenant price per day');

    await expect(
      createFacility(makeSession('admin'), {
        ...input(),
        pricingMode: 'resident_type',
        isFree: false,
        tenantPricePerDay: 150,
      }),
    ).rejects.toThrow('Owner price per day');

    expect(m.add).not.toHaveBeenCalled();
  });
  it('resolves partial pricing edits and requires a valid price when making legacy facilities paid', async () => {
    await updateFacility(makeSession('admin'), 'facility-1', { isFree: true });
    expect(records['amenities/facility-1']).toMatchObject({ isFree: true, pricePerDay: 0 });
    records['amenities/facility-1']!.pricePerDay = 'legacy';
    m.update.mockClear();
    await expect(
      updateFacility(makeSession('admin'), 'facility-1', { isFree: false }),
    ).rejects.toThrow('Price per day');
    expect(m.update).not.toHaveBeenCalled();
    await updateFacility(makeSession('admin'), 'facility-1', { isFree: false, pricePerDay: 250 });
    expect(records['amenities/facility-1']).toMatchObject({ isFree: false, pricePerDay: 250 });
  });

  it('accepts an ordered facility gallery and keeps legacy imageUrl synchronized to its primary image', async () => {
    const images = [
      {
        url: 'https://storage.example/primary.jpg',
        storagePath: 'facility_images/community-1/facility-1/primary.jpg',
        name: 'primary.jpg',
      },
      {
        url: 'https://storage.example/second.webp',
        storagePath: 'facility_images/community-1/facility-1/second.webp',
        name: 'second.webp',
      },
    ];

    await updateFacility(makeSession('admin'), 'facility-1', { images });

    expect(m.update).toHaveBeenCalledExactlyOnceWith('amenities/facility-1', {
      images,
      imageUrl: images[0].url,
      updatedAt: 'SERVER_TIMESTAMP',
    });
  });

  it('clears legacy imageUrl when the ordered facility gallery is cleared', async () => {
    await updateFacility(makeSession('admin'), 'facility-1', { images: [] });
    expect(m.update).toHaveBeenCalledExactlyOnceWith('amenities/facility-1', {
      images: [],
      imageUrl: '',
      updatedAt: 'SERVER_TIMESTAMP',
    });
  });

  it('rejects gallery metadata outside the target facility storage scope', async () => {
    await expect(
      updateFacility(makeSession('admin'), 'facility-1', {
        images: [
          {
            url: 'https://storage.example/wrong.jpg',
            storagePath: 'facility_images/community-2/facility-1/wrong.jpg',
          },
        ],
      }),
    ).rejects.toThrow('outside this facility');
    expect(m.update).not.toHaveBeenCalled();
  });

  it('uploads multiple validated facility images into the facility storage scope', async () => {
    const files = [
      new File(['jpg'], 'front.jpg', { type: 'image/jpeg' }),
      new File(['webp'], 'inside.webp', { type: 'image/webp' }),
    ];

    const result = await uploadFacilityImages(makeSession('admin'), 'facility-1', files);

    expect(m.upload).toHaveBeenCalledTimes(2);
    expect(m.downloadUrl).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ name: 'front.jpg' });
    expect(result[1]).toMatchObject({ name: 'inside.webp' });
    for (const image of result)
      expect(image.storagePath).toMatch(
        /^facility_images\/community-1\/facility-1\/.+\.(jpg|webp)$/,
      );
    expect(result.every((image) => image.url.startsWith('https://storage.example/'))).toBe(true);
  });

  it.each([
    new File(['gif'], 'animated.gif', { type: 'image/gif' }),
    new File([], 'empty.jpg', { type: 'image/jpeg' }),
  ])('rejects unsupported or empty facility image files before uploading', async (file) => {
    await expect(uploadFacilityImages(makeSession('admin'), 'facility-1', [file])).rejects.toThrow(
      'JPG, PNG or WebP',
    );
    expect(m.upload).not.toHaveBeenCalled();
  });

  it('rejects more than six facility images before uploading', async () => {
    const files = Array.from(
      { length: 7 },
      (_, index) => new File(['x'], `${index}.jpg`, { type: 'image/jpeg' }),
    );
    await expect(uploadFacilityImages(makeSession('admin'), 'facility-1', files)).rejects.toThrow(
      'at most 6 images',
    );
    expect(m.upload).not.toHaveBeenCalled();
  });

  it('deletes only storage objects belonging to the selected facility', async () => {
    const image = {
      url: 'https://storage.example/photo.jpg',
      storagePath: 'facility_images/community-1/facility-1/photo.jpg',
      name: 'photo.jpg',
    };
    await deleteFacilityImage(makeSession('admin'), 'facility-1', image);
    expect(m.deleteObject).toHaveBeenCalledExactlyOnceWith(image.storagePath);

    m.deleteObject.mockClear();
    await expect(
      deleteFacilityImage(makeSession('admin'), 'facility-1', {
        ...image,
        storagePath: 'facility_images/community-1/other-facility/photo.jpg',
      }),
    ).rejects.toThrow('outside this facility');
    expect(m.deleteObject).not.toHaveBeenCalled();
  });

  const invalidFields: [string, unknown][] = [
    ['name', '  '],
    ['name', null],
    ['type', ''],
    ['type', 1],
    ['description', null],
    ['iconName', 42],
    ['timeSlots', 'Morning'],
    ['timeSlots', ['']],
    ['timeSlots', ['  ']],
    ['timeSlots', [42]],
    ['timeSlots', new Array(1)],
    ['imageUrl', 'ftp://example.com/a'],
    ['imageUrl', 'javascript:alert(1)'],
    ['imageUrl', 'https://'],
    ['imageUrl', '/relative.jpg'],
    ['imageUrl', 'https:example.com'],
    ['images', 'not-an-array'],
    [
      'images',
      new Array(7).fill({
        url: 'https://example.com/a.jpg',
        storagePath: 'facility_images/community-1/facility-1/a.jpg',
      }),
    ],
    [
      'images',
      [{ url: '/relative.jpg', storagePath: 'facility_images/community-1/facility-1/a.jpg' }],
    ],
    ['images', [{ url: 'https://example.com/a.jpg', storagePath: '../outside.jpg' }]],
    ['isFree', 'true'],
    ['isAvailable', 1],
    ['pricePerDay', -1],
    ['pricePerDay', NaN],
    ['pricePerDay', Infinity],
    ['pricePerDay', '10'],
  ];
  it.each(['name', 'type', 'buildingId', 'isAvailable', 'isFree', 'pricePerDay'])(
    'requires %s on create',
    async (key) => {
      const values: Data = { ...input() };
      delete values[key];
      await expect(
        createFacility(makeSession('admin'), values as unknown as CreateFacilityInput),
      ).rejects.toThrow();
      expect(m.add).not.toHaveBeenCalled();
    },
  );
  it.each(invalidFields)('rejects invalid %s = %j on create and update', async (key, value) => {
    await expect(
      createFacility(makeSession('admin'), { ...input(), [key]: value } as CreateFacilityInput),
    ).rejects.toThrow();
    await expect(
      updateFacility(makeSession('admin'), 'facility-1', { [key]: value } as UpdateFacilityInput),
    ).rejects.toThrow();
    expect(m.add).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });
  it.each(['', '  ', 'tower/other', '.', '..', '__reserved__', null, 42])(
    'rejects invalid building ID %j',
    async (buildingId) => {
      await expect(
        createFacility(makeSession('admin'), { ...input(), buildingId } as CreateFacilityInput),
      ).rejects.toThrow('Building ID');
      expect(m.add).not.toHaveBeenCalled();
    },
  );
  it('accepts blank optional strings and empty slots to clear values', async () => {
    await updateFacility(makeSession('admin'), 'facility-1', {
      description: ' ',
      iconName: '',
      imageUrl: '  ',
      timeSlots: [],
    });
    expect(m.update).toHaveBeenCalledWith('amenities/facility-1', {
      description: '',
      iconName: '',
      imageUrl: '',
      timeSlots: [],
      updatedAt: 'SERVER_TIMESTAMP',
    });
  });
  it('rejects non-boolean availability', async () => {
    await expect(
      setFacilityAvailability(makeSession('admin'), 'facility-1', 'false' as unknown as boolean),
    ).rejects.toThrow('boolean');
    expect(m.update).not.toHaveBeenCalled();
  });
});

describe('recipient-scoped notification updates', () => {
  function notificationRecord(overrides: Data = {}) {
    m.get.mockImplementation(async (path: string) => ({
      data: () =>
        path.startsWith('communities/')
          ? { name: 'Green Valley', slug: 'green-valley', isActive: true }
          : path.startsWith('notifications/')
            ? { communityId: 'community-1', recipientId: 'admin-1', ...overrides }
            : m.profile,
    }));
  }

  it('revalidates authenticated identity and writes only read-state fields', async () => {
    const s = adminPaymentSession();
    notificationRecord();
    await updateScoped(s, 'notifications', 'support-1', {
      recipientId: 'admin-2',
      message: 'forged',
    });
    expect(m.get).toHaveBeenCalledWith('admins/admin-1');
    expect(m.get).toHaveBeenCalledWith('notifications/support-1');
    expect(m.update).toHaveBeenCalledExactlyOnceWith('notifications/support-1', {
      isRead: true,
      readAt: 'SERVER_TIMESTAMP',
      updatedAt: 'SERVER_TIMESTAMP',
    });
  });

  it.each([
    [{ recipientId: 'admin-2' }, 'Notification access denied'],
    [{ communityId: 'community-2' }, 'outside your community'],
  ])('rejects foreign notification records: %s', async (overrides, expected) => {
    const s = adminPaymentSession();
    notificationRecord(overrides);
    await expect(updateScoped(s, 'notifications', 'support-1', {})).rejects.toThrow(expected);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('rejects a client-supplied identity that does not match Firebase Auth', async () => {
    const s = adminPaymentSession();
    notificationRecord();
    await expect(
      updateScoped({ ...s, uid: 'admin-2' }, 'notifications', 'support-1', {}),
    ).rejects.toThrow('Sign in again');
    expect(m.update).not.toHaveBeenCalled();
  });

  it('propagates failed writes without confirming success', async () => {
    const s = adminPaymentSession();
    notificationRecord();
    m.update.mockRejectedValueOnce(Error('permission-denied'));
    await expect(updateScoped(s, 'notifications', 'support-1', {})).rejects.toThrow(
      'permission-denied',
    );
  });
});

it('receipt preview rejects unrelated paths and mismatched Storage provenance without reading bytes', async () => {
  const {receiptBlob}=await import('../actions');
  const {getBlob,getMetadata}=await import('firebase/storage');
  const session=makeSession('resident');
  const path='payment_receipts/community-1/bill-1/resident-1/proof-1.jpg';
  const payment={communityId:'community-1',billId:'bill-1',residentId:'resident-1',receiptGeneration:'123'};
  await expect(receiptBlob(session,path.replace('proof-1','other'),'proof-1',payment)).rejects.toThrow('does not match');
  expect(getBlob).not.toHaveBeenCalled();
  vi.mocked(getMetadata).mockResolvedValue({fullPath:path,generation:'123',size:10,contentType:'image/jpeg',
    customMetadata:{paymentId:'other',communityId:'community-1',billId:'bill-1',residentUid:'resident-1'}} as never);
  await expect(receiptBlob(session,path,'proof-1',payment)).rejects.toThrow('provenance');
  expect(getBlob).not.toHaveBeenCalled();
  vi.mocked(getMetadata).mockResolvedValue({fullPath:path,generation:'123',size:10,contentType:'image/jpeg',
    customMetadata:{paymentId:'proof-1',communityId:'community-1',billId:'bill-1',residentUid:'resident-1'}} as never);
  await receiptBlob(session,path,'proof-1',payment);
  expect(getBlob).toHaveBeenCalledWith(path,10*1024*1024);
});
