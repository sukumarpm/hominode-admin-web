import { useEffect, useState, type ReactNode } from 'react';
import { call } from './firebase';
import { SubscriptionPaymentReview } from './SubscriptionPaymentReview';
import { SubscriptionRenewalSettings } from './SubscriptionRenewalSettings';
import { PromotionalConversionSettings } from './PromotionalConversionSettings';
import type { CommunityEntitlement } from './subscription';

const capacities = {
  maxBuildings: 'Buildings',
  maxUnits: 'Residential units',
  maxFacilities: 'Facilities',
  maxParkingSlots: 'Parking slots',
  maxStaffVendors: 'Staff / vendors / security',
  maxAdminMobileDevices: 'Admin Mobile installations',
  maxSecurityMobileDevices: 'Security Mobile installations',
};
type Device = { installationKey: string; platform: string; registeredAtMs: number | null; lastActiveAtMs: number | null; status?: 'Active' | 'Inactive' | 'Revoked'; revoked: boolean };
type DeviceList = { used: number; limit: number | null; installations: Device[] };
type Obligation = { installment: number; amountMinor: number; verifiedPaidMinor: number; outstandingMinor: number; dueAtMs: number; paymentStatus: string };
type TermsPrice = { totalMinor: number; annualPriceMinor: number; discountBps: number; discountMinor: number; surchargeMinor: number; paymentSchedule: string };
type TermsQuote = { quoteToken: string; price: TermsPrice; obligations: { installment: number; amountMinor: number; originalDueAtMs: number; extendedDueAtMs: number | null }[] };
type AssignmentQuote = { quoteToken: string; startsAtMs: number; endsAtMs: number | null; price: TermsPrice; limits: Record<string, number | null>; obligations: { installment: number; amountMinor: number; originalDueAtMs: number }[] };
type CommercialDetails = {
  communityId: string; planId: string; status: string; contractStartsAtMs: number; contractEndsAtMs: number;
  price: TermsPrice;
  obligations: Obligation[];
  renewal: null | { state: string; discountBps: number; paymentSchedule: string; contract: { startsAtMs: number; endsAtMs: number; price: TermsPrice; obligations: Obligation[] } | null };
};
type Subscription = CommunityEntitlement & { contractEndsAtMs?: number | null };
type DeviceCounts = { admin: DeviceList; security: DeviceList };
const indiaToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const date = (ms?: number | null) => ms == null ? 'No fixed date' : new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
const dateTime = (ms?: number | null) => ms == null ? 'Not recorded' : new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const money = (minor: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
function rupeesToMinor(raw: string): number {
  const value = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ''] = value.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : NaN;
}

export type CommunityDetailTab = 'overview' | 'subscription' | 'payments' | 'renewal' | 'capacity';

