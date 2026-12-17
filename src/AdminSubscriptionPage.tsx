import { useEffect, useState, type FormEvent } from 'react';
import { ref, uploadBytes } from 'firebase/storage';
import { call, firebase } from './firebase';
import { useAuth } from './session';
import type { Session } from './models';
import { formatInrMinorUnits as money } from './models';
import type { CommunityEntitlement } from './subscription';
import { SubscriptionPaymentHistory } from './SubscriptionPaymentHistory';
import { SubscriptionReceiptActions } from './SubscriptionReceiptActions';

type Obligation = { installment: number; amountMinor: number; verifiedPaidMinor: number; outstandingMinor: number; dueAtMs: number; paymentStatus: string };
type Submission = { submissionId: string; contractStartsAtMs?: number; installment: number; amountMinor: number; paidAtMs: number; method: string; reference?: string | null; status: string; reviewReason?: string | null; receipt?: { receiptNumber: string } };
type Context = { conversionPending?: boolean; payableInstallments?:number[]; planId?:string; communityId: string; contractStartsAtMs: number; contractEndsAtMs: number; paymentSchedule: 'yearly' | 'half-yearly'; totalAmountMinor: number; obligations: Obligation[];
  upi: { enabled: boolean; vpa?: string; payeeName?: string };
  bank: { enabled: boolean; accountHolderName?: string; bankName?: string; accountNumber?: string; ifsc?: string; branchName?: string } };
type Entitlement = CommunityEntitlement & { contractEndsAtMs?: number | null };
const date = (ms?: number | null) => ms == null ? 'No fixed date' : new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const capacityLabels: Record<string, string> = { maxBuildings: 'Buildings', maxUnits: 'Residential units', maxFacilities: 'Facilities', maxParkingSlots: 'Parking slots', maxStaffVendors: 'Staff / vendors / security', maxAdminMobileDevices: 'Admin mobile installations', maxSecurityMobileDevices: 'Security mobile installations', maxCommunityBankAccounts: 'Community bank accounts' };
const errorText = (e: unknown) => e instanceof Error ? e.message : 'Operation could not be completed.';


export function AdminSubscriptionPage() {
  const { session } = useAuth();
  if (session?.role !== 'admin' || !session.community) return <p role="alert">Community Admin access is required.</p>;
  return <SubscriptionDetails key={session.uid + '/' + session.community.id} session={session} communityId={session.community.id} />;
}

