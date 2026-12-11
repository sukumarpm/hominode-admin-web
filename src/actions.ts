import { refundActivity } from './facilityFinance';
import { scheduleInstant, localSchedule, communityZone } from './visitorPolicy';
import {
  addDoc,
  collection,
  doc,
  getDocFromServer,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { deleteObject, getBlob, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { call, firebase } from './firebase';
import {
  type CommunityPaymentConfig,
  type CommunityPaymentConfigInput,
  type CreateFacilityInput,
  type Data,
  type FacilityImage,
  type FacilityPricingMode,
  first,
  type Session,
  str,
  type UpdateFacilityInput,
} from './models';
import {
  clearOfflinePaymentAttemptV2,
  type OfflinePaymentAttemptV2,
  type OfflinePaymentResultV2,
  parseOfflinePaymentAttemptV2,
  parseOfflinePaymentResultV2,
  requireSavedOfflinePaymentAttemptV2,
} from './offlinePaymentV2';
import { assertResident, assertScope, parseCommunity, parseProfile } from './policy';

export async function createEvent(
  session: Session,
  values: {
    title: string;
    category?: string;
    description?: string;
    eventDate: string;
    time?: string;
    location?: string;
    totalCapacity?: number;
  },
) {
  const s = await currentAuthority(session);

  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }

  const title = required(values.title, 'Event title');
  const rawDate = required(values.eventDate, 'Event date');

  const combined = values.time?.trim() ? `${rawDate}T${values.time.trim()}` : `${rawDate}T00:00`;

  const parsedDate = new Date(combined);

  if (Number.isNaN(parsedDate.getTime())) {
    throw Error('Enter a valid event date and time.');
  }

  return addDoc(collection(firebase().db, 'events_announcements'), {
    type: 'event',
    title,
    category: values.category?.trim() || 'General',
    description: values.description?.trim() || '',
    eventDate: Timestamp.fromDate(parsedDate),
    date: Timestamp.fromDate(parsedDate),
    time: values.time?.trim() || '',
    location: values.location?.trim() || '',
    ...(typeof values.totalCapacity === 'number' &&
      Number.isFinite(values.totalCapacity) &&
      values.totalCapacity > 0
      ? { totalCapacity: values.totalCapacity }
      : {}),
    status: 'upcoming',
    communityId: s.community.id,
    adminId: s.uid,
    authorId: s.uid,
    authorName: s.profile.name,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}


export async function uploadEventImages(
  session: Session,
  eventId: string,
  files: File[],
  onStage?: (stage: 'preparing' | 'uploading' | 'finalizing' | 'completed') => void,
) {
  const setStage = (stage: 'preparing' | 'uploading' | 'finalizing' | 'completed') => {
    try { onStage?.(stage); } catch { /* UI callbacks cannot change upload semantics. */ }
  };
  setStage('preparing');
  const s = await currentAuthority(session);

  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }

  if (!eventId.trim()) throw Error('Event ID is required.');
  if (!files.length) return [];

  const allowed: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  };

  const eventRef = doc(firebase().db, 'events_announcements', eventId);
  const eventSnapshot = await getDocFromServer(eventRef);

  if (!eventSnapshot.exists()) throw Error('Event not found.');

  const eventData = eventSnapshot.data();

  if (eventData.communityId !== s.community.id) {
    throw Error('Event is outside this community.');
  }

  const existingImages: Array<{
    url: string;
    storagePath: string;
    name: string;
  }> = Array.isArray(eventData.images)
      ? eventData.images
        .filter(
          (image: unknown): image is {
            url: string;
            storagePath: string;
            name: string;
          } =>
            !!image &&
            typeof image === 'object' &&
            !Array.isArray(image) &&
            typeof (image as Record<string, unknown>).url === 'string' &&
            typeof (image as Record<string, unknown>).storagePath === 'string',
        )
        .map((image) => ({
          url: image.url,
          storagePath: image.storagePath,
          name: typeof image.name === 'string' ? image.name : '',
        }))
      : [];

  if (existingImages.length + files.length > 6) {
    throw Error(
      `An event can have at most 6 images. This event already has ${existingImages.length}.`,
    );
  }

  const prepared = files.map((file) => {
    const ext = allowed[file.type];
    if (!ext || file.size <= 0 || file.size > 5 * 1024 * 1024) {
      throw Error('Choose JPG, PNG or WebP images no larger than 5 MB each.');
    }
    return {
      file,
      storagePath: `event_images/${s.community.id}/${eventId}/${randomImageId()}.${ext}`,
    };
  });
  const uploaded: Array<{
    url: string;
    storagePath: string;
    name: string;
  }> = [];

  try {
    setStage('uploading');
    const results: PromiseSettledResult<{ url: string; storagePath: string; name: string }>[] = [];
    let next = 0;
    const worker = async () => {
      while (true) {
        const index = next++;
        if (index >= prepared.length) return;
        const { file, storagePath } = prepared[index];
        try {
          const object = ref(firebase().storage, storagePath);
          await uploadBytes(object, file, { contentType: file.type });
          const url = await getDownloadURL(object);
          results[index] = { status: 'fulfilled', value: { url, storagePath, name: file.name } };
        } catch (reason) {
          results[index] = { status: 'rejected', reason };
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, prepared.length) }, worker));
    for (const result of results) if (result.status === 'fulfilled') uploaded.push(result.value);
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;

    setStage('finalizing');
    const allImages = [...existingImages, ...uploaded];
    const imageUrls = allImages.map((image) => image.url);

    await updateDoc(eventRef, {
      images: allImages,
      imageUrls,
      imageUrl: imageUrls[0] || '',
      updatedAt: serverTimestamp(),
    });

    setStage('completed');
    return uploaded;
  } catch (error) {
    await Promise.allSettled(
      prepared.map(({ storagePath }) =>
        deleteObject(ref(firebase().storage, storagePath)),
      ),
    );

    throw error;
  }
}


export async function removeEventImage(
  session: Session,
  eventId: string,
  storagePath: string,
) {
  const s = await currentAuthority(session);

  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }

  if (!eventId.trim()) throw Error('Event ID is required.');

  const eventRef = doc(firebase().db, 'events_announcements', eventId);
  const snapshot = await getDocFromServer(eventRef);

  if (!snapshot.exists()) throw Error('Event not found.');

  const data = snapshot.data();

  if (
    data.communityId !== s.community.id ||
    data.type !== 'event'
  ) {
    throw Error('Event is outside this community.');
  }

  const prefix = `event_images/${s.community.id}/${eventId}/`;

  if (!storagePath.startsWith(prefix)) {
    throw Error('Event image is outside this event.');
  }

  const images = Array.isArray(data.images)
    ? data.images.filter(
      (image: unknown) =>
        !!image &&
        typeof image === 'object' &&
        !Array.isArray(image),
    )
    : [];

  const remaining = images.filter(
    (image: unknown) =>
      (image as Record<string, unknown>).storagePath !== storagePath,
  );

  await deleteObject(ref(firebase().storage, storagePath));

  const imageUrls = remaining
    .map((image: unknown) =>
      (image as Record<string, unknown>).url,
    )
    .filter((url: unknown): url is string => typeof url === 'string');

  await updateDoc(eventRef, {
    images: remaining,
    imageUrls,
    imageUrl: imageUrls[0] || '',
    updatedAt: serverTimestamp(),
  });
}

export async function currentAuthority(s: Session) {
  const f = firebase();
  const user = f.auth.currentUser;
  if (!user || user.uid !== s.uid) throw Error('Sign in again to continue.');
  const token = await user.getIdTokenResult();
  if (token.signInProvider !== 'phone') throw Error('Phone verification is required.');
  const id = assertScope(s);
  // Profile and community are independent server reads. Keep both on the
  // server so revocation and tenant changes are still observed per action.
  const [profileDoc, c] = await Promise.all([
    getDocFromServer(doc(f.db, s.role === 'resident' ? 'users' : 'admins', s.uid)),
    getDocFromServer(doc(f.db, 'communities', id)),
  ]);
  if (f.auth.currentUser !== user || f.auth.currentUser?.uid !== s.uid) {
    throw Error('Sign in again to continue.');
  }
  if (!s.community || s.community.id !== id) throw Error('Your community changed. Sign in again.');
  assertScope(s);
  const profile = parseProfile(
    s.uid,
    profileDoc.data() || {},
    s.role === 'resident' ? 'resident' : 'admin',
    user.phoneNumber || '',
  );
  const community = parseCommunity(id, c.data() || {});
  if (s.role === 'resident') {
    assertResident(profile, community);
    if (profile.flatId !== s.profile.flatId)
      throw Error('Your unit assignment changed. Sign in again.');
  }
  if (s.role === 'admin' && !profile.authorizedCommunityIds.includes(id))
    throw Error('Community access revoked.');
  return { ...s, profile, community };
}

function requirePaymentAdmin(s: Session) {
  if (s.role !== 'admin' || s.profile.role !== 'admin')
    throw Error('An administrator is required.');
  if (!s.community) throw Error('Select an authorized community.');
  return s;
}

function paymentConfigDate(value: unknown): Date | null {
  let date: Date | null = null;
  if (value instanceof Date) date = value;
  else if (value && typeof value === 'object' && 'toDate' in value) {
    const toDate = (value as { toDate?: unknown }).toDate;
    if (typeof toDate === 'function') {
      try {
        const result: unknown = toDate.call(value);
        if (result instanceof Date) date = result;
      } catch {
        date = null;
      }
    }
  }
  return date && Number.isFinite(date.getTime()) ? date : null;
}

