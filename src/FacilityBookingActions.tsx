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
    if (b.paymentStatus === 'paid'&&b.facilityTransactionId) {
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
    if (data.facilityFinancialVersion !== 1 && data.cancellationStatus!=='requested') return;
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
  if (booking.facilityFinancialVersion !== 1 && booking.cancellationStatus!=='requested') return null;
  const expiry =
    (
      (booking.paymentStatus === 'payment_reported'
        ? booking.bookingStartAt
        : booking.reservationExpiresAt) as { toMillis?: () => number }
    )?.toMillis?.() || 0;
  const expired =
    ['awaiting_payment', 'payment_reported'].includes(String(booking.paymentStatus)) && booking.facilityFinancialVersion===1 &&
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
    setMethod(next.endsWith('verify')&&booking.paymentReport?String((booking.paymentReport as Data).paymentMethod||'cash'):'cash');
    setReference('');
    setReason('');
    setWhen(next.endsWith('verify')&&booking.paymentReport?'':new Date().toISOString().slice(0,16)+'Z');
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
  return (
    <section aria-label="Facility payment">
      <p>
        Booking: {facilityStatus(expired ? 'expired' : booking.status)} · Payment:{' '}
        {facilityStatus(expired ? 'expired' : String(booking.paymentStatus))}
      </p>
      {expiry > 0 && booking.paymentStatus === 'awaiting_payment' && (
        <p>Reservation expiry: {facilityDate(expiry)} (your local time)</p>
      )}
      {booking.paymentStatus === 'paid' && booking.facilityFinancialVersion===1 && (
        <p>
          Original payment: ₹{(Number(booking.amountMinor) / 100).toFixed(2)} · Refunded:{' '}
          {refunded === undefined ? 'Unavailable' : `₹${(refunded / 100).toFixed(2)}`} · Remaining
          refundable: {remaining === undefined ? 'Unavailable' : `₹${(remaining / 100).toFixed(2)}`}
        </p>
      )}
      {Boolean(booking.paymentReport) && (
        <div>
          <p>
            Reported payment: {String((booking.paymentReport as Data).status)} · {String((booking.paymentReport as Data).paymentMethod||'Method not recorded')} ·{' '}
            {String((booking.paymentReport as Data).transactionReference)}
          </p>
          {Boolean((booking.paymentReport as Data).proofAssetId) && (
            <StorageImage
              reference={'hominode-image:' + String((booking.paymentReport as Data).proofAssetId)}
              alt="Payment proof"
            />
          )}
        </div>
      )}
      <p>Cancellation: {facilityStatus(booking.cancellationStatus || 'Not requested')}</p>
      {!mode && (
        <div className="page-actions">
          {['awaiting_payment', 'payment_reported'].includes(String(booking.paymentStatus)) && booking.facilityFinancialVersion===1 &&
            booking.status === 'pending' &&
            !expired && <button onClick={() => open('verify')}>Verify payment</button>}
          {['pending', 'confirmed', 'approved'].includes(String(booking.status)) && (
            <button onClick={() => open('cancel')}>Cancel booking</button>
          )}
          {Boolean(booking.paymentReport) && booking.paymentStatus !== 'paid' && (
            <button onClick={() => open('reject')}>
              Reject payment report and release reservation
            </button>
          )}
          {Number(booking.amountMinor) > 0 &&
            booking.paymentStatus !== 'paid' &&
            (expired || ['cancelled', 'expired'].includes(String(booking.status))) && (
              <button onClick={() => open('late_verify')}>
                Record late receipt without restoring booking
              </button>
            )}
          {booking.facilityFinancialVersion===1 && Boolean(booking.facilityTransactionId) && booking.paymentStatus === 'paid' && remaining !== undefined && remaining > 0 && (
            <>
              <button onClick={() => open('refund')}>Record exceptional refund</button>
              <button onClick={() => open('cancel_refund')}>
                Confirm cancellation with exceptional refund
              </button>
            </>
          )}
        </div>
      )}
      {mode && (
        <form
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
            <button type="submit">{busy ? 'Saving…' : 'Confirm'}</button>
            <button type="button" onClick={() => setMode('')}>
              Back
            </button>
          </fieldset>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