export function CommercialSubscriptionPanel({ communityId, tab, navigation, overview }: {
  communityId: string; tab: CommunityDetailTab; navigation: ReactNode; overview: ReactNode;
}) {
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [details, setDetails] = useState<CommercialDetails | null>(null);
  const [deviceCounts, setDeviceCounts] = useState<DeviceCounts | null>(null);
  const [deviceCountsLoading, setDeviceCountsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [plan, setPlan] = useState('essential');
  const [schedule, setSchedule] = useState('yearly');
  const [discount, setDiscount] = useState('0');
  const [assignmentStart, setAssignmentStart] = useState(indiaToday);
  const [assignmentQuote, setAssignmentQuote] = useState<AssignmentQuote | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [devices, setDevices] = useState<{ role: 'admin' | 'security'; result: DeviceList } | null>(null);
  const [installment, setInstallment] = useState('1');
  const [deadlineEditing, setDeadlineEditing] = useState(false);
  const [newDeadline, setNewDeadline] = useState('');
  const [termsEditing, setTermsEditing] = useState(false);
  const [termsDiscount, setTermsDiscount] = useState('0');
  const [termsSchedule, setTermsSchedule] = useState<'yearly' | 'half-yearly'>('yearly');
  const [firstDeadline, setFirstDeadline] = useState('');
  const [secondDeadline, setSecondDeadline] = useState('');
  const [quote, setQuote] = useState<TermsQuote | null>(null);
  const [termsFeedback, setTermsFeedback] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setEditing(false); setAssignmentQuote(null);
    setDeadlineEditing(false); setNewDeadline('');
    setTermsEditing(false); setQuote(null); setTermsFeedback('');
    setDevices(null);
    setDetails(null);
    setDeviceCounts(null);
    void call<Subscription | null>('getCommunitySubscription', { communityId })
      .then(result => { if (active) setSubscription(result); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to load subscription.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [communityId, revision]);

  useEffect(() => {
    if (subscription?.schemaVersion !== 2) return;
    let active = true;
    setDetailsLoading(true);
    void call<CommercialDetails>('getCommercialSubscriptionDetails', { communityId })
      .then(result => {
        if (!active) return;
        setDetails(result);
        const firstOutstanding = result.obligations.find(item => item.outstandingMinor > 0);
        setInstallment(String(firstOutstanding?.installment ?? 1));

      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to load payment details.'); })
      .finally(() => { if (active) setDetailsLoading(false); });
    return () => { active = false; };
  }, [communityId, revision, subscription?.schemaVersion]);

  useEffect(() => {
    if (subscription?.schemaVersion !== 2) return;
    let active = true;
    setDeviceCountsLoading(true);
    void Promise.all([
      call<DeviceList>('listMobileInstallations', { communityId, role: 'admin' }),
      call<DeviceList>('listMobileInstallations', { communityId, role: 'security' }),
    ]).then(([admin, security]) => { if (active) setDeviceCounts({ admin, security }); })
      .catch(() => { if (active) setDeviceCounts(null); })
      .finally(() => { if (active) setDeviceCountsLoading(false); });
    return () => { active = false; };
  }, [communityId, revision, subscription?.schemaVersion]);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Subscription operation failed.'); }
    finally { setBusy(false); }
  }
  function beginEdit() {
    setAssignmentQuote(null);
    if (!subscription) { setPlan('essential'); setSchedule('yearly'); setDiscount('0'); setAssignmentStart(indiaToday()); }
    setValues(Object.fromEntries(Object.keys(capacities).map(key => [key,
      subscription && Object.prototype.hasOwnProperty.call(subscription.limits, key)
        ? String(subscription.limits[key] ?? 'unlimited') : ''])));
    setEditing(true);
  }
  function capacityOverrides() {
    const overrides: Record<string, number | null> = {};
    for (const key of Object.keys(capacities)) {
      const raw = (values[key] ?? '').trim().toLowerCase();
      if (!raw) continue;
      if (raw === 'unlimited') overrides[key] = null;
      else {
        const value = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 0) throw Error('Invalid capacity: ' + capacities[key as keyof typeof capacities]);
        overrides[key] = value;
      }
    }
    return overrides;
  }
  function assignmentInput() {
    if (subscription) throw Error('This community already has a subscription.');
    const percent = Number(discount);
    if (plan !== 'promotional' && (!/^\d+(\.\d{1,2})?$/.test(discount.trim()) || percent < 0 || percent > 100)) throw Error('Enter a discount from 0 to 100, up to two decimal places.');
    const startsAtMs = Date.parse(assignmentStart + 'T00:00:00+05:30');
    if (!Number.isFinite(startsAtMs) || assignmentStart < indiaToday()) throw Error('Select today or a future start date.');
    return { communityId, planId: plan, startsAtMs, capacityOverrides: capacityOverrides(), discountBps: plan === 'promotional' ? 0 : Math.round(percent * 100), paymentSchedule: plan === 'promotional' ? 'none' : schedule };
  }
  async function previewAssignment() {
    setAssignmentQuote(null);
    setAssignmentQuote(await call<AssignmentQuote>('assignCommercialSubscription', { ...assignmentInput(), mode: 'preview' }));
  }
  async function save() {
    if (subscription?.schemaVersion === 2) {
      await call('updateCommercialCapacity', { communityId, capacityOverrides: capacityOverrides() });
    } else {
      if (!assignmentQuote || !window.confirm('Assign this subscription for ' + money(assignmentQuote.price.totalMinor) + '?')) return;
      const token = assignmentQuote.quoteToken;
      setAssignmentQuote(null);
      await call('assignCommercialSubscription', { ...assignmentInput(), mode: 'save', quoteToken: token });
    }
    setMessage('Subscription updated.');
    setRevision(n => n + 1);
  }
  async function loadDevices(role: 'admin' | 'security') {
    const result = await call<DeviceList>('listMobileInstallations', { communityId, role });
    setDevices({ role, result });
    setDeviceCounts(current => current ? { ...current, [role]: result } : current);
  }
  async function refreshDetails() {
    setDetailsLoading(true);
    try {
      const result = await call<CommercialDetails>('getCommercialSubscriptionDetails', { communityId });
      setDetails(result);
    } catch (error) {
      setDetails(null);
      throw error;
    } finally {
      setDetailsLoading(false);
    }
  }
  function beginDeadline(item: Obligation) {
    setInstallment(String(item.installment)); setNewDeadline(''); setDeadlineEditing(true);
  }
  async function extendDeadline() {
    if (!details) throw Error('Refresh the subscription first.');
    const item = details.obligations.find(o => o.installment === Number(installment));
    if (!item || item.outstandingMinor <= 0) throw Error('Select an unpaid scheduled payment.');
    const ms = Date.parse(newDeadline + 'T23:59:59.999+05:30');
    if (!Number.isFinite(ms) || ms <= Math.max(Date.now(), item.dueAtMs) || date(ms) === date(item.dueAtMs)) throw Error('Select a future date later than the current deadline.');
    if (ms >= details.contractEndsAtMs) throw Error('The payment deadline must be before contract expiry.');
    const other = details.obligations.find(o => o.installment === 2);
    if (item.installment === 1 && other && ms >= other.dueAtMs) throw Error('The first payment deadline must be before the second payment deadline.');
    if (!window.confirm('Extend the payment deadline from ' + date(item.dueAtMs) + ' to ' + date(ms) + '? Contract expiry and payment amounts will remain unchanged.')) return;
    const result = await call<{ extendedDueAtMs: number }>('extendCommercialSubscriptionDeadline', { communityId, contractStartsAtMs: details.contractStartsAtMs, installment: item.installment, extendedDueAtMs: ms });
    if (result.extendedDueAtMs !== ms) throw Error('Deadline extension could not be confirmed. Refresh the subscription.');
    setDeadlineEditing(false); setNewDeadline(''); setMessage('Payment deadline extended to ' + date(ms) + '.'); setRevision(n => n + 1);
  }
  function beginTerms() {
    if (!details) return;
    setTermsDiscount(String(details.price.discountBps / 100));
    setTermsSchedule(details.price.paymentSchedule === 'half-yearly' ? 'half-yearly' : 'yearly');
    setFirstDeadline(''); setSecondDeadline(''); setQuote(null); setTermsFeedback(''); setTermsEditing(true);
  }
  function termsInput(mode: 'preview' | 'save') {
    if (!details) throw Error('Refresh the subscription first.');
    const discountBps = Math.round(Number(termsDiscount) * 100);
    if (!/^\d+(\.\d{1,2})?$/.test(termsDiscount.trim()) || discountBps < 0 || discountBps > 10000)
      throw Error('Enter a discount from 0 to 100, with up to two decimal places.');
    const deadline = (raw: string) => {
      if (!raw) return null;
      const ms = Date.parse(raw + 'T23:59:59.999+05:30');
      if (!Number.isFinite(ms)) throw Error('Enter a valid payment deadline.');
      return ms;
    };
    return { communityId, contractStartsAtMs: details.contractStartsAtMs, discountBps, paymentSchedule: termsSchedule,
      deadlines: termsSchedule === 'yearly' ? [deadline(firstDeadline)] : [deadline(firstDeadline), deadline(secondDeadline)],
      mode, ...(mode === 'save' ? { quoteToken: quote?.quoteToken } : {}) };
  }
  async function previewTerms() {
    setQuote(null); setTermsFeedback('');
    try { setQuote(await call<TermsQuote>('editCommercialSubscriptionTerms', termsInput('preview'))); }
    catch (e) { setTermsFeedback(e instanceof Error ? e.message : 'Preview failed.'); }
  }
  async function saveTerms() {
    if (!quote || !window.confirm('Update the current subscription financial terms for this community?')) return;
    setTermsFeedback('');
    try {
      const result = await call<{saved: boolean}>('editCommercialSubscriptionTerms', termsInput('save'));
      if (result.saved !== true) throw Error('Save could not be confirmed.');
      setMessage('Current subscription terms updated.'); setRevision(n => n + 1);
    } catch(e) { setQuote(null); setTermsFeedback(e instanceof Error ? e.message : 'Save failed.'); }
  }

  const commercial = subscription?.schemaVersion === 2;
  const outstanding = details?.obligations.reduce((sum, item) => sum + item.outstandingMinor, 0) ?? 0;
  const renewalPrepared = details?.renewal?.state === 'prepared';
  const expired = !!details && Date.now() >= details.contractEndsAtMs;
  const paidPlan = commercial && subscription?.planId !== 'promotional';
  const unavailable = loading || detailsLoading ? 'Loading…' : 'Unavailable';
  return (
    <section className="commercial-subscription-panel community-subscription-panel">
      <div className="community-subscription-overview">
        <div className="commercial-subscription-heading">
          <h2>Subscription overview</h2>
          <button type="button" disabled={busy || loading || detailsLoading} onClick={() => setRevision((n) => n + 1)}>
            Refresh subscription
          </button>
        </div>
        <dl className="community-subscription-metrics">
          <div>
            <dt>Subscription</dt>
            <dd>{loading ? 'Loading…' : (subscription?.planName ?? (error ? 'Unavailable' : 'Not assigned'))}</dd>
            {!loading && subscription && (
              <span className={'pill ' + subscription.status.toLowerCase()}>{subscription.status}</span>
            )}
          </div>
          <div>
            <dt>Contract expiry</dt>
            <dd>
              {loading
                ? 'Loading…'
                : subscription
                  ? date(commercial ? subscription.contractEndsAtMs : subscription.endsAtMs)
                  : '—'}
            </dd>
          </div>
          <div>
            <dt>Contract value</dt>
            <dd>{loading ? 'Loading…' : details ? money(details.price.totalMinor) : commercial ? unavailable : '—'}</dd>
          </div>
          <div>
            <dt>Outstanding</dt>
            <dd className={details && outstanding > 0 ? 'community-outstanding' : undefined}>
              {loading ? 'Loading…' : details ? money(outstanding) : commercial ? unavailable : '—'}
            </dd>
          </div>
        </dl>
      </div>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {navigation}
      <div className="card community-tab-content">
        {tab === 'overview' ? (
          overview
        ) : loading ? (
          <p role="status">Loading subscription…</p>
        ) : (
          <>
            {tab === 'subscription' && (
              <>
                <h2>Subscription</h2>
                {subscription && (
                  <div className="commercial-subscription-summary">
                    <dl className="commercial-subscription-facts">
                      <div>
                        <dt>Started</dt>
                        <dd>{date(subscription.startsAtMs)}</dd>
                      </div>
                      <div>
                        <dt>{commercial ? 'Contract ends' : 'Ends'}</dt>
                        <dd>{date(commercial ? subscription.contractEndsAtMs : subscription.endsAtMs)}</dd>
                      </div>
                    </dl>
                  </div>
                )}
                {subscription && !commercial && <p>Legacy subscription. Commercial migration is not enabled.</p>}
                {!subscription && !error && (
                  <>
                    <p>No subscription assigned.</p>
                    <button disabled={busy} onClick={beginEdit}>
                      Assign subscription
                    </button>
                  </>
                )}
                {commercial && subscription?.planId === 'promotional' && (
                  <PromotionalConversionSettings key={communityId + '/' + revision} communityId={communityId} />
                )}
                {paidPlan && (
                  <>
                    {detailsLoading && <p role="status">Loading subscription terms…</p>}
                    {details && (
                      <>
                        <dl className="commercial-subscription-limits">
                          <div>
                            <dt>Annual price</dt>
                            <dd>{money(details.price.annualPriceMinor)}</dd>
                          </div>
                          <div>
                            <dt>Discount</dt>
                            <dd>
                              {details.price.discountBps / 100}% ({money(details.price.discountMinor)})
                            </dd>
                          </div>
                          <div>
                            <dt>Surcharge</dt>
                            <dd>{money(details.price.surchargeMinor)}</dd>
                          </div>
                          <div>
                            <dt>Payment schedule</dt>
                            <dd>
                              {details.price.paymentSchedule === 'yearly'
                                ? 'Yearly'
                                : details.price.paymentSchedule === 'half-yearly'
                                  ? 'Half-yearly'
                                  : details.price.paymentSchedule}
                            </dd>
                          </div>
                        </dl>
                        {!expired && details.status === 'active' && !renewalPrepared && (
                          <button
                            type="button"
                            disabled={
                              busy || detailsLoading || details.obligations.some((item) => item.verifiedPaidMinor > 0)
                            }
                            onClick={beginTerms}
                          >
                            Edit subscription terms
                          </button>
                        )}
                        {renewalPrepared && !expired && <p>Cancel the prepared renewal before editing current terms.</p>}
                        {termsEditing && (
                          <div className="commercial-subscription-editor">
                            <h4>Edit current subscription terms</h4>
                            <p>
                              Annual price, plan, contract dates and capacity stay unchanged. Existing payment records or
                              sent reminders block editing. Deadlines cannot be shortened.
                            </p>
                            <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
                              <label>
                                Discount (%)
                                <input
                                  inputMode="decimal"
                                  value={termsDiscount}
                                  onChange={(e) => {
                                    setTermsDiscount(e.target.value);
                                    setQuote(null);
                                    setTermsFeedback('');
                                  }}
                                />
                              </label>
                              <label>
                                Payment schedule
                                <select
                                  value={termsSchedule}
                                  onChange={(e) => {
                                    setTermsSchedule(e.target.value as typeof termsSchedule);
                                    setQuote(null);
                                    setTermsFeedback('');
                                  }}
                                >
                                  <option value="yearly">Yearly</option>
                                  <option value="half-yearly">Half-yearly</option>
                                </select>
                              </label>
                              <label>
                                Installment 1 deadline (India time)
                                <input
                                  type="date"
                                  value={firstDeadline}
                                  onChange={(e) => {
                                    setFirstDeadline(e.target.value);
                                    setQuote(null);
                                    setTermsFeedback('');
                                  }}
                                />
                              </label>
                              {termsSchedule === 'half-yearly' && (
                                <label>
                                  Installment 2 deadline (India time)
                                  <input
                                    type="date"
                                    value={secondDeadline}
                                    onChange={(e) => {
                                      setSecondDeadline(e.target.value);
                                      setQuote(null);
                                      setTermsFeedback('');
                                    }}
                                  />
                                </label>
                              )}
                              <p>
                                Leave a deadline blank to retain the existing or standard installment deadline. Enter a
                                future deadline if the installment has a positive balance and its original deadline has
                                passed.
                              </p>
                            </fieldset>
                            <div className="button-row">
                              <button type="button" disabled={busy} onClick={() => void run(previewTerms)}>
                                Preview revised terms
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setTermsEditing(false);
                                  setQuote(null);
                                }}
                              >
                                Cancel edit
                              </button>
                            </div>
                            {quote && (
                              <>
                                <h4>Revised contract preview</h4>
                                <p>
                                  Annual price: {money(quote.price.annualPriceMinor)} · Discount:{' '}
                                  {money(quote.price.discountMinor)} · Surcharge: {money(quote.price.surchargeMinor)}
                                </p>
                                <p>
                                  Total: <strong>{money(quote.price.totalMinor)}</strong>
                                </p>
                                <dl className="commercial-subscription-limits">
                                  {quote.obligations.map((item) => (
                                    <div key={item.installment}>
                                      <dt>Installment {item.installment}</dt>
                                      <dd>
                                        {money(item.amountMinor)} · Due{' '}
                                        {date(item.extendedDueAtMs ?? item.originalDueAtMs)}
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                                <button
                                  type="button"
                                  className="primary"
                                  disabled={busy}
                                  onClick={() => void run(saveTerms)}
                                >
                                  Save revised terms
                                </button>
                              </>
                            )}
                            {termsFeedback && (
                              <p role="alert" style={{ color: '#b91c1c' }}>
                                {termsFeedback}
                              </p>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {tab === 'capacity' && (
              <>
                {commercial && subscription ? (
                  <>
                    <div className="commercial-subscription-heading">
                      <h4>Capacity limits</h4>
                      <button disabled={busy} onClick={beginEdit}>
                        Edit capacity limits
                      </button>
                    </div>
                    <dl className="commercial-subscription-limits">
                      {Object.entries(capacities).map(([key, label]) => (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd>
                            {Object.prototype.hasOwnProperty.call(subscription.limits, key)
                              ? String(subscription.limits[key] ?? 'Unlimited')
                              : 'Not available'}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <dl className="commercial-subscription-limits">
                      <div>
                        <dt>New bills</dt>
                        <dd>{subscription.features.newBillGeneration ? 'Enabled' : 'Restricted'}</dd>
                      </div>
                      <div>
                        <dt>Paid bookings</dt>
                        <dd>{subscription.features.paidFacilityBooking ? 'Enabled' : 'Restricted'}</dd>
                      </div>
                    </dl>
                    <h4>Mobile app installations</h4>
                    <p>
                      Counts show active registered installations. Uninstalling an app alone does not release its device
                      slot.
                    </p>
                    <dl className="commercial-subscription-limits">
                      <div>
                        <dt>Admin app installations</dt>
                        <dd>
                          {deviceCounts
                            ? deviceCounts.admin.used + ' / ' + (deviceCounts.admin.limit ?? 'Unlimited')
                            : deviceCountsLoading
                              ? 'Loading'
                              : 'Unavailable'}
                        </dd>
                      </div>
                      <div>
                        <dt>Security app installations</dt>
                        <dd>
                          {deviceCounts
                            ? deviceCounts.security.used + ' / ' + (deviceCounts.security.limit ?? 'Unlimited')
                            : deviceCountsLoading
                              ? 'Loading'
                              : 'Unavailable'}
                        </dd>
                      </div>
                    </dl>
                    <div className="button-row">
                      <button disabled={busy} onClick={() => void run(() => loadDevices('admin'))}>
                        Manage Admin devices
                      </button>
                      <button disabled={busy} onClick={() => void run(() => loadDevices('security'))}>
                        Manage Security devices
                      </button>
                    </div>
                    {devices && (
                      <div className="commercial-subscription-editor">
                        <h4>{devices.role === 'admin' ? 'Admin' : 'Security'} app installations</h4>
                        <p>
                          Active: {devices.result.used} / {devices.result.limit ?? 'Unlimited'}
                        </p>
                        {devices.result.installations.length === 0 && <p>No registered installations.</p>}
                        {devices.result.installations.map((d) => {
                          const deviceStatus = d.status ?? (d.revoked ? 'Revoked' : 'Active');
                          return (
                            <div className="commercial-subscription-device" key={d.installationKey}>
                              <p>
                                {d.platform || 'Platform unavailable'} · Registered {dateTime(d.registeredAtMs)} · Last
                                login {dateTime(d.lastActiveAtMs)} · Status: {deviceStatus} · Ref{' '}
                                {d.installationKey.slice(-6)}
                              </p>
                              {deviceStatus !== 'Revoked' && (
                                <button
                                  disabled={busy}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        'Revoke this installation? Its slot will be freed. The device will be denied at its next backend authorization check.',
                                      )
                                    )
                                      void run(async () => {
                                        await call('revokeMobileInstallation', {
                                          communityId,
                                          role: devices.role,
                                          installationKey: d.installationKey,
                                        });
                                        await loadDevices(devices.role);
                                        setMessage('Installation revoked. Its slot is available for another device.');
                                      });
                                  }}
                                >
                                  Revoke installation
                                </button>
                              )}
                            </div>
                          );
                        })}
                        <button disabled={busy} onClick={() => setDevices(null)}>
                          Close device list
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <p>Capacity and device management require a commercial subscription.</p>
                )}
              </>
            )}
            {tab === 'payments' && (
              <>
                {paidPlan ? (
                  <>
                    <h4>Subscription payments</h4>
                    {detailsLoading && <p role="status">Loading payment details…</p>}
                    {details && (
                      <>
                        <p>
                          Total contract amount: <strong>{money(details.price.totalMinor)}</strong> · Outstanding:{' '}
                          <strong>{money(outstanding)}</strong>
                        </p>
                        <dl className="commercial-subscription-limits">
                          {details.obligations.map((item) => (
                            <div key={item.installment}>
                              <dt>
                                {details.price.paymentSchedule === 'yearly'
                                  ? 'Annual payment'
                                  : item.installment === 1
                                    ? 'First half-yearly payment'
                                    : 'Second half-yearly payment'}{' '}
                                · {item.paymentStatus.replaceAll('_', ' ')}
                              </dt>
                              <dd>
                                {money(item.verifiedPaidMinor)} paid / {money(item.amountMinor)} ·{' '}
                                {money(item.outstandingMinor)} due · Due {date(item.dueAtMs)}
                              </dd>
                              {item.outstandingMinor > 0 && !expired && details.status === 'active' && (
                                <button
                                  type="button"
                                  disabled={busy || detailsLoading}
                                  onClick={() => beginDeadline(item)}
                                >
                                  Extend payment deadline
                                </button>
                              )}
                            </div>
                          ))}
                        </dl>
                        {deadlineEditing && (
                          <div className="commercial-subscription-editor">
                            <h4>Extend payment deadline</h4>
                            <p>
                              Current deadline:{' '}
                              {date(details.obligations.find((o) => o.installment === Number(installment))?.dueAtMs)}. The
                              subscription expiry, assigned schedule and payment amounts will not change.
                            </p>
                            <label>
                              New payment deadline (India time)
                              <input
                                type="date"
                                value={newDeadline}
                                disabled={busy}
                                onChange={(e) => setNewDeadline(e.target.value)}
                              />
                            </label>
                            <div className="button-row">
                              <button
                                type="button"
                                className="primary"
                                disabled={busy || !newDeadline}
                                onClick={() => void run(extendDeadline)}
                              >
                                Save deadline extension
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setDeadlineEditing(false);
                                  setNewDeadline('');
                                }}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                        {details.obligations.some((item) => item.outstandingMinor > 0) && (
                          <p>
                            Community Admin payment submissions are reviewed by a Super Admin before the balance changes.
                          </p>
                        )}
                        {details.obligations.every((item) => item.outstandingMinor === 0) && (
                          <p>All current contract installments are paid.</p>
                        )}
                      </>
                    )}{' '}
                  </>
                ) : (
                  <p>No paid commercial subscription is assigned.</p>
                )}
                <SubscriptionPaymentReview
                  communityId={communityId}
                  onReviewed={commercial ? () => void run(refreshDetails) : undefined}
                />
              </>
            )}
            {tab === 'renewal' && (
              <>
                {paidPlan ? (
                  details ? (
                    <SubscriptionRenewalSettings
                      key={communityId + '/' + details.contractStartsAtMs}
                      communityId={communityId}
                      contractStartsAtMs={details.contractStartsAtMs}
                      contractEndsAtMs={details.contractEndsAtMs}
                      disabled={busy || detailsLoading}
                      onChanged={() => void run(refreshDetails)}
                      onActivated={() => {
                        setMessage('Renewal activated.');
                        setRevision((n) => n + 1);
                      }}
                    />
                  ) : (
                    <p role="status">
                      {detailsLoading ? 'Loading renewal details…' : 'Renewal details are unavailable.'}
                    </p>
                  )
                ) : (
                  <p>Renewal is available for paid commercial subscriptions.</p>
                )}
              </>
            )}
            {editing && (commercial ? tab === 'capacity' : tab === 'subscription') && (
              <>
                <div className="commercial-subscription-editor">
                  {!commercial && (
                    <>
                      <label>
                        Plan{' '}
                        <select
                          value={plan}
                          disabled={busy}
                          onChange={(e) => {
                            setPlan(e.target.value);
                            setAssignmentQuote(null);
                          }}
                        >
                          <option value="promotional">Promotional</option>
                          <option value="essential">Essential</option>
                          <option value="premium">Premium</option>
                        </select>
                      </label>
                      {plan !== 'promotional' && (
                        <>
                          <label>
                            Payment schedule{' '}
                            <select
                              value={schedule}
                              disabled={busy}
                              onChange={(e) => {
                                setSchedule(e.target.value);
                                setAssignmentQuote(null);
                              }}
                            >
                              <option value="yearly">Yearly</option>
                              <option value="half-yearly">Half-yearly</option>
                            </select>
                          </label>
                          <label>
                            Discount (%)
                            <input
                              value={discount}
                              disabled={busy}
                              inputMode="decimal"
                              onChange={(e) => {
                                setDiscount(e.target.value);
                                setAssignmentQuote(null);
                              }}
                            />
                          </label>
                        </>
                      )}
                      <label>
                        Contract start (India time)
                        <input
                          type="date"
                          min={indiaToday()}
                          value={assignmentStart}
                          disabled={busy}
                          onChange={(e) => {
                            setAssignmentStart(e.target.value);
                            setAssignmentQuote(null);
                          }}
                        />
                      </label>
                      <p>
                        {plan === 'promotional'
                          ? 'Free Essential access, no fixed expiry or subscription payments.'
                          : 'Pricing is retrieved from central Subscription Pricing. The initial payment is due at contract start; overdue balances restrict new bills and paid bookings.'}
                      </p>
                    </>
                  )}
                  <p>
                    Blank uses plan default. Enter a whole number or unlimited. Lower limits do not delete existing
                    records.
                  </p>
                  <div className="commercial-subscription-inputs">
                    {Object.entries(capacities).map(([key, label]) => (
                      <label key={key}>
                        {label}
                        <input
                          value={values[key] ?? ''}
                          disabled={busy}
                          onChange={(e) => {
                            setValues((v) => ({ ...v, [key]: e.target.value }));
                            setAssignmentQuote(null);
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  {!commercial && assignmentQuote && (
                    <>
                      <h4>Assignment preview</h4>
                      <dl className="commercial-subscription-limits">
                        <div>
                          <dt>Contract start</dt>
                          <dd>{date(assignmentQuote.startsAtMs)}</dd>
                        </div>
                        <div>
                          <dt>Contract end</dt>
                          <dd>{date(assignmentQuote.endsAtMs)}</dd>
                        </div>
                        <div>
                          <dt>Standard annual price</dt>
                          <dd>{money(assignmentQuote.price.annualPriceMinor)}</dd>
                        </div>
                        <div>
                          <dt>Discount</dt>
                          <dd>{money(assignmentQuote.price.discountMinor)}</dd>
                        </div>
                        <div>
                          <dt>Surcharge</dt>
                          <dd>{money(assignmentQuote.price.surchargeMinor)}</dd>
                        </div>
                        <div>
                          <dt>Total</dt>
                          <dd>{money(assignmentQuote.price.totalMinor)}</dd>
                        </div>
                        {assignmentQuote.obligations.map((o) => (
                          <div key={o.installment}>
                            <dt>
                              {schedule === 'yearly'
                                ? 'Annual payment'
                                : o.installment === 1
                                  ? 'First half-yearly payment'
                                  : 'Second half-yearly payment'}
                            </dt>
                            <dd>
                              {money(o.amountMinor)} · Due {date(o.originalDueAtMs)}
                            </dd>
                          </div>
                        ))}
                        {Object.entries(capacities).map(([key, label]) => (
                          <div key={key}>
                            <dt>{label}</dt>
                            <dd>{assignmentQuote.limits[key] ?? 'Unlimited'}</dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  )}
                  <div className="button-row">
                    {!commercial && (
                      <button disabled={busy} onClick={() => void run(previewAssignment)}>
                        Preview assignment
                      </button>
                    )}
                    <button
                      className="primary"
                      disabled={busy || (!commercial && !assignmentQuote)}
                      onClick={() => void run(save)}
                    >
                      {commercial ? 'Save limits' : 'Confirm assignment'}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => {
                        setEditing(false);
                        setAssignmentQuote(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