/** Parse one stored payment config without ever exposing stale disabled destinations. */
export function parseCommunityPaymentConfig(
  communityId: string,
  data: Data,
): CommunityPaymentConfig {
  if (
    !communityId ||
    data.communityId !== communityId ||
    data.version !== 1 ||
    !data.directUpi ||
    typeof data.directUpi !== 'object' ||
    Array.isArray(data.directUpi)
  )
    throw Error('Payment configuration is invalid.');

  const directUpi = data.directUpi as Data;
  if (typeof directUpi.enabled !== 'boolean') throw Error('Payment configuration is invalid.');

  const updatedBy = typeof data.updatedBy === 'string' ? data.updatedBy.trim() : '';
  const updatedAt = paymentConfigDate(data.updatedAt);
  if (!updatedBy || !updatedAt) throw Error('Payment configuration is invalid.');

  if (!directUpi.enabled) {
    return {
      communityId,
      version: 1,
      directUpi: { enabled: false },
      updatedBy,
      updatedAt,
      configured: true,
    };
  }

  const vpa = typeof directUpi.vpa === 'string' ? directUpi.vpa.trim() : '';
  const payeeName = typeof directUpi.payeeName === 'string' ? directUpi.payeeName.trim() : '';
  const parts = vpa.split('@');
  if (!vpa || /\s/.test(vpa) || parts.length !== 2 || !parts[0] || !parts[1] || !payeeName)
    throw Error('Payment configuration is invalid.');

  return {
    communityId,
    version: 1,
    directUpi: { enabled: true, vpa, payeeName },
    updatedBy,
    updatedAt,
    configured: true,
  };
}

export function communityPaymentConfigPayload(input: CommunityPaymentConfigInput) {
  if (!input || typeof input.enabled !== 'boolean')
    throw Error('A valid Direct UPI configuration is required.');
  if (!input.enabled) return { directUpi: { enabled: false as const } };

  const vpa = typeof input.vpa === 'string' ? input.vpa.trim() : '';
  const payeeName = typeof input.payeeName === 'string' ? input.payeeName.trim() : '';
  if (!vpa || !payeeName)
    throw Error('A VPA and payee name are required when Direct UPI is enabled.');
  return { directUpi: { enabled: true as const, vpa, payeeName } };
}

async function readCommunityPaymentConfig(s: Session): Promise<CommunityPaymentConfig> {
  const communityId = s.community!.id;
  try {
    const snapshot = await getDocFromServer(
      doc(firebase().db, 'communityPaymentConfigs', communityId),
    );
    if (!snapshot.exists()) {
      return {
        communityId,
        version: 1,
        directUpi: { enabled: false },
        updatedAt: null,
        configured: false,
      };
    }
    return parseCommunityPaymentConfig(communityId, snapshot.data() as Data);
  } catch (error) {
    if (error instanceof Error && error.message === 'Payment configuration is invalid.')
      throw error;
    throw Error('Payment settings could not be loaded.');
  }
}

export async function getCommunityPaymentConfig(session: Session): Promise<CommunityPaymentConfig> {
  const s = requirePaymentAdmin(await currentAuthority(session));
  return readCommunityPaymentConfig(s);
}

export async function updateCommunityPaymentConfig(
  session: Session,
  input: CommunityPaymentConfigInput,
): Promise<CommunityPaymentConfig> {
  const s = requirePaymentAdmin(await currentAuthority(session));
  const payload = communityPaymentConfigPayload(input);
  try {
    await call('updateCommunityPaymentConfig', {
      communityId: s.community!.id,
      ...payload,
    });
  } catch {
    throw Error('Community payment settings could not be updated.');
  }
  return readCommunityPaymentConfig(s);
}

export type OfflinePaymentMethod = 'cash' | 'bank_transfer' | 'cheque';

/** Record an Admin-attested offline payment through the trusted settlement callable. */
export async function recordOfflinePayment(
  session: Session,
  input: {
    billId: string;
    paymentMethod: OfflinePaymentMethod;
    paymentReference: string;
  },
) {
  const s = requirePaymentAdmin(await currentAuthority(session));
  const billId = input.billId.trim();
  const paymentReference = input.paymentReference.trim();

  if (!billId || billId.includes('/')) throw Error('A valid bill is required.');
  if (!['cash', 'bank_transfer', 'cheque'].includes(input.paymentMethod))
    throw Error('Choose Cash, Bank Transfer, or Cheque.');
  if (paymentReference.length > 200)
    throw Error('The reference must be 200 characters or fewer.');

  const billSnapshot = await getDocFromServer(doc(firebase().db, 'bills', billId));
  const bill = billSnapshot.data();
  const billStatus = str(bill?.status).toLowerCase();
  if (
    !billSnapshot.exists() ||
    !bill ||
    bill.communityId !== s.community!.id ||
    !['pending', 'overdue'].includes(billStatus) ||
    bill.paymentId != null ||
    bill.paidAt != null ||
    (typeof bill.paidAmount === 'number' && bill.paidAmount !== 0)
  ) {
    throw Error(
      'This bill is already settled or is not available for payment. Refresh and try again.',
    );
  }

  try {
    return await call('recordManualPayment', {
      billId,
      paymentMethod: input.paymentMethod,
      paymentReference,
    });
  } catch {
    throw Error('Payment could not be recorded. Refresh the bill and try again.');
  }
}

/** Record one Billing V2 offline payment through the idempotent trusted callable. */
export async function recordOfflinePaymentV2(
  session: Session,
  input: OfflinePaymentAttemptV2,
): Promise<OfflinePaymentResultV2> {
  const s = requirePaymentAdmin(await currentAuthority(session));
  const attempt = parseOfflinePaymentAttemptV2(input);
  if (!attempt) throw Error('Offline payment details are invalid.');
  if (
    attempt.communityId !== s.community!.id ||
    !s.profile.authorizedCommunityIds.includes(attempt.communityId)
  )
    throw Error('Select an authorized community for this payment.');

  const savedAttempt = requireSavedOfflinePaymentAttemptV2(attempt);

  const response: unknown = await call('recordOfflinePaymentV2', {
    communityId: savedAttempt.communityId,
    residentId: savedAttempt.residentId,
    amountMinor: savedAttempt.amountMinor,
    paymentMethod: savedAttempt.paymentMethod,
    paymentReference: savedAttempt.paymentReference,
    idempotencyKey: savedAttempt.idempotencyKey,
  });
  const result = parseOfflinePaymentResultV2(response);
  if (!result) throw Error('The payment response could not be validated. Refresh and reconcile before retrying.');
  const accountedMinor = result.allocations.reduce(
    (total, allocation) => total + BigInt(allocation.amountMinor),
    BigInt(result.excessCreditMinor),
  );
  if (accountedMinor !== BigInt(savedAttempt.amountMinor))
    throw Error('The payment response could not be validated. Refresh and reconcile before retrying.');
  clearOfflinePaymentAttemptV2(savedAttempt.communityId, savedAttempt.residentId, result);
  return result;
}

export type RecurringScheduleScopeV2 = 'community' | 'building' | 'unit' | 'units';
export type RecurringChargeCodeV2 =
  | 'maintenance'
  | 'water'
  | 'parking'
  | 'service'
  | 'electricity'
  | 'security'
  | 'other'
  | 'custom';

export interface RecurringScheduleChargeLineV2 {
  lineId: string;
  code: RecurringChargeCodeV2;
  label: string;
  amountMinor: number;
}

interface CreateRecurringBillingScheduleV2RequestBase {
  schemaVersion: 2;
  communityId: string;
  currency: 'INR';
  frequency: 'monthly';
  idempotencyKey: string;
  generationDay: number;
  dueDay: number;
  startBillingPeriod: string;
  endBillingPeriod: string | null;
  chargeLines: RecurringScheduleChargeLineV2[];
}

export type CreateRecurringBillingScheduleV2Request =
  | (CreateRecurringBillingScheduleV2RequestBase & { scope: 'community' })
  | (CreateRecurringBillingScheduleV2RequestBase & {
    scope: 'building';
    buildingId: string;
  })
  | (CreateRecurringBillingScheduleV2RequestBase & {
    scope: 'unit';
    buildingId: string;
    flatId: string;
  })
  | (CreateRecurringBillingScheduleV2RequestBase & {
    scope: 'units';
    flatIds: string[];
  });

export interface CreateRecurringBillingScheduleV2Result {
  success: true;
  scheduleId: string;
  revisionId: string;
  revisionNo: 1;
  alreadyCompleted: boolean;
}

interface RecurringScopedIdentifiers {
  buildingId?: string;
  flatId?: string;
  flatIds?: string[];
}

interface RecurringScheduleRequestBaseV2 {
  scope: RecurringScheduleScopeV2;
  generationDay: number;
  dueDay: number;
  startBillingPeriod: string;
  endBillingPeriod: string | null;
  chargeLines: RecurringScheduleChargeLineV2[];
}

export interface ReviseRecurringBillingScheduleV2RequestBase extends RecurringScheduleRequestBaseV2 {
  communityId: string;
  scheduleId: string;
  expectedRevisionId: string;
  idempotencyKey: string;
  reason?: string;
}

export type ReviseRecurringBillingScheduleV2Request =
  | (ReviseRecurringBillingScheduleV2RequestBase & { scope: 'community' })
  | (ReviseRecurringBillingScheduleV2RequestBase & {
    scope: 'building';
    buildingId: string;
  })
  | (ReviseRecurringBillingScheduleV2RequestBase & {
    scope: 'unit';
    buildingId: string;
    flatId: string;
  })
  | (ReviseRecurringBillingScheduleV2RequestBase & {
    scope: 'units';
    flatIds: string[];
  });

export interface ReviseRecurringBillingScheduleV2Result {
  success: true;
  scheduleId: string;
  revisionId: string;
  revisionNo: number;
  alreadyCompleted: boolean;
}

export type RecurringLifecycleStatusV2 = 'active' | 'paused' | 'stopped';

export interface RecurringLifecycleMutationRequestV2 {
  communityId: string;
  scheduleId: string;
  reason?: string;
}

export interface RecurringLifecycleMutationResultV2 {
  success: true;
  scheduleId: string;
  status: RecurringLifecycleStatusV2;
  lifecycleRevision: number;
}

