import { facilityStatus, facilityDate } from './facilityPresentation';
import { uploadFacilityProof } from './facilityProof';
import { StorageImage } from './privateImages';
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

function readableLabel(value: unknown, fallback = 'Not recorded'): string {
  const text = String(value ?? '')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!text) return fallback;
  return text
    .split(' ')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function paymentMethodLabel(value: unknown): string {
  const method = String(value ?? '').trim().toLowerCase();
  if (!method) return 'Not recorded';
  if (method === 'upi') return 'UPI';
  if (method === 'bank_transfer') return 'Bank transfer';
  if (method === 'cash') return 'Cash';
  return readableLabel(method);
}

function toMillis(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
    return 0;
  }
  if (value && typeof value === 'object' && typeof (value as { toMillis?: () => number }).toMillis === 'function') {
    const millis = (value as { toMillis: () => number }).toMillis();
    return Number.isFinite(millis) ? millis : 0;
  }
  return 0;
}

function dateLabel(value: unknown, fallback = 'Not recorded'): string {
  const millis = toMillis(value);
  return millis > 0 ? facilityDate(millis) : fallback;
}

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
    [mode, setMode] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [method, setMethod] = useState('cash'),
    [amount, setAmount] = useState(''),
    [reference, setReference] = useState(''),
    [reason, setReason] = useState(''),
    [when, setWhen] = useState(''),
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
    if (data.facilityFinancialVersion !== 1 && data.cancellationStatus !== 'requested') return;
    let live = true;
    void load().catch(() => {
      if (live) setError('Unable to verify booking and refund history.');
    });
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
  if (booking.facilityFinancialVersion !== 1 && booking.cancellationStatus !== 'requested') return null;
  const expiry =
    (
      (booking.paymentStatus === 'payment_reported'
        ? booking.bookingStartAt
        : booking.reservationExpiresAt) as { toMillis?: () => number }
    )?.toMillis?.() || 0;
  const expired =
    ['awaiting_payment', 'payment_reported'].includes(String(booking.paymentStatus)) &&
    booking.facilityFinancialVersion === 1 &&
    Date.now() >= expiry;
  const remaining = refunded === undefined ? undefined : Number(booking.amountMinor) - refunded;
  function open(next: string) {
    attempt.current = crypto.randomUUID();
    setMode(next);
    setProof(undefined);
    uploadedProof.current = undefined;
    setError('');
    setConfirmed(false);
    setAmount(next.endsWith('verify') ? (Number(booking.amountMinor) / 100).toFixed(2) : '');
    setMethod(
      next.endsWith('verify') && booking.paymentReport
        ? String((booking.paymentReport as Data).paymentMethod || 'cash')
        : 'cash',
    );
    setReference('');
    setReason('');
    setWhen(
      next.endsWith('verify') && booking.paymentReport
        ? ''
        : new Date().toISOString().slice(0, 16) + 'Z',
    );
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
        const n = facilityAmount(amount);
        if (!confirmed) throw Error('Confirm the completed payment.');
        if (!/(Z|[+-]\d\d:\d\d)$/.test(when)) throw Error('Enter an ISO timestamp with timezone.');
        const at = Date.parse(when);
        if (!Number.isFinite(at) || at > Date.now()) throw Error('Invalid actual payment date.');
        if (mode.endsWith('verify')) {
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
  const paymentReport =
    booking.paymentReport && typeof booking.paymentReport === 'object'
      ? (booking.paymentReport as Data)
      : null;
  const facilityName = String(booking.amenityName || booking.facilityName || 'Facility booking');
  const bookingDate = dateLabel(booking.bookingStartAt || booking.date || booking.bookingDate);
  const timeSlot = readableLabel(booking.timeSlot || booking.slotLabel, 'Not recorded');
  const resident = readableLabel(
    booking.residentName || booking.userName || booking.residentId,
    'Not recorded',
  );
  const building = readableLabel(booking.buildingName || booking.buildingId, 'Not recorded');
  const unit = readableLabel(booking.flatLabel || booking.unitLabel || booking.flatId, 'Not recorded');
  const participants =
    Number.isFinite(Number(booking.numberOfPeople)) && Number(booking.numberOfPeople) > 0
      ? `${Number(booking.numberOfPeople)} participant${Number(booking.numberOfPeople) === 1 ? '' : 's'}`
      : 'Not recorded';
  const bookingStatus = facilityStatus(expired ? 'expired' : booking.status);
  const paymentStatus = facilityStatus(expired ? 'expired' : String(booking.paymentStatus));
  const cancellationStatus = facilityStatus(booking.cancellationStatus || 'Not requested');

  return (
    <section className="facility-booking-admin-card" aria-label="Facility payment">
      <header className="facility-booking-admin-header">
        <div>
          <h3>{facilityName}</h3>
          <p>Booking ID: {id}</p>
        </div>
        <span className="pill">{bookingStatus}</span>
      </header>

      <div className="facility-booking-status-grid">
        <div>
          <small>Booking</small>
          <strong>{bookingStatus}</strong>
        </div>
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
          <dd>{timeSlot}</dd>
        </div>
        <div>
          <dt>Resident</dt>
          <dd>{resident}</dd>
        </div>
        <div>
          <dt>Building</dt>
          <dd>{building}</dd>
        </div>
        <div>
          <dt>Unit</dt>
          <dd>{unit}</dd>
        </div>
        <div>
          <dt>Participants</dt>
          <dd>{participants}</dd>
        </div>
      </dl>

      <section className="facility-booking-payment-panel">
        <div className="facility-booking-payment-header">
          <small>Payment amount</small>
          <strong>₹{(Number(booking.amountMinor) / 100).toFixed(2)}</strong>
        </div>
        <dl className="facility-booking-payment-lines">
          <div>
            <dt>Status</dt>
            <dd>{paymentStatus}</dd>
          </div>
          <div>
            <dt>Method</dt>
            <dd>{paymentMethodLabel(booking.paymentMethod)}</dd>
          </div>
          {paymentReport && (
            <>
              <div>
                <dt>Reported status</dt>
                <dd>{facilityStatus(paymentReport.status)}</dd>
              </div>
              <div>
                <dt>Reported method</dt>
                <dd>{paymentMethodLabel(paymentReport.paymentMethod)}</dd>
              </div>
              <div>
                <dt>Transaction reference</dt>
                <dd>{String(paymentReport.transactionReference || 'Not provided')}</dd>
              </div>
            </>
          )}
          {booking.paymentStatus === 'paid' && booking.facilityFinancialVersion === 1 && (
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
          {expiry > 0 && booking.paymentStatus === 'awaiting_payment' && (
            <div>
              <dt>Reservation expiry</dt>
              <dd>{facilityDate(expiry)} (local time)</dd>
            </div>
          )}
        </dl>
        {Boolean(paymentReport?.proofAssetId) && (
          <div className="facility-booking-proof">
            <p>Reported proof</p>
            <StorageImage
              reference={'hominode-image:' + String(paymentReport?.proofAssetId)}
              alt="Payment proof"
            />
          </div>
        )}
      </section>

      {!mode && (
        <div className="facility-booking-actions">
          {['awaiting_payment', 'payment_reported'].includes(String(booking.paymentStatus)) &&
            booking.facilityFinancialVersion === 1 &&
            booking.status === 'pending' &&
            !expired && (
              <button type="button" className="primary" onClick={() => open('verify')}>
                Verify payment
              </button>
            )}
          {['pending', 'confirmed', 'approved'].includes(String(booking.status)) && (
            <button type="button" className="outline-link" onClick={() => open('cancel')}>
              Cancel booking
            </button>
          )}
          {Boolean(booking.paymentReport) && booking.paymentStatus !== 'paid' && (
            <button type="button" className="danger" onClick={() => open('reject')}>
              Reject report
            </button>
          )}
          {Number(booking.amountMinor) > 0 &&
            booking.paymentStatus !== 'paid' &&
            (expired || ['cancelled', 'expired'].includes(String(booking.status))) && (
              <button type="button" className="outline-link" onClick={() => open('late_verify')}>
                Record late receipt
              </button>
            )}
          {booking.facilityFinancialVersion === 1 &&
            Boolean(booking.facilityTransactionId) &&
            booking.paymentStatus === 'paid' &&
            remaining !== undefined &&
            remaining > 0 && (
            <>
              <button type="button" className="outline-link" onClick={() => open('refund')}>
                Record refund
              </button>
              <button type="button" className="danger" onClick={() => open('cancel_refund')}>
                Cancel + refund
              </button>
            </>
          )}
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
                  {mode.endsWith('refund')
                    ? 'Record a refund already paid externally from community funds. Payments are non-refundable by default.'
                    : 'Verify the actual payment received.'}
                </p>
                <label>
                  Amount (INR)
                  <input required value={amount} onChange={(e) => setAmount(e.target.value)} />
                </label>
                <label>
                  Method
                  <select value={method} onChange={(e) => setMethod(e.target.value)}>
                    <option value="cash">Cash</option>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="upi">Direct UPI</option>
                  </select>
                </label>
                <label>
                  Actual payment timestamp (ISO, with timezone)
                  <input required value={when} onChange={(e) => setWhen(e.target.value)} />
                </label>
                <label>
                  Transaction reference / cash voucher
                  <input
                    required={mode.endsWith('refund') || method !== 'cash'}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </label>
                {mode.endsWith('refund') && (
                  <label>
                    Reason
                    <input required value={reason} onChange={(e) => setReason(e.target.value)} />
                  </label>
                )}
                {mode.endsWith('refund') && (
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
                  {mode.endsWith('refund')
                    ? 'I confirm this payout is complete and used community funds, not personal funds.'
                    : 'I confirm this exact payment was received and verified.'}
                </label>
              </>
            )}
            <div className="facility-booking-form-actions">
              <button type="submit" className="primary">
                {busy ? 'Saving…' : 'Confirm'}
              </button>
              <button type="button" className="outline-link" onClick={() => setMode('')}>
                Back
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <details className="facility-booking-more">
        <summary>More details</summary>
        <dl className="facility-booking-more-grid">
          <div>
            <dt>Created</dt>
            <dd>{dateLabel(booking.createdAt)}</dd>
          </div>
          <div>
            <dt>Updated</dt>
            <dd>{dateLabel(booking.updatedAt)}</dd>
          </div>
          <div>
            <dt>Reason for cancellation</dt>
            <dd>{String(booking.cancellationReason || 'Not provided')}</dd>
          </div>
          <div>
            <dt>Booking notes</dt>
            <dd>{String(booking.notes || 'Not provided')}</dd>
          </div>
        </dl>
      </details>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