function SubscriptionDetails({ session, communityId }: { session: Session; communityId: string }) {
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [context, setContext] = useState<Context | null>(null);
  const [history, setHistory] = useState<Submission[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [installment, setInstallment] = useState('');
  const [method, setMethod] = useState<'upi' | 'bank_transfer'>('upi');
  const [paidDate, setPaidDate] = useState(today);
  const [reference, setReference] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [proofPath, setProofPath] = useState('');
  const [fileKey, setFileKey] = useState(0);
  const [fields, setFields] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setHistoryError(''); setContext(null); setHistory([]);
    void (async () => {
      const plan = await call<Entitlement | null>('getCommunitySubscription', { communityId });
      if (!active) return;
      setEntitlement(plan);
      if (plan?.schemaVersion !== 2) return;
      const ctx = await call<Context | null>('getAdminCommercialSubscriptionPaymentContext', { communityId });
      if (!active || !ctx) return;
      if (ctx.communityId !== communityId) throw Error('Subscription community could not be verified.');
      if (!['yearly', 'half-yearly'].includes(ctx.paymentSchedule) || ctx.obligations.length !== (ctx.paymentSchedule === 'yearly' ? 1 : 2)) throw Error('Assigned payment schedule is unavailable. Contact Hominode support.');
      setContext(ctx);
      setInstallment(String(ctx.obligations.find(item => item.outstandingMinor > 0 && (!ctx.payableInstallments || ctx.payableInstallments.includes(item.installment)))?.installment ?? ''));
      setMethod(ctx.upi.enabled ? 'upi' : 'bank_transfer');
      try {
        const rows = await call<Submission[]>('listCommercialSubscriptionPaymentSubmissions', { communityId });
        if (active) setHistory(rows.slice().sort((a, b) => b.paidAtMs - a.paidAtMs));
      } catch (e) { if (active) setHistoryError(errorText(e)); }
    })().catch(e => { if (active) setError(errorText(e)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [communityId, revision]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!context || busy || loading) return;
    setError(''); setMessage('');
    const errors: Record<string, string> = {};
    const selected = context.obligations.find(item => item.installment === Number(installment));
    const amountMinor = selected?.outstandingMinor ?? 0;
    const paidAtMs = Date.parse(paidDate + 'T00:00:00+05:30');
    const transaction = reference.trim().toUpperCase();
    if (!selected || selected.outstandingMinor <= 0 || (context.payableInstallments && !context.payableInstallments.includes(selected.installment))) errors.installment = 'Select an outstanding installment.';
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) errors.amount = 'Refresh the subscription to obtain the full payable amount.';
    if (!Number.isFinite(paidAtMs) || paidAtMs <= 0 || paidAtMs > Date.now()) errors.date = 'Enter a valid payment date, not in the future.';
    if (method === 'upi' ? !context.upi.enabled : !context.bank.enabled) errors.method = 'Select an enabled payment method.';
    if (transaction && !/^[A-Z0-9][A-Z0-9._/-]{2,119}$/.test(transaction)) errors.reference = 'Enter a valid transaction reference (3–120 characters).';
    if (!transaction && !proof && !proofPath) errors.reference = 'Enter a transaction reference or attach payment proof.';
    if (proof && (!['image/jpeg', 'image/png', 'image/webp'].includes(proof.type) || proof.size <= 0 || proof.size > 10 * 1024 * 1024)) errors.proof = 'Choose a JPEG, PNG or WebP image up to 10 MB.';
    setFields(errors);
    if (Object.keys(errors).length) return;
    if (!window.confirm('Submit this completed payment for Super Admin verification? This does not initiate a payment.')) return;
    setBusy(true);
    try {
      let path = proofPath;
      if (proof && !path) {
        const extension = proof.type === 'image/jpeg' ? 'jpg' : proof.type === 'image/png' ? 'png' : 'webp';
        path = 'subscription-payment-proofs/' + communityId + '/' + session.uid + '/' + crypto.randomUUID() + '.' + extension;
        await uploadBytes(ref(firebase().storage, path), proof, { contentType: proof.type });
        setProofPath(path);
      }
      const result = await call<{ submissionId: string; status: string }>('submitCommercialSubscriptionPayment', { communityId, contractStartsAtMs: context.contractStartsAtMs, installment: Number(installment), amountMinor, paidAtMs, method, ...(transaction ? { reference: transaction } : {}), ...(path ? { proofStoragePath: path } : {}) });
      if (!result.submissionId) throw Error('Submission could not be confirmed. Refresh payment history before retrying.');
      setMessage('Payment submission status: ' + result.status + '. Only verified payments reduce the outstanding balance.');
      setReference(''); setProof(null); setProofPath(''); setFileKey(k => k + 1); setRevision(n => n + 1);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }


  const fieldError = (key: string) => fields[key] && <span role="alert" style={{ color: '#b91c1c' }}>{fields[key]}</span>;
  const outstanding = context?.obligations.filter(item => item.outstandingMinor > 0 && (!context.payableInstallments || context.payableInstallments.includes(item.installment))) ?? [];
  const selectedAmount = outstanding.find(item => item.installment === Number(installment))?.outstandingMinor ?? 0;
  const paymentLabel = (number: number) => context?.paymentSchedule === 'yearly' ? 'Annual payment' : number === 1 ? 'First half-yearly payment' : 'Second half-yearly payment';
  return <section className="commercial-subscription-panel">
    <div className="commercial-subscription-heading"><h2>Subscription</h2><button type="button" disabled={loading || busy} onClick={() => setRevision(n => n + 1)}>Refresh subscription</button></div>
    <p>Hominode subscription for {session.community?.name}. This is separate from community maintenance bills.</p>
    {loading && <p role="status">Loading subscription…</p>}
    {entitlement && <><h3>{entitlement.planName}</h3><p>Status: {entitlement.status}</p>
      <dl className="commercial-subscription-limits"><div><dt>Started</dt><dd>{date(entitlement.startsAtMs)}</dd></div><div><dt>Contract ends</dt><dd>{date(entitlement.contractEndsAtMs ?? entitlement.endsAtMs)}</dd></div></dl>
      <h3>Capacity limits</h3><dl className="commercial-subscription-limits">{Object.entries(capacityLabels).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{Object.hasOwn(entitlement.limits, key) ? String(entitlement.limits[key] ?? 'Unlimited') : 'Not available'}</dd></div>)}</dl>
      {entitlement.planId === 'promotional' && <p>{context?.conversionPending ? 'Promotional access is still active.' : 'Promotional access. No current subscription payment required.'}</p>}
      {entitlement.schemaVersion !== 2 && <p>Commercial payment details are not available for this subscription.</p>}
    </>}
    {!loading && !entitlement && !error && <p>No subscription assigned.</p>}
    {context && <>{context.conversionPending && <div className="commercial-subscription-editor"><h3>Scheduled conversion to {context.planId==='premium'?'Premium':'Essential'}</h3><p>Scheduled start: {date(context.contractStartsAtMs)}. Free access continues until this date and the initial payment is verified. If verified late, your full paid year begins at verification. Only the initial payment may be reported before activation. The second deadline, if applicable, is estimated until the plan activates.</p></div>}<h3>Subscription charges</h3><p>Assigned payment schedule: <strong>{context.paymentSchedule === 'yearly' ? 'Yearly — one payment' : 'Half-yearly — two payments'}</strong>. Set by Hominode Super Admin.</p><dl className="commercial-subscription-limits">
      <div><dt>Contract amount</dt><dd>{money(context.totalAmountMinor)}</dd></div>
      <div><dt>Verified paid</dt><dd>{money(context.obligations.reduce((sum, item) => sum + item.verifiedPaidMinor, 0))}</dd></div>
      <div><dt>Outstanding</dt><dd>{money(context.obligations.reduce((sum, item) => sum + item.outstandingMinor, 0))}</dd></div>
    </dl><h3>Scheduled payments</h3><dl className="commercial-subscription-limits">{context.obligations.map(item => <div key={item.installment}><dt>{paymentLabel(item.installment)} · {item.paymentStatus.replaceAll('_', ' ')}</dt><dd>{money(item.amountMinor)} · {money(item.outstandingMinor)} outstanding · Due {date(item.dueAtMs)}</dd></div>)}</dl>
    <h3>Payment methods</h3>
    {context.upi.enabled && <div className="commercial-subscription-editor"><h4>UPI</h4><p>UPI ID: {context.upi.vpa}</p><p>Payee: {context.upi.payeeName}</p></div>}
    {context.bank.enabled && <div className="commercial-subscription-editor"><h4>Bank transfer</h4><p>Account holder: {context.bank.accountHolderName}</p><p>Bank: {context.bank.bankName}</p><p>Account number: {context.bank.accountNumber}</p><p>IFSC: {context.bank.ifsc}</p><p>Branch: {context.bank.branchName || '—'}</p></div>}
    {!context.upi.enabled && !context.bank.enabled && <p>No payment methods are currently enabled. Contact Hominode support.</p>}
    {outstanding.length > 0 && (context.upi.enabled || context.bank.enabled) && <form className="commercial-subscription-editor" onSubmit={submit} noValidate><h3>Report completed payment</h3><p>Make payment using the receiving details above, then report it for verification. This form does not transfer funds.</p>
      <fieldset disabled={busy || loading} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <label>Payment due{outstanding.length === 1 ? <input readOnly value={paymentLabel(outstanding[0].installment)} /> : <select value={installment} onChange={e => setInstallment(e.target.value)}>{outstanding.map(item => <option key={item.installment} value={item.installment}>{paymentLabel(item.installment)} · {money(item.outstandingMinor)} outstanding</option>)}</select>}{fieldError('installment')}</label>
      <label>Payment method<select value={method} onChange={e => setMethod(e.target.value as typeof method)}>{context.upi.enabled && <option value="upi">UPI</option>}{context.bank.enabled && <option value="bank_transfer">Bank transfer</option>}</select>{fieldError('method')}</label>
      <label>Full payable amount (₹)<input readOnly value={(selectedAmount / 100).toFixed(2)} />{fieldError('amount')}</label><p>Pay the full outstanding amount for the selected scheduled payment. Partial payments are not accepted.</p>
      <label>Payment date<input type="date" max={today()} value={paidDate} onChange={e => setPaidDate(e.target.value)} />{fieldError('date')}</label>
      <label>Transaction reference<input value={reference} onChange={e => setReference(e.target.value)} />{fieldError('reference')}</label>
      <label>Payment proof (optional if reference provided)<input key={fileKey} type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { setProof(e.target.files?.[0] ?? null); setProofPath(''); }} />{fieldError('proof')}</label>
      </fieldset><button className="primary" type="submit" disabled={busy || loading}>{busy ? 'Submitting…' : 'Submit payment for verification'}</button></form>}
    {outstanding.length === 0 && <p>{context.conversionPending?'Initial payment settled. Awaiting activation; the second installment, if applicable, becomes payable after activation.':'All scheduled payments are paid.'}</p>}
    <h3>Payment history</h3>{historyError && <p role="alert">{historyError}</p>}
    {!historyError && <SubscriptionPaymentHistory items={history} disabled={busy || loading} renderDetails={item => item.status === 'approved' ? <SubscriptionReceiptActions key={item.submissionId} submissionId={item.submissionId} receiptNumber={item.receipt?.receiptNumber} disabled={busy || loading} /> : null} />}

    </>}
    {error && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
    {message && <p role="status" style={{ color: '#15803d' }}>{message}</p>}
  </section>;
}