const recurringBillingPeriodPattern = /^(\d{4})-(0[1-9]|1[0-2])$/;
const recurringIdempotencyKeyPattern = /^[A-Za-z0-9_-]{1,128}$/;
function hasRecurringControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
const recurringChargeCodeToLabel: Record<Exclude<RecurringChargeCodeV2, 'custom'>, string> = {
  maintenance: 'Maintenance',
  water: 'Water',
  parking: 'Parking',
  service: 'Service',
  electricity: 'Electricity',
  security: 'Security',
  other: 'Other',
};
const recurringReservedLabels = new Set(
  Object.values(recurringChargeCodeToLabel).map((value) => value.toLowerCase()),
);

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function recurringDocId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value !== value.trim()) {
    throw Error(`${label} must be a valid document ID.`);
  }
  const id = str(value);
  if (
    !id ||
    utf8ByteLength(id) > 128 ||
    id.includes('/') ||
    hasRecurringControlCharacter(id) ||
    /^\.{1,2}$/.test(id) ||
    /^__.*__$/.test(id)
  ) {
    throw Error(`${label} must be a valid document ID.`);
  }
  return id;
}

function recurringBillingPeriod(value: unknown, label: string): string {
  const period = str(value);
  if (!recurringBillingPeriodPattern.test(period)) throw Error(`${label} must be in YYYY-MM format.`);
  const year = Number(period.slice(0, 4));
  if (year < 2000 || year > 2100) {
    throw Error(`${label} year must be between 2000 and 2100.`);
  }
  return period;
}

function normalizeCustomChargeLabel(value: unknown): string {
  if (typeof value !== 'string') throw Error('Custom charge label is required.');
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized || normalized.length > 80) {
    throw Error('Custom charge label must be 1 to 80 characters.');
  }
  if (recurringReservedLabels.has(normalized.toLowerCase())) {
    throw Error('Custom charge label cannot reuse a standard charge label.');
  }
  return normalized;
}

function normalizeRecurringChargeLines(value: unknown): RecurringScheduleChargeLineV2[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw Error('At least one recurring charge line is required.');
  }
  if (value.length > 20) {
    throw Error('Recurring schedules can include at most 20 charge lines.');
  }
  let totalMinor = 0n;
  const seenLineIds = new Set<string>();
  const seenEffectiveLabels = new Set<string>();
  const chargeLines: RecurringScheduleChargeLineV2[] = value.map((line, index) => {
    if (!line || typeof line !== 'object' || Array.isArray(line)) {
      throw Error(`Charge line ${index + 1} is invalid.`);
    }
    const item = line as Record<string, unknown>;
    const lineId = recurringDocId(item.lineId, `Charge line ${index + 1} ID`);
    if (seenLineIds.has(lineId)) throw Error('Recurring charge lines must use unique line IDs.');
    seenLineIds.add(lineId);

    const code = item.code;
    if (
      code !== 'maintenance' &&
      code !== 'water' &&
      code !== 'parking' &&
      code !== 'service' &&
      code !== 'electricity' &&
      code !== 'security' &&
      code !== 'other' &&
      code !== 'custom'
    ) {
      throw Error(`Charge line ${index + 1} code is invalid.`);
    }

    const label =
      code === 'custom'
        ? normalizeCustomChargeLabel(item.label)
        : recurringChargeCodeToLabel[code as Exclude<RecurringChargeCodeV2, 'custom'>];
    if (code !== 'custom' && str(item.label) && str(item.label) !== label) {
      throw Error(`Charge line ${index + 1} label must match the standard label for ${code}.`);
    }

    const labelKey = label.toLowerCase();
    if (seenEffectiveLabels.has(labelKey)) {
      throw Error('Recurring charge lines must use unique labels.');
    }
    seenEffectiveLabels.add(labelKey);

    const amountMinor = item.amountMinor;
    if (typeof amountMinor !== 'number' || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw Error(`Charge line ${index + 1} amount is invalid.`);
    }
    totalMinor += BigInt(amountMinor);
    if (totalMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw Error('Recurring charge total exceeds the safe integer limit.');
    }
    return { lineId, code, label, amountMinor };
  });
  return [...chargeLines].sort((a, b) => a.lineId.localeCompare(b.lineId));
}

function normalizeRecurringScopedIdentifiers(
  scope: RecurringScheduleScopeV2,
  value: Record<string, unknown>,
): RecurringScopedIdentifiers {
  const rawBuildingId = value.buildingId;
  const rawFlatId = value.flatId;
  const rawFlatIds = value.flatIds;

  const hasBuildingId = Object.hasOwn(value, 'buildingId');
  const hasFlatId = Object.hasOwn(value, 'flatId');
  const hasFlatIds = Object.hasOwn(value, 'flatIds');

  if (scope === 'community') {
    if (hasBuildingId || hasFlatId || hasFlatIds) {
      throw Error('Community scope must omit buildingId, flatId, and flatIds.');
    }
    return {};
  }
  if (scope === 'building') {
    if (!hasBuildingId) throw Error('Building scope must include buildingId.');
    if (hasFlatId || hasFlatIds) throw Error('Building scope must omit flatId and flatIds.');
    return { buildingId: recurringDocId(rawBuildingId, 'Building') };
  }
  if (scope === 'unit') {
    if (!hasBuildingId || !hasFlatId) {
      throw Error('Unit scope must include both buildingId and flatId.');
    }
    if (hasFlatIds) throw Error('Unit scope must omit flatIds.');
    return {
      buildingId: recurringDocId(rawBuildingId, 'Building'),
      flatId: recurringDocId(rawFlatId, 'Unit'),
    };
  }
  if (hasBuildingId || hasFlatId) {
    throw Error('Selected units scope must omit buildingId and flatId.');
  }
  if (!hasFlatIds || !Array.isArray(rawFlatIds) || rawFlatIds.length === 0) {
    throw Error('Selected units scope must include non-empty flatIds.');
  }
  if (rawFlatIds.length > 5000) throw Error('Selected units cannot exceed 5000.');
  const deduped = [...new Set(rawFlatIds.map((id) => recurringDocId(id, 'Selected unit')))].sort((a, b) =>
    a.localeCompare(b),
  );
  if (deduped.length > 5000) throw Error('Selected units cannot exceed 5000.');
  return { flatIds: deduped };
}

function recurringDay(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 28) {
    throw Error(`${label} must be an integer from 1 to 28.`);
  }
  return value;
}

export function isRecurringScheduleIdempotencyKeyV2(value: unknown): value is string {
  return typeof value === 'string' && recurringIdempotencyKeyPattern.test(value);
}

