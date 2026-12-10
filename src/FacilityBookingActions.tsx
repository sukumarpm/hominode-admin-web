import { facilityReservationExpired } from './facilityPresentation';
import {
  facilityStatus,
  facilityDate,
  facilityBookingDate,
  facilityBookingDateFromMs,
  facilityTimeSlot,
  facilityPaymentMethod,
  facilityPeople,
} from './facilityPresentation';
import { uploadFacilityProof } from './facilityProof';
import { StorageImage } from './privateImages';
import { Pill } from './components';
import { useEffect, useRef, useState } from 'react';
import {
  doc,
  getDocFromServer,
  collection,
  query,
  where,
  getDocsFromServer,
} from 'firebase/firestore';
import { call, firebase } from './firebase';
import { currentAuthority } from './actions';
import type { Data, Session } from './models';
import { facilityAmount } from './facilityFinance';

const METHODS = ['cash', 'bank_transfer', 'upi'];

/** The booking is managed by the facility payment workflow (or has a pending cancellation). */
export const isManagedFacilityBooking = (b: Data) =>
  b.facilityFinancialVersion === 1 || b.cancellationStatus === 'requested';

function toMillis(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const t = value as { toMillis?: () => number } | null;
  if (t && typeof t.toMillis === 'function') {
    const millis = t.toMillis();
    return Number.isFinite(millis) ? millis : 0;
  }
  return 0;
}

function dateLabel(value: unknown, fallback = 'Not recorded'): string {
  const millis = toMillis(value);
  return millis > 0 ? facilityDate(millis) : fallback;
}

const text = (value: unknown, fallback = 'Not recorded') => {
  const v = String(value ?? '').trim();
  return v || fallback;
};