export function createRecurringScheduleIdempotencyKeyV2(): string {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw Error('Secure schedule attempt identifiers are unavailable.');
  }
  const bytes = new Uint8Array(24);
  cryptoApi.getRandomValues(bytes);
  return `schedule_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function parseRecurringAmountInrToMinorUnits(value: string): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  try {
    const rupees = BigInt(match[1]);
    const paise = BigInt((match[2] || '').padEnd(2, '0') || '0');
    const minor = rupees * 100n + paise;
    return minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
  } catch {
    return null;
  }
}

export function normalizeRecurringBillingScheduleRequest(
  input: unknown,
): CreateRecurringBillingScheduleV2Request {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Error('Recurring schedule request is invalid.');
  }

  const value = input as Record<string, unknown>;
  if (value.schemaVersion !== 2) throw Error('This recurring schedule format is not supported.');
  if (value.currency !== 'INR') throw Error('Recurring schedule currency must be INR.');
  if (value.frequency !== 'monthly') throw Error('Recurring schedule frequency must be monthly.');

  const communityId = recurringDocId(value.communityId, 'Community');
  if (!isRecurringScheduleIdempotencyKeyV2(value.idempotencyKey)) {
    throw Error('Recurring schedule request could not be identified. Please try again.');
  }
  const idempotencyKey = value.idempotencyKey;

  const scope = value.scope;
  if (scope !== 'community' && scope !== 'building' && scope !== 'unit' && scope !== 'units') {
    throw Error('Recurring schedule scope is invalid.');
  }

  const generationDay = recurringDay(value.generationDay, 'Generation day');
  const dueDay = recurringDay(value.dueDay, 'Due day');
  if (dueDay < generationDay) throw Error('Due day must be the same as or after generation day.');

  const startBillingPeriod = recurringBillingPeriod(value.startBillingPeriod, 'Start billing period');
  const rawEnd = value.endBillingPeriod;
  const endBillingPeriod =
    rawEnd == null || rawEnd === ''
      ? null
      : recurringBillingPeriod(rawEnd, 'End billing period');
  if (endBillingPeriod && endBillingPeriod < startBillingPeriod) {
    throw Error('End billing period must be the same as or after start billing period.');
  }

  const sortedChargeLines = normalizeRecurringChargeLines(value.chargeLines);
  const scoped = normalizeRecurringScopedIdentifiers(scope, value);

  const base: CreateRecurringBillingScheduleV2RequestBase = {
    schemaVersion: 2,
    communityId,
    currency: 'INR',
    frequency: 'monthly',
    idempotencyKey,
    generationDay,
    dueDay,
    startBillingPeriod,
    endBillingPeriod,
    chargeLines: sortedChargeLines,
  };

  if (scope === 'community') {
    return { ...base, scope: 'community' };
  } else if (scope === 'building') {
    return { ...base, scope: 'building', buildingId: scoped.buildingId! };
  } else if (scope === 'unit') {
    return {
      ...base,
      scope: 'unit',
      buildingId: scoped.buildingId!,
      flatId: scoped.flatId!,
    };
  } else {
    return { ...base, scope: 'units', flatIds: scoped.flatIds! };
  }
}

function normalizeRecurringRevisionReason(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') throw Error('Revision reason must be a string.');
  const reason = value.trim();
  if (!reason) return undefined;
  if (reason.length > 300) throw Error('Revision reason must be 300 characters or fewer.');
  return reason;
}

export function normalizeReviseRecurringBillingScheduleV2Request(
  input: unknown,
): ReviseRecurringBillingScheduleV2Request {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Error('Recurring schedule revision request is invalid.');
  }
  const value = input as Record<string, unknown>;

  for (const key of [
    'schemaVersion',
    'currency',
    'frequency',
    'status',
    'revisionNo',
    'generatedThroughBillingPeriod',
    'generationInProgressBillingPeriod',
  ]) {
    if (Object.hasOwn(value, key)) {
      throw Error(`Recurring schedule revision request contains unsupported information.`);
    }
  }

  const communityId = recurringDocId(value.communityId, 'Community');
  const scheduleId = recurringDocId(value.scheduleId, 'Schedule');
  const expectedRevisionId = recurringDocId(value.expectedRevisionId, 'Expected revision ID');
  if (!isRecurringScheduleIdempotencyKeyV2(value.idempotencyKey)) {
    throw Error('Recurring schedule revision request could not be identified. Please try again.');
  }
  const idempotencyKey = value.idempotencyKey;

  const scope = value.scope;
  if (scope !== 'community' && scope !== 'building' && scope !== 'unit' && scope !== 'units') {
    throw Error('Recurring schedule scope is invalid.');
  }

  const generationDay = recurringDay(value.generationDay, 'Generation day');
  const dueDay = recurringDay(value.dueDay, 'Due day');
  if (dueDay < generationDay) throw Error('Due day must be the same as or after generation day.');

  const startBillingPeriod = recurringBillingPeriod(value.startBillingPeriod, 'Start billing period');
  if (!Object.hasOwn(value, 'endBillingPeriod')) {
    throw Error('End billing period is required for recurring revision.');
  }
  const rawEnd = value.endBillingPeriod;
  const endBillingPeriod =
    rawEnd === null ? null : recurringBillingPeriod(rawEnd, 'End billing period');
  if (endBillingPeriod && endBillingPeriod < startBillingPeriod) {
    throw Error('End billing period must be the same as or after start billing period.');
  }

  const chargeLines = normalizeRecurringChargeLines(value.chargeLines);
  const scoped = normalizeRecurringScopedIdentifiers(scope, value);
  const reason = normalizeRecurringRevisionReason(value.reason);

  const base: ReviseRecurringBillingScheduleV2RequestBase = {
    communityId,
    scheduleId,
    expectedRevisionId,
    idempotencyKey,
    scope,
    generationDay,
    dueDay,
    startBillingPeriod,
    endBillingPeriod,
    chargeLines,
    ...(reason ? { reason } : {}),
  };

  if (scope === 'community') return { ...base, scope: 'community' };
  if (scope === 'building') return { ...base, scope: 'building', buildingId: scoped.buildingId! };
  if (scope === 'unit') {
    return { ...base, scope: 'unit', buildingId: scoped.buildingId!, flatId: scoped.flatId! };
  }
  return { ...base, scope: 'units', flatIds: scoped.flatIds! };
}

function parseReviseRecurringBillingScheduleV2Result(
  value: unknown,
): ReviseRecurringBillingScheduleV2Result | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record.success !== true ||
    !str(record.scheduleId) ||
    !str(record.revisionId) ||
    typeof record.revisionNo !== 'number' ||
    !Number.isSafeInteger(record.revisionNo) ||
    record.revisionNo < 2 ||
    typeof record.alreadyCompleted !== 'boolean'
  ) {
    return null;
  }
  try {
    recurringDocId(record.revisionId, 'Revision ID');
  } catch {
    return null;
  }
  return {
    success: true,
    scheduleId: str(record.scheduleId),
    revisionId: str(record.revisionId),
    revisionNo: record.revisionNo,
    alreadyCompleted: record.alreadyCompleted,
  };
}

export async function reviseRecurringBillingScheduleV2(
  session: Session,
  input: unknown,
  dependencies: {
    resolveAuthority?: typeof currentAuthority;
    invokeCall?: (
      name: string,
      payload: ReviseRecurringBillingScheduleV2Request,
    ) => Promise<unknown>;
  } = {},
): Promise<ReviseRecurringBillingScheduleV2Result> {
  const resolveAuthority = dependencies.resolveAuthority || currentAuthority;
  const invokeCall =
    dependencies.invokeCall ??
    ((name: string, payload: ReviseRecurringBillingScheduleV2Request) => call(name, { ...payload }));

  const s = await resolveAuthority(session);
  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }
  if (!s.community) throw Error('Select an authorized community.');

  const payload = normalizeReviseRecurringBillingScheduleV2Request(input);
  if (!s.profile.authorizedCommunityIds.includes(payload.communityId)) {
    throw Error('Select an authorized community for recurring billing.');
  }
  if (payload.communityId !== s.community.id) {
    throw Error('Recurring schedule community does not match your selected community.');
  }

  const response = await invokeCall('reviseBillingScheduleV2', payload);
  const result = parseReviseRecurringBillingScheduleV2Result(response);
  if (!result) throw Error('The recurring revision response could not be validated.');
  if (result.scheduleId !== payload.scheduleId) {
    throw Error('Recurring revision response schedule ID did not match the request.');
  }
  return result;
}

function parseCreateRecurringBillingScheduleV2Result(
  value: unknown,
): CreateRecurringBillingScheduleV2Result | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record.success !== true ||
    !str(record.scheduleId) ||
    !str(record.revisionId) ||
    record.revisionNo !== 1 ||
    typeof record.alreadyCompleted !== 'boolean'
  ) {
    return null;
  }
  return {
    success: true,
    scheduleId: str(record.scheduleId),
    revisionId: str(record.revisionId),
    revisionNo: 1,
    alreadyCompleted: record.alreadyCompleted,
  };
}

export async function createRecurringBillingScheduleV2(
  session: Session,
  input: unknown,
  dependencies: {
    resolveAuthority?: typeof currentAuthority;
    invokeCall?: (
      name: string,
      payload: CreateRecurringBillingScheduleV2Request,
    ) => Promise<unknown>;
  } = {},
): Promise<CreateRecurringBillingScheduleV2Result> {
  const resolveAuthority = dependencies.resolveAuthority || currentAuthority;
  const invokeCall =
    dependencies.invokeCall ??
    ((name: string, payload: CreateRecurringBillingScheduleV2Request) =>
      call(name, { ...payload }));

  const s = await resolveAuthority(session);
  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }
  if (!s.community) throw Error('Select an authorized community.');

  const payload = normalizeRecurringBillingScheduleRequest(input);
  if (!s.profile.authorizedCommunityIds.includes(payload.communityId)) {
    throw Error('Select an authorized community for recurring billing.');
  }
  if (payload.communityId !== s.community.id) {
    throw Error('Recurring schedule community does not match your selected community.');
  }

  const response = await invokeCall('createBillingScheduleV2', payload);
  const result = parseCreateRecurringBillingScheduleV2Result(response);
  if (!result) {
    throw Error('The recurring schedule response could not be validated.');
  }
  return result;
}

function normalizeRecurringLifecycleReason(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') throw Error('Lifecycle reason must be a string.');
  const reason = value.trim();
  if (!reason) return undefined;
  if (reason.length > 300) throw Error('Lifecycle reason must be 300 characters or fewer.');
  return reason;
}

function parseRecurringLifecycleMutationResult(
  value: unknown,
): RecurringLifecycleMutationResultV2 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record.success !== true ||
    !str(record.scheduleId) ||
    (record.status !== 'active' && record.status !== 'paused' && record.status !== 'stopped') ||
    typeof record.lifecycleRevision !== 'number' ||
    !Number.isSafeInteger(record.lifecycleRevision) ||
    record.lifecycleRevision < 1
  ) {
    return null;
  }
  return {
    success: true,
    scheduleId: str(record.scheduleId),
    status: record.status,
    lifecycleRevision: record.lifecycleRevision,
  };
}

async function mutateRecurringLifecycleV2(
  session: Session,
  input: RecurringLifecycleMutationRequestV2,
  options: {
    callableName: 'pauseBillingScheduleV2' | 'resumeBillingScheduleV2' | 'stopBillingScheduleV2';
    expectedStatus: RecurringLifecycleStatusV2;
    resolveAuthority?: typeof currentAuthority;
    invokeCall?: (
      name: string,
      payload: RecurringLifecycleMutationRequestV2,
    ) => Promise<unknown>;
  },
): Promise<RecurringLifecycleMutationResultV2> {
  const resolveAuthority = options.resolveAuthority || currentAuthority;
  const invokeCall =
    options.invokeCall ??
    ((name: string, payload: RecurringLifecycleMutationRequestV2) => call(name, { ...payload }));

  const s = await resolveAuthority(session);
  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }
  if (!s.community) throw Error('Select an authorized community.');

  const communityId = recurringDocId(input.communityId, 'Community');
  const scheduleId = recurringDocId(input.scheduleId, 'Schedule');
  if (!s.profile.authorizedCommunityIds.includes(communityId)) {
    throw Error('Select an authorized community for recurring billing.');
  }
  if (communityId !== s.community.id) {
    throw Error('Recurring schedule community does not match your selected community.');
  }

  const reason = normalizeRecurringLifecycleReason(input.reason);
  const payload: RecurringLifecycleMutationRequestV2 = reason
    ? { communityId, scheduleId, reason }
    : { communityId, scheduleId };

  const response = await invokeCall(options.callableName, payload);
  const result = parseRecurringLifecycleMutationResult(response);
  if (!result) throw Error('The recurring lifecycle response could not be validated.');
  if (result.scheduleId !== scheduleId) {
    throw Error('Recurring lifecycle response schedule ID did not match the request.');
  }
  if (result.status !== options.expectedStatus) {
    throw Error('Recurring lifecycle response status did not match the requested transition.');
  }
  return result;
}

export async function pauseRecurringBillingScheduleV2(
  session: Session,
  input: RecurringLifecycleMutationRequestV2,
  dependencies: {
    resolveAuthority?: typeof currentAuthority;
    invokeCall?: (
      name: string,
      payload: RecurringLifecycleMutationRequestV2,
    ) => Promise<unknown>;
  } = {},
): Promise<RecurringLifecycleMutationResultV2> {
  return mutateRecurringLifecycleV2(session, input, {
    callableName: 'pauseBillingScheduleV2',
    expectedStatus: 'paused',
    ...dependencies,
  });
}

export async function resumeRecurringBillingScheduleV2(
  session: Session,
  input: RecurringLifecycleMutationRequestV2,
  dependencies: {
    resolveAuthority?: typeof currentAuthority;
    invokeCall?: (
      name: string,
      payload: RecurringLifecycleMutationRequestV2,
    ) => Promise<unknown>;
  } = {},
): Promise<RecurringLifecycleMutationResultV2> {
  return mutateRecurringLifecycleV2(session, input, {
    callableName: 'resumeBillingScheduleV2',
    expectedStatus: 'active',
    ...dependencies,
  });
}

export async function stopRecurringBillingScheduleV2(
  session: Session,
  input: RecurringLifecycleMutationRequestV2,
  dependencies: {
    resolveAuthority?: typeof currentAuthority;
    invokeCall?: (
      name: string,
      payload: RecurringLifecycleMutationRequestV2,
    ) => Promise<unknown>;
  } = {},
): Promise<RecurringLifecycleMutationResultV2> {
  return mutateRecurringLifecycleV2(session, input, {
    callableName: 'stopBillingScheduleV2',
    expectedStatus: 'stopped',
    ...dependencies,
  });
}

export interface BillingV2FinancialStatusCounts {
  pending: number;
  partially_paid: number;
  paid: number;
  overdue: number;
}

export interface BillingV2FinancialMethodSummary {
  count: number;
  totalMinor: number;
}

export interface UnreportedFacilityActivity {
  receivedMinor: number;
  refundedMinor: number;
  netMovementMinor: number;
  outstandingRefundableMinor: number;
  receiptCount: number;
  refundCount: number;
}

export interface BillingV2FinancialReport {
  unreportedFacilityActivity?: UnreportedFacilityActivity;
  facilityRefundActivity?: ReturnType<typeof refundActivity>;
  success: true;
  schemaVersion: 1;
  communityId: string;
  billingPeriod: string;
  generatedAtMs: number;
  liabilitySummary: {
    billsCount: number;
    billedMinor: number;
    paidAllocationMinor: number;
    creditAppliedMinor: number;
    outstandingMinor: number;
    overdueOutstandingMinor: number;
    statusCounts: BillingV2FinancialStatusCounts;
  };
  collectionActivity: {
    transactionCount: number;
    totalReceivedMinor: number;
    methods: {
      upi: BillingV2FinancialMethodSummary;
      cash: BillingV2FinancialMethodSummary;
      bank_transfer: BillingV2FinancialMethodSummary;
      cheque: BillingV2FinancialMethodSummary;
    };
  };
  creditPosition: {
    accountsCount: number;
    residentsWithCreditCount: number;
    totalAvailableCreditMinor: number;
  };
}

interface BillingV2FinancialReportRequest {
  includeFacilityRefunds?: boolean;
  communityId: string;
  billingPeriod: string;
}

function billingV2FinancialReportPeriod(value: unknown): string {
  if (typeof value !== 'string' || value !== value.trim()) {
    throw Error('Billing period must be in YYYY-MM format.');
  }
  if (!recurringBillingPeriodPattern.test(value)) {
    throw Error('Billing period must be in YYYY-MM format.');
  }
  return value;
}

function nonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function reportRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseBillingV2FinancialMethodSummary(
  value: unknown,
): BillingV2FinancialMethodSummary | null {
  const record = reportRecord(value);
  if (!record) return null;
  if (!nonNegativeSafeInteger(record.count)) return null;
  if (!nonNegativeSafeInteger(record.totalMinor)) return null;
  return {
    count: record.count,
    totalMinor: record.totalMinor,
  };
}

function parseBillingV2FinancialStatusCounts(
  value: unknown,
): BillingV2FinancialStatusCounts | null {
  const record = reportRecord(value);
  if (!record) return null;
  if (!nonNegativeSafeInteger(record.pending)) return null;
  if (!nonNegativeSafeInteger(record.partially_paid)) return null;
  if (!nonNegativeSafeInteger(record.paid)) return null;
  if (!nonNegativeSafeInteger(record.overdue)) return null;
  return {
    pending: record.pending,
    partially_paid: record.partially_paid,
    paid: record.paid,
    overdue: record.overdue,
  };
}

function parseUnreportedFacilityActivity(value: unknown): UnreportedFacilityActivity | undefined {
  const r = reportRecord(value);
  if (!r || !nonNegativeSafeInteger(r.receivedMinor) || !nonNegativeSafeInteger(r.refundedMinor) || !nonNegativeSafeInteger(r.outstandingRefundableMinor) || !nonNegativeSafeInteger(r.receiptCount) || !nonNegativeSafeInteger(r.refundCount) || typeof r.netMovementMinor !== 'number' || !Number.isSafeInteger(r.netMovementMinor) || r.netMovementMinor !== r.receivedMinor - r.refundedMinor) return undefined;
  return {receivedMinor:r.receivedMinor,refundedMinor:r.refundedMinor,netMovementMinor:r.netMovementMinor,outstandingRefundableMinor:r.outstandingRefundableMinor,receiptCount:r.receiptCount,refundCount:r.refundCount};
}

function parseBillingV2FinancialReport(
  value: unknown,
  expectedCommunityId: string,
  expectedBillingPeriod: string,
): BillingV2FinancialReport | null {
  const root = reportRecord(value);
  if (!root) return null;
  if (root.success !== true) return null;
  if (root.schemaVersion !== 1) return null;
  if (root.communityId !== expectedCommunityId) return null;
  if (root.billingPeriod !== expectedBillingPeriod) return null;
  if (!nonNegativeSafeInteger(root.generatedAtMs)) return null;

  const liabilitySummaryRecord = reportRecord(root.liabilitySummary);
  const collectionActivityRecord = reportRecord(root.collectionActivity);
  const creditPositionRecord = reportRecord(root.creditPosition);
  if (!liabilitySummaryRecord || !collectionActivityRecord || !creditPositionRecord) {
    return null;
  }

  if (!nonNegativeSafeInteger(liabilitySummaryRecord.billsCount)) return null;
  if (!nonNegativeSafeInteger(liabilitySummaryRecord.billedMinor)) return null;
  if (!nonNegativeSafeInteger(liabilitySummaryRecord.paidAllocationMinor)) return null;
  if (!nonNegativeSafeInteger(liabilitySummaryRecord.creditAppliedMinor)) return null;
  if (!nonNegativeSafeInteger(liabilitySummaryRecord.outstandingMinor)) return null;
  if (!nonNegativeSafeInteger(liabilitySummaryRecord.overdueOutstandingMinor)) return null;
  const statusCounts = parseBillingV2FinancialStatusCounts(
    liabilitySummaryRecord.statusCounts,
  );
  if (!statusCounts) return null;

  if (!nonNegativeSafeInteger(collectionActivityRecord.transactionCount)) return null;
  if (!nonNegativeSafeInteger(collectionActivityRecord.totalReceivedMinor)) return null;
  const methodsRecord = reportRecord(collectionActivityRecord.methods);
  if (!methodsRecord) return null;
  const upi = parseBillingV2FinancialMethodSummary(methodsRecord.upi);
  const cash = parseBillingV2FinancialMethodSummary(methodsRecord.cash);
  const bankTransfer = parseBillingV2FinancialMethodSummary(methodsRecord.bank_transfer);
  const cheque = parseBillingV2FinancialMethodSummary(methodsRecord.cheque);
  if (!upi || !cash || !bankTransfer || !cheque) return null;

  if (!nonNegativeSafeInteger(creditPositionRecord.accountsCount)) return null;
  if (!nonNegativeSafeInteger(creditPositionRecord.residentsWithCreditCount)) return null;
  if (!nonNegativeSafeInteger(creditPositionRecord.totalAvailableCreditMinor)) return null;

  return {
    success: true,
    schemaVersion: 1,
    communityId: expectedCommunityId,
    billingPeriod: expectedBillingPeriod,
    generatedAtMs: root.generatedAtMs,
    facilityRefundActivity: refundActivity(root.facilityRefundActivity),
    unreportedFacilityActivity: parseUnreportedFacilityActivity(root.unreportedFacilityActivity),
    liabilitySummary: {
      billsCount: liabilitySummaryRecord.billsCount,
      billedMinor: liabilitySummaryRecord.billedMinor,
      paidAllocationMinor: liabilitySummaryRecord.paidAllocationMinor,
      creditAppliedMinor: liabilitySummaryRecord.creditAppliedMinor,
      outstandingMinor: liabilitySummaryRecord.outstandingMinor,
      overdueOutstandingMinor: liabilitySummaryRecord.overdueOutstandingMinor,
      statusCounts,
    },
    collectionActivity: {
      transactionCount: collectionActivityRecord.transactionCount,
      totalReceivedMinor: collectionActivityRecord.totalReceivedMinor,
      methods: {
        upi,
        cash,
        bank_transfer: bankTransfer,
        cheque,
      },
    },
    creditPosition: {
      accountsCount: creditPositionRecord.accountsCount,
      residentsWithCreditCount: creditPositionRecord.residentsWithCreditCount,
      totalAvailableCreditMinor: creditPositionRecord.totalAvailableCreditMinor,
    },
  };
}

export async function getBillingV2FinancialReport(
  session: Session,
  billingPeriod: string,
  dependencies: {
    resolveAuthority?: typeof currentAuthority;
    invokeCall?: (
      name: string,
      payload: BillingV2FinancialReportRequest,
    ) => Promise<unknown>;
  } = {},
): Promise<BillingV2FinancialReport> {
  const resolveAuthority = dependencies.resolveAuthority || currentAuthority;
  const invokeCall =
    dependencies.invokeCall ??
    ((name: string, payload: BillingV2FinancialReportRequest) => call(name, { ...payload }));

  const s = await resolveAuthority(session);
  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }
  if (!s.community) {
    throw Error('Select an authorized community.');
  }
  if (!s.profile.authorizedCommunityIds.includes(s.community.id)) {
    throw Error('Select an authorized community.');
  }

  const period = billingV2FinancialReportPeriod(billingPeriod);
  const payload: BillingV2FinancialReportRequest = {
    communityId: s.community.id,
    billingPeriod: period,
    includeFacilityRefunds: true,
  };

  let response: unknown;
  try {
    response = await invokeCall('getBillingV2FinancialReport', payload);
  } catch {
    throw Error('Financial report request failed.');
  }

  const report = parseBillingV2FinancialReport(response, payload.communityId, payload.billingPeriod);
  if (!report) {
    throw Error('The financial report could not be validated.');
  }
  return report;
}

export interface DetailedFinancialReportRow {
  facilityRefundActivity?: ReturnType<typeof refundActivity>;
  residentId: string;
  identity: { name: string; phone: string; unit: string; residentType: string; deleted: boolean; completedAtMs?: number | null };
  bills: Array<{ billId: string; chargeCategory?: string; description: string; billingPeriod: string; amountMinor: number; paidMinor: number; creditAppliedMinor?: number; outstandingMinor: number; status: string; settlements: Array<{ transactionId: string; amountMinor: number; receivedAmountMinor: number; method: string; reference: string | null; receivedAtMs: number; createdAtMs: number }> }>;
  payments: Array<{ transactionId: string; amountMinor: number; receivedAmountMinor: number; method: string; reference: string | null; receivedAtMs: number; createdAtMs: number }>;
  billedMinor: number;
  paidMinor: number;
  creditAppliedMinor: number;
  availableCreditMinor: number;
  outstandingMinor: number;
  paymentStatus: string;
}

export interface DetailedFinancialReport {
  facilityRefundActivity?: ReturnType<typeof refundActivity>;
  success: true;
  schemaVersion: 1;
  communityId: string;
  reportingPeriod: { fromMs: number; toMs: number; from: string; to: string };
  generatedAtMs: number;
  reportType: 'all' | 'individual';
  coverageWarnings?: string[];
  rows: DetailedFinancialReportRow[];
  totals: { residentsCount: number; billedMinor: number; paidMinor: number; creditAppliedMinor: number; availableCreditMinor: number; outstandingMinor: number };
}

export async function getAdminBillingV2DetailedReport(
  session: Session,
  range: { fromMs: number; toMs: number },
  residentId?: string,
  dependencies: {
    resolveAuthority?: typeof currentAuthority;
    invokeCall?: (name: string, payload: { communityId: string; fromMs: number; toMs: number; residentId?: string }) => Promise<unknown>;
  } = {},
): Promise<DetailedFinancialReport> {
  const s = await (dependencies.resolveAuthority || currentAuthority)(session);
  if (s.role !== 'admin' || s.profile.role !== 'admin') throw Error('An administrator is required.');
  if (!s.community || !s.profile.authorizedCommunityIds.includes(s.community.id)) throw Error('Select an authorized community.');
  if (!Number.isSafeInteger(range.fromMs) || !Number.isSafeInteger(range.toMs) || range.fromMs < 0 || range.toMs < range.fromMs || range.toMs > 253402300799999) throw Error('Choose a valid date range.');
  const payload = { communityId: s.community.id, includeFacilityRefunds: true, ...range, ...(residentId ? { residentId } : {}) };
  let raw: unknown;
  try { raw = await (dependencies.invokeCall || ((name, data) => call(name, data)))('getAdminBillingV2DetailedReport', payload); }
  catch { throw Error('Financial report request failed.'); }
  const root = reportRecord(raw);
  const totals = reportRecord(root?.totals);
  const period = reportRecord(root?.reportingPeriod);
  if (root?.success !== true || root.schemaVersion !== 1 || root.communityId !== s.community.id ||
      root.reportType !== (residentId ? 'individual' : 'all') || !Array.isArray(root.rows) || !totals || !period ||
      period.fromMs !== range.fromMs || period.toMs !== range.toMs ||
      !nonNegativeSafeInteger(root.generatedAtMs) || !nonNegativeSafeInteger(totals.residentsCount) ||
      !nonNegativeSafeInteger(totals.billedMinor) || !nonNegativeSafeInteger(totals.paidMinor) ||
      !nonNegativeSafeInteger(totals.creditAppliedMinor) || !nonNegativeSafeInteger(totals.availableCreditMinor) ||
      !nonNegativeSafeInteger(totals.outstandingMinor)) throw Error('The detailed financial report could not be validated.');
  const rows = root.rows as unknown as DetailedFinancialReportRow[];
  for (const row of rows) {
    if (!row || typeof row.residentId !== 'string' || !row.identity || typeof row.identity.name !== 'string' ||
        typeof row.identity.phone !== 'string' || typeof row.identity.unit !== 'string' || typeof row.identity.deleted !== 'boolean' ||
        !Array.isArray(row.bills) || !Array.isArray(row.payments) || !nonNegativeSafeInteger(row.billedMinor) ||
        !nonNegativeSafeInteger(row.paidMinor) || !nonNegativeSafeInteger(row.outstandingMinor)) throw Error('The detailed financial report could not be validated.');
  }
  refundActivity(root.facilityRefundActivity);
  for (const row of rows) refundActivity(row.facilityRefundActivity);
  return raw as DetailedFinancialReport;
}

export async function getAdminFinancialResidents(session: Session): Promise<Array<Pick<DetailedFinancialReportRow, 'residentId' | 'identity'>>> {
  const s = await currentAuthority(session);
  if (s.role !== 'admin' || s.profile.role !== 'admin') throw Error('An administrator is required.');
  if (!s.community || !s.profile.authorizedCommunityIds.includes(s.community.id)) throw Error('Select an authorized community.');
  let raw: unknown;
  try { raw = await call('getAdminBillingV2DetailedReport', {communityId: s.community.id, fromMs: 0, toMs: 253402300799999, listResidents: true}); }
  catch { throw Error('Resident list is unavailable.'); }
  const root = reportRecord(raw);
  if (root?.success !== true || root.schemaVersion !== 1 || root.communityId !== s.community.id || !Array.isArray(root.residents)) throw Error('Resident list could not be validated.');
  for (const item of root.residents) {
    const row = reportRecord(item), identity = reportRecord(row?.identity);
    if (typeof row?.residentId !== 'string' || !row.residentId || !identity ||
        typeof identity.name !== 'string' || typeof identity.phone !== 'string' || typeof identity.unit !== 'string' ||
        typeof identity.deleted !== 'boolean') throw Error('Resident list could not be validated.');
  }
  return root.residents as Array<Pick<DetailedFinancialReportRow, 'residentId' | 'identity'>>;
}

function required(v: string, label: string) {
  if (!v.trim()) throw Error(label + ' is required.');
  return v.trim();
}
function facilityId(value: unknown, label: string) {
  const id = str(value);
  if (!id || id.includes('/') || /^\.{1,2}$/.test(id) || /^__.*__$/.test(id))
    throw Error(label + ' must be a valid document ID.');
  return id;
}
function facilityString(value: unknown, label: string, isRequired = false) {
  if (typeof value !== 'string') throw Error(label + ' must be a string.');
  return isRequired ? required(value, label) : value.trim();
}
function facilityBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw Error(label + ' must be a boolean.');
  return value;
}
function facilityPrice(value: unknown, label = 'Price per day'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw Error(`${label} must be a finite number greater than or equal to 0.`);
  return value;
}

function facilityPricingMode(value: unknown): FacilityPricingMode {
  if (value !== 'free' && value !== 'flat' && value !== 'resident_type')
    throw Error('Pricing mode must be free, flat, or resident_type.');
  return value;
}

const FACILITY_IMAGE_LIMIT = 6;
const FACILITY_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const FACILITY_IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function facilityHttpUrl(value: unknown, label: string) {
  const text = facilityString(value, label, true);
  if (!/^https?:\/\//i.test(text)) throw Error(`${label} must be an http:// or https:// URL.`);

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw Error(`${label} must be an http:// or https:// URL.`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname)
    throw Error(`${label} must be an http:// or https:// URL.`);
  return text;
}

function facilityImage(value: unknown, index: number): FacilityImage {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error(`Facility image ${index + 1} must be an object.`);

  const candidate = value as Record<string, unknown>;
  const allowed = new Set(['url', 'storagePath', 'name']);
  for (const key of Object.keys(candidate)) {
    if (!allowed.has(key)) throw Error(`Facility image field is not supported: ${key}`);
  }

  const url = facilityHttpUrl(candidate.url, `Facility image ${index + 1} URL`);
  const storagePath = facilityString(
    candidate.storagePath,
    `Facility image ${index + 1} storage path`,
    true,
  );
  if (storagePath.startsWith('/') || storagePath.includes('..'))
    throw Error(`Facility image ${index + 1} storage path is invalid.`);

  const name = Object.hasOwn(candidate, 'name')
    ? facilityString(candidate.name, `Facility image ${index + 1} name`)
    : '';
  return { url, storagePath, ...(name ? { name } : {}) };
}

function facilityImages(value: unknown): FacilityImage[] {
  if (!Array.isArray(value)) throw Error('Facility images must be an array.');
  if (value.length > FACILITY_IMAGE_LIMIT)
    throw Error(`A facility can have at most ${FACILITY_IMAGE_LIMIT} images.`);
  const images = value.map(facilityImage);
  const paths = new Set(images.map((image) => image.storagePath));
  if (paths.size !== images.length)
    throw Error('Facility images cannot contain duplicate storage paths.');
  return images;
}