/** datetime-local value for "now"; the browser picker is bounded so a future receipt cannot be chosen. */
const localNow = () => {
  const d = new Date();
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export function FacilityBookingActions({
  session,
  id,
  data,
}: {
  session: Session;
  id: string;
  data: Data;
}) {
  const [booking, setBooking] = useState(data),
    [refunded, setRefunded] = useState<number>(),
    [buildingName, setBuildingName] = useState(''),
    [mode, setMode] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [method, setMethod] = useState('cash'),
    [amount, setAmount] = useState(''),
    [reference, setReference] = useState(''),
    [reason, setReason] = useState(''),
    [receivedAt, setReceivedAt] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [, tick] = useState(0);
  const [proof, setProof] = useState<File>();
  const uploadedProof = useRef<string | undefined>(undefined);
  const lock = useRef(false),
    attempt = useRef('');
  const load = async () => {
    const snap = await getDocFromServer(doc(firebase().db, 'bookings', id));
    if (!snap.exists() || snap.data().communityId !== session.community?.id)
      throw Error('Booking access could not be verified.');
    const b = snap.data();
    setBooking(b);
    if (b.paymentStatus === 'paid' && b.facilityTransactionId) {
      setRefunded(undefined);
      const rows = await getDocsFromServer(
        query(
          collection(firebase().db, 'facilityRefundTransactions'),
          where('communityId', '==', session.community!.id),
          where('transactionId', '==', b.facilityTransactionId),
        ),
      );
      let total = 0;
      for (const row of rows.docs) {
        const n = row.data().amountMinor;
        if (!Number.isSafeInteger(n) || n <= 0) throw Error('Invalid refund history.');
        total += n;
      }
      if (!Number.isSafeInteger(total) || total > Number(b.amountMinor))
        throw Error('Invalid refund history.');
      setRefunded(total);
    } else setRefunded(0);
  };
  useEffect(() => {
    if (!isManagedFacilityBooking(data)) return;
    let live = true;
    void load().catch(() => {
      if (live) setError('Unable to verify booking and refund history.');
    });
    // The booking stores only the building ID; resolve its name from community-scoped data.
    const buildingId = String(data.buildingId ?? '').trim();
    if (!data.buildingName && buildingId && !buildingId.includes('/'))
      void getDocFromServer(doc(firebase().db, 'buildings', buildingId))
        .then((snap) => {
          const b = snap.exists() ? snap.data() : undefined;
          if (live && b?.communityId === session.community?.id)
            setBuildingName(text(b?.buildingName ?? b?.name, ''));
        })
        .catch(() => undefined);
    const timer = setInterval(() => {
      tick((n) => n + 1);
      void load().catch(() => {
        if (live) setError('Unable to verify booking and refund history.');
      });
    }, 15000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [id, session]);
  if (!isManagedFacilityBooking(booking)) return null;
  const expiry =
    (
      (booking.paymentStatus === 'payment_reported'
        ? booking.bookingStartAt
        : booking.reservationExpiresAt) as { toMillis?: () => number }
    )?.toMillis?.() || 0;
  const expired = facilityReservationExpired(booking);
  const remaining = refunded === undefined ? undefined : Number(booking.amountMinor) - refunded;
  const paymentReport =
    booking.paymentReport && typeof booking.paymentReport === 'object'
      ? (booking.paymentReport as Data)
      : null;
  const reportedMethod = METHODS.includes(String(paymentReport?.paymentMethod))
    ? String(paymentReport?.paymentMethod)
    : '';
  const reportedReference = String(paymentReport?.transactionReference ?? '').trim();
  const isVerify = mode.endsWith('verify'),
    isRefund = mode.endsWith('refund');
  // A live resident report already carries the method and reference; the Admin only confirms them.
  const reuseReport =
    isVerify && paymentReport?.status === 'reported' && !!reportedMethod && !!reportedReference;
  function open(next: string) {
    attempt.current = crypto.randomUUID();
    setMode(next);
    setProof(undefined);
    uploadedProof.current = undefined;
    setError('');
    setConfirmed(false);
    setAmount('');
    setMethod(next.endsWith('verify') && reportedMethod ? reportedMethod : 'cash');
    setReference(next.endsWith('verify') ? reportedReference : '');
    setReason('');
    // The actual receipt/payout time is never defaulted: the Admin must state it.
    setReceivedAt('');
  }
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await currentAuthority(session);
      if (mode === 'reject') await call('rejectFacilityPaymentReport', { bookingId: id, reason });
      else if (mode === 'cancel') await call('confirmFacilityCancellation', { bookingId: id });
      else {
        const n = isVerify ? Number(booking.amountMinor) : facilityAmount(amount);
        if (!confirmed) throw Error('Confirm the completed payment.');
        if (!receivedAt)
          throw Error(
            isRefund
              ? 'Select the actual payout date and time.'
              : 'Select when the payment was actually received.',
          );
        const at = new Date(receivedAt).getTime();
        if (!Number.isFinite(at) || at > Date.now())
          throw Error('Actual date and time cannot be in the future.');
        if (isVerify) {
          if (n !== booking.amountMinor) throw Error('The exact booking amount is required.');
          await call('verifyFacilityPayment', {
            bookingId: id,
            amountMinor: n,
            paymentMethod: method,
            paymentReference: reference.trim() || null,
            receivedAtMs: at,
            paymentReceived: true,
            ...(mode === 'late_verify' ? { recordLateReceipt: true } : {}),
            idempotencyKey: attempt.current,
          });
        } else {
          if (remaining === undefined || n > remaining || !reason.trim() || !reference.trim())
            throw Error('Check remaining refundable amount, reason and payout reference.');
          if (proof && !uploadedProof.current)
            uploadedProof.current = (
              await uploadFacilityProof(session, id, proof, undefined, 'facility_refund')
            ).slice('hominode-image:'.length);
          const proofAssetId = uploadedProof.current;
          const refund = {
            bookingId: id,
            transactionId: booking.facilityTransactionId,
            amountMinor: n,
            reason: reason.trim(),
            payoutMethod: method,
            payoutAtMs: at,
            payoutReference: reference.trim(),
            fundingSource: 'community',
            communityFundsConfirmed: true,
            payoutCompleted: true,
            idempotencyKey: attempt.current,
            ...(proofAssetId ? { proofAssetId } : {}),
          };
          await call(
            mode === 'cancel_refund' ? 'confirmFacilityCancellation' : 'recordFacilityRefund',
            mode === 'cancel_refund' ? { bookingId: id, refund } : refund,
          );
        }
      }
      await load();
      setMode('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Operation failed.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const zone = session.community?.data.timeZone as string | undefined;
  const bookingDate =
    facilityBookingDate(booking.bookingDateKey) ||
    (toMillis(booking.date) > 0 ? facilityBookingDateFromMs(toMillis(booking.date), zone) : '') ||
    'Not recorded';
  const people = Number(booking.numberOfPeople);
  const bookingStatus = facilityStatus(expired ? 'expired' : booking.status);
  const paymentStatus = facilityStatus(booking.paymentStatus === 'paid' ? 'paid' : booking.paymentStatus === 'report_rejected' || paymentReport?.status === 'rejected' ? 'report_rejected' : paymentReport?.status === 'reported' ? 'payment_reported' : expired && booking.paymentStatus === 'awaiting_payment' ? 'Not reported' : booking.paymentStatus);
  const cancellationStatus = facilityStatus(booking.cancellationStatus || 'Not requested');
  const amountText = `₹${(Number(booking.amountMinor) / 100).toFixed(2)}`;
  const canRefund =
    booking.facilityFinancialVersion === 1 &&
    Boolean(booking.facilityTransactionId) &&
    booking.paymentStatus === 'paid' &&
    remaining !== undefined &&
    remaining > 0;
  const actions: { key: string; label: string; kind: 'primary' | 'danger' | 'neutral' }[] = [];
  if (
    ['awaiting_payment', 'payment_reported'].includes(String(booking.paymentStatus)) &&
    booking.facilityFinancialVersion === 1 &&
    booking.status === 'pending' &&
    !expired
  )
    actions.push({ key: 'verify', label: 'Verify payment', kind: 'primary' });
  if ((!expired || booking.cancellationStatus === 'requested') && ['pending', 'confirmed', 'approved'].includes(String(booking.status)))
    actions.push({ key: 'cancel', label: 'Cancel booking', kind: 'danger' });
  if (
    Number(booking.amountMinor) > 0 &&
    booking.paymentStatus !== 'paid' &&
    (expired || ['cancelled', 'expired'].includes(String(booking.status)))
  )
    actions.push({ key: 'late_verify', label: 'Record late receipt', kind: 'neutral' });
  if (paymentReport && paymentReport.status !== 'rejected' && booking.paymentStatus !== 'paid' && booking.paymentStatus !== 'report_rejected')
    actions.push({ key: 'reject', label: 'Reject report', kind: 'danger' });
  if (canRefund) {
    actions.push({ key: 'refund', label: 'Record refund', kind: 'neutral' });
    actions.push({ key: 'cancel_refund', label: 'Cancel + refund', kind: 'danger' });
  }
  const destructiveMode = ['reject', 'cancel', 'cancel_refund'].includes(mode);

  return (
    <section className="facility-booking-admin-card" aria-label="Facility payment">
      <header className="facility-booking-admin-header">
        <div>
          <p>Booking ID: {id.slice(0, 8).toUpperCase()}</p>
        </div>
        <Pill value={bookingStatus} />
      </header>

      <div className="facility-booking-status-grid">
        <div>
          <small>Payment</small>
          <strong>{paymentStatus}</strong>
        </div>
        <div>
          <small>Cancellation</small>
          <strong>{cancellationStatus}</strong>
        </div>
      </div>

      <dl className="facility-booking-core">
        <div>
          <dt>Date</dt>
          <dd>{bookingDate}</dd>
        </div>
        <div>
          <dt>Time slot</dt>
          <dd>{facilityTimeSlot(booking.timeSlot ?? booking.slotLabel) || 'Not recorded'}</dd>
        </div>
        <div>
          <dt>Resident</dt>
          <dd>{text(booking.residentName ?? booking.userName)}</dd>
        </div>
        <div>
          <dt>Building</dt>
          <dd>{text(booking.buildingName || buildingName)}</dd>
        </div>
        <div>
          <dt>Unit</dt>
          <dd>{text(booking.flatLabel ?? booking.unitLabel ?? booking.flatId)}</dd>
        </div>
        <div>
          <dt>Participants</dt>
          <dd>{Number.isFinite(people) && people > 0 ? facilityPeople(people) : 'Not recorded'}</dd>
        </div>
      </dl>

      <section className="facility-booking-payment-panel">
        <div className="facility-booking-payment-header">
          <small>Booking amount</small>
          <strong>{amountText}</strong>
        </div>
        {expiry > 0 && booking.paymentStatus === 'awaiting_payment' && (
          <p className="facility-booking-note">
            Reservation expiry: {facilityDate(expiry)} (your local time)
          </p>
        )}
        {paymentReport && (
          <div className="facility-booking-payment-group">
            <h4>Reported by resident</h4>
            <dl className="facility-booking-payment-lines">
              <div>
                <dt>Method</dt>
                <dd>{facilityPaymentMethod(paymentReport.paymentMethod)}</dd>
              </div>
              <div>
                <dt>Reference</dt>
                <dd>{text(paymentReport.transactionReference, 'Not provided')}</dd>
              </div>
              {toMillis(paymentReport.reportedAtMs) > 0 && (
                <div>
                  <dt>Reported on</dt>
                  <dd>{dateLabel(paymentReport.reportedAtMs)}</dd>
                </div>
              )}
              {paymentReport.status === 'rejected' && (
                <div>
                  <dt>Report status</dt>
                  <dd>Rejected</dd>
                </div>
              )}
              {paymentReport.status === 'rejected' && Boolean(paymentReport.rejectionReason) && (
                <div><dt>Rejection reason</dt><dd>{text(paymentReport.rejectionReason)}</dd></div>
              )}
            </dl>
          </div>
        )}
        {Boolean(paymentReport?.proofAssetId) && (
          <div className="facility-booking-proof">
            <p>Payment proof</p>
            <StorageImage
              reference={'hominode-image:' + String(paymentReport?.proofAssetId)}
              alt="Payment proof"
            />
          </div>
        )}
        {booking.paymentStatus === 'paid' && (
          <div className="facility-booking-payment-group">
            <h4>Verified payment</h4>
            <dl className="facility-booking-payment-lines">
              <div>
                <dt>Method</dt>
                <dd>{facilityPaymentMethod(booking.paymentMethod)}</dd>
              </div>
              {toMillis(booking.paymentVerifiedAt) > 0 && (
                <div>
                  <dt>Verified on</dt>
                  <dd>{dateLabel(booking.paymentVerifiedAt)}</dd>
                </div>
              )}
              {booking.facilityFinancialVersion === 1 && (
                <>
                  <div>
                    <dt>Refunded</dt>
                    <dd>
                      {refunded === undefined ? 'Unavailable' : `₹${(refunded / 100).toFixed(2)}`}
                    </dd>
                  </div>
                  <div>
                    <dt>Remaining refundable</dt>
                    <dd>
                      {remaining === undefined ? 'Unavailable' : `₹${(remaining / 100).toFixed(2)}`}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </div>
        )}
      </section>

      {!mode && actions.length > 0 && (
        <div className="facility-booking-actions">
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              className={`facility-action ${a.kind}`}
              onClick={() => open(a.key)}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}

      {mode && (
        <form
          className="facility-booking-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy}>
            {mode === 'reject' ? (
              <label>
                Rejection reason
                <input required value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
            ) : mode === 'cancel' ? (
              <p>Cancel this booking? Original payments remain recorded; no refund is made.</p>
            ) : (
              <>
                <p>
                  {isRefund
                    ? 'Record a refund already paid externally from community funds. Payments are non-refundable by default.'
                    : 'Verify the actual payment received.'}
                </p>
                {isVerify ? (
                  <dl className="facility-booking-confirm-summary" aria-label="Payment to verify">
                    <div>
                      <dt>Booking amount</dt>
                      <dd className="amount">{amountText}</dd>
                    </div>
                    {reuseReport && (
                      <>
                        <div>
                          <dt>Reported method</dt>
                          <dd>{facilityPaymentMethod(reportedMethod)}</dd>
                        </div>
                        <div>
                          <dt>Transaction reference</dt>
                          <dd>{reportedReference}</dd>
                        </div>
                      </>
                    )}
                  </dl>
                ) : (
                  <>
                    <label>
                      Amount (INR)
                      <input required value={amount} onChange={(e) => setAmount(e.target.value)} />
                    </label>
                    {remaining !== undefined && (
                      <small>Remaining refundable: ₹{(remaining / 100).toFixed(2)}</small>
                    )}
                  </>
                )}
                {!reuseReport && (
                  <>
                    <label>
                      Method
                      <select value={method} onChange={(e) => setMethod(e.target.value)}>
                        <option value="cash">Cash</option>
                        <option value="bank_transfer">Bank transfer</option>
                        <option value="upi">Direct UPI</option>
                      </select>
                    </label>
                    <label>
                      Transaction reference / cash voucher
                      <input
                        required={isRefund || method !== 'cash'}
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                      />
                    </label>
                  </>
                )}
                {isRefund && (
                  <label>
                    Reason
                    <input required value={reason} onChange={(e) => setReason(e.target.value)} />
                  </label>
                )}
                <label>
                  {isRefund ? 'Actual payout date & time' : 'Actual payment received (date & time)'}
                  <input
                    type="datetime-local"
                    max={localNow()}
                    value={receivedAt}
                    onChange={(e) => setReceivedAt(e.target.value)}
                  />
                </label>
                {isVerify && (
                  <small>Verification time is recorded automatically by the server.</small>
                )}
                {isRefund && (
                  <label>
                    Optional private payout proof
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        setProof(e.target.files?.[0]);
                        uploadedProof.current = undefined;
                      }}
                    />
                  </label>
                )}
                <label>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  {isRefund
                    ? 'I confirm this payout is complete and used community funds, not personal funds.'
                    : 'I confirm this exact payment was received and verified.'}
                </label>
              </>
            )}
            <div className="facility-booking-form-actions">
              <button type="button" className="facility-action neutral" onClick={() => setMode('')}>
                Back
              </button>
              <button
                type="submit"
                className={`facility-action ${destructiveMode ? 'danger-filled' : 'primary'}`}
              >
                {busy ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <details className="facility-booking-more">
        <summary>More details</summary>
        <dl className="facility-booking-more-grid">
          <div>
            <dt>Booking ID</dt>
            <dd>{id}</dd>
          </div>
          {Boolean(booking.bookingType) && (
            <div>
              <dt>Booking type</dt>
              <dd>{text(booking.bookingType)}</dd>
            </div>
          )}
          <div>
            <dt>Created</dt>
            <dd>{dateLabel(booking.createdAt)}</dd>
          </div>
          <div>
            <dt>Updated</dt>
            <dd>{dateLabel(booking.updatedAt)}</dd>
          </div>
          {Boolean(booking.cancellationReason) && (
            <div>
              <dt>Cancellation reason</dt>
              <dd>{text(booking.cancellationReason)}</dd>
            </div>
          )}
          {Boolean(booking.notes) && (
            <div>
              <dt>Notes</dt>
              <dd>{text(booking.notes)}</dd>
            </div>
          )}
        </dl>
      </details>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