function facilityImagePrefix(communityId: string, amenityId: string) {
  return `facility_images/${communityId}/${amenityId}/`;
}

function assertFacilityImagePath(communityId: string, amenityId: string, path: string) {
  if (!path.startsWith(facilityImagePrefix(communityId, amenityId)))
    throw Error('Facility image is outside this facility.');
}

function facilityImageFile(file: File) {
  const ext = FACILITY_IMAGE_TYPES[file.type];
  if (!ext || file.size <= 0 || file.size > FACILITY_IMAGE_MAX_BYTES)
    throw Error('Choose JPG, PNG or WebP images no larger than 5 MB each.');
  return ext;
}

function randomImageId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
const facilityEditableFields = [
  'name',
  'type',
  'description',
  'iconName',
  'imageUrl',
  'images',
  'timeSlots',
  'isAvailable',
  'isFree',
  'pricingMode',
  'pricePerDay',
  'ownerPricePerDay',
  'tenantPricePerDay',
] as const satisfies readonly (keyof UpdateFacilityInput)[];

function facilityFields(values: UpdateFacilityInput): Data {
  if (!values || typeof values !== 'object' || Array.isArray(values))
    throw Error('Facility values must be an object.');
  const fields: Data = {};
  // Project explicitly: never spread caller input into a Firestore write.
  for (const key of facilityEditableFields) {
    if (!Object.hasOwn(values, key)) continue;
    const value = values[key];
    if (key === 'isFree' || key === 'isAvailable') {
      fields[key] = facilityBoolean(value, key);
    } else if (key === 'pricingMode') {
      fields[key] = facilityPricingMode(value);
    } else if (key === 'pricePerDay' || key === 'ownerPricePerDay' || key === 'tenantPricePerDay') {
      const label =
        key === 'ownerPricePerDay'
          ? 'Owner price per day'
          : key === 'tenantPricePerDay'
            ? 'Tenant price per day'
            : 'Price per day';

      fields[key] = facilityPrice(value, label);
    } else if (key === 'timeSlots') {
      if (!Array.isArray(value)) throw Error('Time slots must be an array of nonempty strings.');
      fields.timeSlots = Array.from(value as readonly unknown[], (slot) =>
        facilityString(slot, 'Time slot', true),
      );
    } else if (key === 'images') {
      fields.images = facilityImages(value);
    } else {
      const text = facilityString(value, key, key === 'name' || key === 'type');
      if (key === 'imageUrl' && text) facilityHttpUrl(text, 'Image URL');
      fields[key] = text;
    }
  }

  // The ordered gallery is authoritative when supplied. Keep the legacy primary URL in sync so
  // older resident/mobile clients continue to render the same primary facility image.
  if (Object.hasOwn(fields, 'images')) {
    const images = fields.images as FacilityImage[];
    fields.imageUrl = images[0]?.url || '';
  }
  return fields;
}

/** Creates an amenity in the revalidated administrator's selected community. */
export async function createFacility(session: Session, values: CreateFacilityInput) {
  const s = await currentAuthority(session);
  if (s.role !== 'admin' || s.profile.role !== 'admin')
    throw Error('An administrator is required.');
  const fields = facilityFields(values);
  fields.name = facilityString(fields.name, 'Name', true);
  fields.type = facilityString(fields.type, 'Type', true);
  fields.isAvailable = facilityBoolean(fields.isAvailable, 'isAvailable');
  fields.isFree = facilityBoolean(fields.isFree, 'isFree');

  const pricingMode = Object.hasOwn(fields, 'pricingMode')
    ? facilityPricingMode(fields.pricingMode)
    : fields.isFree
      ? 'free'
      : 'flat';

  if (pricingMode === 'free') {
    if (fields.isFree !== true)
      throw Error('Free pricing requires the facility to be marked free.');

    fields.pricingMode = 'free';
    fields.isFree = true;
    fields.pricePerDay = 0;
  } else if (pricingMode === 'flat') {
    if (fields.isFree !== false)
      throw Error('Flat pricing requires the facility to be chargeable.');

    fields.pricingMode = 'flat';
    fields.isFree = false;
    fields.pricePerDay = facilityPrice(fields.pricePerDay);
  } else {
    if (fields.isFree !== false)
      throw Error('Resident-type pricing requires the facility to be chargeable.');

    fields.pricingMode = 'resident_type';
    fields.isFree = false;
    fields.pricePerDay = 0;
    fields.ownerPricePerDay = facilityPrice(fields.ownerPricePerDay, 'Owner price per day');
    fields.tenantPricePerDay = facilityPrice(fields.tenantPricePerDay, 'Tenant price per day');
  }

  fields.timeSlots ??= [];
  const buildingId = facilityId(values.buildingId, 'Building ID');
  const building = (await getDocFromServer(doc(firebase().db, 'buildings', buildingId))).data();
  if (!building) throw Error('Building does not exist.');
  if (building.communityId !== s.community.id) throw Error('Building is outside your community.');
  return addDoc(collection(firebase().db, 'amenities'), {
    ...fields,
    buildingId,
    buildingName: first(building, ['buildingName', 'name'], buildingId),
    communityId: s.community.id,
    adminId: s.uid,
    authorId: s.uid,
    authorName: s.profile.name,
    maxCapacity: 1,
    allowMultipleBookings: false,
    bookingDurations: ['1 hour'],
    hasSubscriptionPackages: false,
    subscriptionPackages: {},
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

async function facilityTarget(session: Session, amenityId: string) {
  const s = await currentAuthority(session);
  if (s.role !== 'admin' || s.profile.role !== 'admin')
    throw Error('An administrator is required.');
  const record = doc(firebase().db, 'amenities', facilityId(amenityId, 'Facility ID'));
  const data = (await getDocFromServer(record)).data();
  if (!data) throw Error('Facility does not exist.');
  if (data.communityId !== s.community.id) throw Error('Facility is outside your community.');
  return { record, data };
}

/** Uploads up to six validated facility images into the selected community/facility Storage scope. */
export async function uploadFacilityImages(
  session: Session,
  amenityId: string,
  files: readonly File[],
): Promise<FacilityImage[]> {
  const id = facilityId(amenityId, 'Facility ID');
  const { data } = await facilityTarget(session, id);
  const communityId = facilityString(data.communityId, 'Community ID', true);

  if (!Array.isArray(files) || !files.length) throw Error('Choose at least one facility image.');
  if (files.length > FACILITY_IMAGE_LIMIT)
    throw Error(`A facility can have at most ${FACILITY_IMAGE_LIMIT} images.`);

  const prepared = Array.from(files, (file) => ({ file, ext: facilityImageFile(file) }));
  const uploaded: FacilityImage[] = [];
  const uploadedPaths: string[] = [];

  try {
    for (const { file, ext } of prepared) {
      const path = `${facilityImagePrefix(communityId, id)}${randomImageId()}.${ext}`;
      const object = ref(firebase().storage, path);
      await uploadBytes(object, file, {
        contentType: file.type,
        customMetadata: {
          communityId,
          facilityId: id,
          uploadedBy: session.uid,
        },
      });
      uploadedPaths.push(path);
      uploaded.push({
        url: await getDownloadURL(object),
        storagePath: path,
        ...(file.name ? { name: file.name } : {}),
      });
    }
    return uploaded;
  } catch (error) {
    // Avoid leaving newly uploaded objects behind when a later upload/download-URL lookup fails.
    await Promise.allSettled(
      uploadedPaths.map((path) => deleteObject(ref(firebase().storage, path))),
    );
    throw error;
  }
}

/** Deletes one facility image only when its Storage path belongs to the current facility/community. */
export async function deleteFacilityImage(
  session: Session,
  amenityId: string,
  image: FacilityImage,
) {
  const id = facilityId(amenityId, 'Facility ID');
  const { data } = await facilityTarget(session, id);
  const communityId = facilityString(data.communityId, 'Community ID', true);
  const validated = facilityImage(image, 0);
  assertFacilityImagePath(communityId, id, validated.storagePath);
  await deleteObject(ref(firebase().storage, validated.storagePath));
}

/** Partial V1 edits; unknown input fields are rejected and stored legacy fields are preserved. */
export async function updateFacility(
  session: Session,
  amenityId: string,
  values: UpdateFacilityInput,
) {
  const { record, data } = await facilityTarget(session, amenityId);
  const fields = facilityFields(values);
  for (const key of Object.keys(values)) {
    if (!facilityEditableFields.some((field) => field === key))
      throw Error('Facility field is not editable: ' + key);
  }
  if (Object.hasOwn(fields, 'images')) {
    const communityId = facilityString(data.communityId, 'Community ID', true);
    for (const image of fields.images as FacilityImage[])
      assertFacilityImagePath(communityId, facilityId(amenityId, 'Facility ID'), image.storagePath);
  }
  // Validate existing pricing only when pricing is edited, so unrelated legacy edits still work.
  // Validate pricing only when a pricing field is edited.
  // Unrelated edits to historical facilities remain compatible.
  const pricingEdited = [
    'isFree',
    'pricingMode',
    'pricePerDay',
    'ownerPricePerDay',
    'tenantPricePerDay',
  ].some((key) => Object.hasOwn(fields, key));

  if (pricingEdited) {
    const existingMode: FacilityPricingMode =
      data.pricingMode === 'free' ||
        data.pricingMode === 'flat' ||
        data.pricingMode === 'resident_type'
        ? data.pricingMode
        : data.isFree === true
          ? 'free'
          : 'flat';

    let pricingMode: FacilityPricingMode = Object.hasOwn(fields, 'pricingMode')
      ? facilityPricingMode(fields.pricingMode)
      : existingMode;

    // Backward compatibility with older clients which only changed isFree.
    if (!Object.hasOwn(fields, 'pricingMode') && Object.hasOwn(fields, 'isFree')) {
      const requestedIsFree = facilityBoolean(fields.isFree, 'isFree');

      if (requestedIsFree) {
        pricingMode = 'free';
      } else if (existingMode === 'free') {
        pricingMode = 'flat';
      }
    }

    const expectedIsFree = pricingMode === 'free';

    if (Object.hasOwn(fields, 'isFree')) {
      const requestedIsFree = facilityBoolean(fields.isFree, 'isFree');

      if (requestedIsFree !== expectedIsFree)
        throw Error('Facility pricing mode does not match its free/chargeable setting.');
    }

    fields.pricingMode = pricingMode;
    fields.isFree = expectedIsFree;

    if (pricingMode === 'free') {
      fields.pricePerDay = 0;
    } else if (pricingMode === 'flat') {
      fields.pricePerDay = facilityPrice(
        Object.hasOwn(fields, 'pricePerDay') ? fields.pricePerDay : data.pricePerDay,
      );
    } else {
      fields.pricePerDay = 0;

      fields.ownerPricePerDay = facilityPrice(
        Object.hasOwn(fields, 'ownerPricePerDay') ? fields.ownerPricePerDay : data.ownerPricePerDay,
        'Owner price per day',
      );

      fields.tenantPricePerDay = facilityPrice(
        Object.hasOwn(fields, 'tenantPricePerDay')
          ? fields.tenantPricePerDay
          : data.tenantPricePerDay,
        'Tenant price per day',
      );
    }
  }
  await updateDoc(record, { ...fields, updatedAt: serverTimestamp() });
}

/** Availability changes deliberately write only the flag and its server timestamp. */
export async function setFacilityAvailability(
  session: Session,
  amenityId: string,
  isAvailable: boolean,
) {
  const { record } = await facilityTarget(session, amenityId);
  await updateDoc(record, {
    isAvailable: facilityBoolean(isAvailable, 'isAvailable'),
    updatedAt: serverTimestamp(),
  });
}
export async function createComplaint(session: Session, values: Record<string, string>) {
  const s = await currentAuthority(session);
  if (s.role !== 'resident') throw Error('A resident account is required.');
  const p = s.profile;
  return addDoc(collection(firebase().db, 'complaints'), {
    userId: s.uid,
    residentId: s.uid,
    userName: p.name,
    userEmail: str(p.data.email),
    flatId: p.flatId,
    flatLabel: p.flatLabel,
    adminId: p.data.adminId ?? null,
    communityId: s.community.id,
    title: required(values.title, 'Title'),
    description: required(values.description, 'Description'),
    category: required(values.category, 'Category').toLowerCase(),
    status: 'pending',
    assignedTo: null,
    technicianPhone: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}
export async function createVisitor(session: Session, v: Record<string, string>) {
  const s = await currentAuthority(session);
  if (s.role !== 'resident') throw Error('A resident account is required.');
  const zone = communityZone(s.community.data.timeZone);
  if (zone !== communityZone(session.community?.data.timeZone))
    throw Error('Your community timezone changed. Reload the invitation form.');
  const arrival = new Date(scheduleInstant(v.expectedArrival, zone));
  const today = localSchedule(Date.now(), zone).slice(0, 10);
  if (!Number.isFinite(arrival.getTime()) || localSchedule(arrival.getTime(), zone).slice(0, 10) < today)
    throw Error('Choose a valid arrival date from today onwards.');
  return call<{ visitorId: string }>('createVisitorInvitation', {
    visitorName: required(v.visitorName, 'Visitor name'),
    purpose: required(v.purpose, 'Purpose'),
    expectedArrival: arrival.getTime(),
    phoneNumber: v.phoneNumber?.trim() || null,
    vehicleNumber: v.vehicleNumber?.trim() || null,
  });
}
export async function updateScoped(
  session: Session,
  collectionName: 'complaints' | 'visitors' | 'notices' | 'notifications',
  id: string,
  fields: Data,
) {
  if (collectionName === 'visitors')
    throw Error('Visitor authorization must use decideVisitorInvitation. Reload the Visitors screen.');
  const s = await currentAuthority(session);
  const record = doc(firebase().db, collectionName, id);
  const data = (await getDocFromServer(record)).data();
  if (data?.communityId !== s.community.id) throw Error('Record is outside your community.');
  if (collectionName === 'notifications') {
    if (data.recipientId !== s.uid) throw Error('Notification access denied.');
    await updateDoc(record, {
      isRead: true,
      readAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return;
  }
  if (s.role !== 'admin') throw Error('An administrator is required.');
  await updateDoc(record, { ...fields, updatedAt: serverTimestamp() });
}
export async function publishNotice(session: Session, v: Record<string, string>) {
  const s = await currentAuthority(session);

  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }

  return addDoc(collection(firebase().db, 'events_announcements'), {
    type: 'announcement',
    communityId: s.community.id,
    title: required(v.title, 'Title'),
    description: required(v.content, 'Announcement'),
    content: required(v.content, 'Announcement'),
    category: v.category?.trim() || 'General',
    priority: ['high', 'medium', 'low'].includes(v.priority) ? v.priority : 'medium',
    status: 'active',
    isActive: true,
    targetFlats: [],
    adminId: s.uid,
    authorId: s.uid,
    authorName: s.profile.name,
    createdAt: serverTimestamp(),
    publishedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function updateEvent(
  session: Session,
  eventId: string,
  values: {
    title: string;
    category?: string;
    description?: string;
    eventDate: string;
    time?: string;
    location?: string;
    totalCapacity?: number;
    status?: string;
  },
) {
  const s = await currentAuthority(session);

  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }

  const record = doc(firebase().db, 'events_announcements', eventId);
  const snapshot = await getDocFromServer(record);

  if (!snapshot.exists()) throw Error('Event not found.');

  const existing = snapshot.data();

  if (
    existing.communityId !== s.community.id ||
    existing.type !== 'event'
  ) {
    throw Error('Event is outside this community.');
  }

  const title = required(values.title, 'Event title');
  const rawDate = required(values.eventDate, 'Event date');

  const combined = values.time?.trim()
    ? `${rawDate}T${values.time.trim()}`
    : `${rawDate}T00:00`;

  const parsedDate = new Date(combined);

  if (Number.isNaN(parsedDate.getTime())) {
    throw Error('Enter a valid event date and time.');
  }

  const allowedStatuses = ['upcoming', 'active', 'completed', 'cancelled'];
  const eventStatus = allowedStatuses.includes(values.status || '')
    ? values.status
    : existing.status || 'upcoming';

  await updateDoc(record, {
    title,
    category: values.category?.trim() || 'General',
    description: values.description?.trim() || '',
    eventDate: Timestamp.fromDate(parsedDate),
    date: Timestamp.fromDate(parsedDate),
    time: values.time?.trim() || '',
    location: values.location?.trim() || '',
    ...(typeof values.totalCapacity === 'number' &&
      Number.isFinite(values.totalCapacity) &&
      values.totalCapacity > 0
      ? { totalCapacity: values.totalCapacity }
      : {}),
    status: eventStatus,
    updatedAt: serverTimestamp(),
  });
}

export async function updateAnnouncement(
  session: Session,
  announcementId: string,
  values: {
    title: string;
    description: string;
    category?: string;
    priority?: string;
    status?: string;
  },
  sourceCollection: 'events_announcements' | 'notices' | 'announcements' = 'events_announcements',
) {
  const s = await currentAuthority(session);

  if (s.role !== 'admin' || s.profile.role !== 'admin') {
    throw Error('An administrator is required.');
  }

  const record = doc(firebase().db, sourceCollection, announcementId);
  const snapshot = await getDocFromServer(record);

  if (!snapshot.exists()) throw Error('Announcement not found.');

  const existing = snapshot.data();

  if (
    existing.communityId !== s.community.id ||
    (sourceCollection === 'events_announcements' && existing.type !== 'announcement')
  ) {
    throw Error('Announcement is outside this community.');
  }

  const allowedPriorities = ['high', 'medium', 'low'];
  const allowedStatuses = ['active', 'inactive'];

  const description = required(values.description, 'Announcement');

  await updateDoc(record, sourceCollection !== 'events_announcements' ? {
    title: required(values.title, 'Title'),
    content: description,
    category: values.category?.trim() || 'General',
    priority: allowedPriorities.includes(values.priority || '') ? values.priority : 'medium',
    status: values.status === 'inactive' ? 'archived' : 'published',
    isActive: values.status !== 'inactive',
    updatedAt: serverTimestamp(),
  } : {
    title: required(values.title, 'Title'),
    description,
    content: description,
    category: values.category?.trim() || 'General',
    priority: allowedPriorities.includes(values.priority || '')
      ? values.priority
      : 'medium',
    status: allowedStatuses.includes(values.status || '')
      ? values.status
      : existing.status || 'active',
    isActive:
      (allowedStatuses.includes(values.status || '')
        ? values.status
        : existing.status || 'active') === 'active',
    updatedAt: serverTimestamp(),
  });
}

export async function residentLifecycle(
  session: Session,
  userId: string,
  action: 'deactivateResident' | 'reactivateResident' | 'rejectResidentRegistration',
  reason?: string,
) {
  const s = await currentAuthority(session);
  if (s.role !== 'admin') throw Error('An administrator is required.');
  return call(action, { communityId: s.community.id, userId, ...(reason ? { reason } : {}) });
}
export async function submitProof(session: Session, billId: string, file: File) {
  const s = await currentAuthority(session);
  if (s.role !== 'resident') throw Error('A resident account is required.');
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const types: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    heic: 'image/heic',
    heif: 'image/heif',
  };
  if (!types[ext] || file.size <= 0 || file.size >= 10 * 1024 * 1024)
    throw Error('Choose a JPG, PNG, HEIC or HEIF image smaller than 10 MB.');
  const bill = (await getDocFromServer(doc(firebase().db, 'bills', billId))).data();
  if (
    !bill ||
    bill.communityId !== s.community.id ||
    bill.flatId !== s.profile.flatId ||
    bill.status !== 'pending' ||
    typeof bill.amount !== 'number' ||
    bill.amount <= 0
  )
    throw Error('This bill is not eligible for payment proof.');
  const existing = await getDocs(
    query(
      collection(firebase().db, 'payments'),
      where('communityId', '==', s.community.id),
      where('flatId', '==', s.profile.flatId),
      where('billId', '==', billId),
      where('userId', '==', s.uid),
    ),
  );
  if (existing.docs.some((d) => d.data().status === 'pending'))
    throw Error('A proof is already pending review.');
  const payment = doc(collection(firebase().db, 'payments'));
  const path = `payment_receipts/${s.community.id}/${billId}/${s.uid}/${payment.id}.${ext}`;
  await uploadBytes(ref(firebase().storage, path), file, {
    contentType: types[ext],
    customMetadata: {
      paymentId: payment.id,
      billId,
      communityId: s.community.id,
      residentUid: s.uid,
    },
  });
  try {
    await setDoc(payment, {
      id: payment.id,
      communityId: s.community.id,
      billId,
      flatId: s.profile.flatId,
      userId: s.uid,
      amount: bill.amount,
      method: 'external',
      status: 'pending',
      transactionId: null,
      receiptPath: path,
      paymentDate: Timestamp.now(),
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  } catch {
    throw Error(
      'The receipt uploaded, but the payment submission failed. Contact management with reference ' +
      payment.id +
      ' before retrying.',
    );
  }
}
export async function receiptBlob(session: Session, path: string) {
  const s = await currentAuthority(session);
  if (!path.startsWith('payment_receipts/' + s.community.id + '/'))
    throw Error('Receipt is outside your community.');
  return getBlob(ref(firebase().storage, path), 10 * 1024 * 1024);
}
