import { useEffect, useState, type FormEvent } from 'react';
import { call } from './firebase';
import { SubscriptionPaymentSettings } from './SubscriptionPaymentSettings';\nimport { SubscriptionPaymentReview } from './SubscriptionPaymentReview';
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
type CommercialDetails = {
  communityId: string; planId: string; status: string; contractStartsAtMs: number; contractEndsAtMs: number;
  price: { totalMinor: number; discountBps: number; paymentSchedule: string };
  obligations: Obligation[];
  renewal: null | { state: string; discountBps: number; paymentSchedule: string; contract: { startsAtMs: number; endsAtMs: number; price: { totalMinor: number } } | null };
};
type Subscription = CommunityEntitlement & { contractEndsAtMs?: number | null };
type DeviceCounts = { admin: DeviceList; security: DeviceList };
const date = (ms?: number | null) => ms == null ? 'No fixed date' : new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
const dateTime = (ms?: number | null) => ms == null ? 'Not recorded' : new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const money = (minor: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
const todayIndia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
function rupeesToMinor(raw: string): number {
  const value = raw.trim();
  if (!/^\\d+(\\.\\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ''] = value.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : NaN;
}

export function CommercialSubscriptionPanel({ communityId }: { communityId: string }) {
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
  const [values, setValues] = useState<Record<string, string>>({});
  const [devices, setDevices] = useState<{ role: 'admin' | 'security'; result: DeviceList } | null>(null);
  const [installment, setInstallment] = useState('1');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIndia());
  const [paymentMethod, setPaymentMethod] = useState<'upi' | 'bank_transfer' | 'cash'>('upi');
  const [paymentReference, setPaymentReference] = useState('');
  const [renewalDiscount, setRenewalDiscount] = useState('0');
  const [renewalSchedule, setRenewalSchedule] = useState<'yearly' | 'half-yearly'>('yearly');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setEditing(false);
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
        if (result.renewal) {
          setRenewalDiscount(String(result.renewal.discountBps / 100));
          setRenewalSchedule(result.renewal.paymentSchedule === 'half-yearly' ? 'half-yearly' : 'yearly');
        } else {
          setRenewalDiscount(String(result.price.discountBps / 100));
          setRenewalSchedule(result.price.paymentSchedule === 'half-yearly' ? 'half-yearly' : 'yearly');
        }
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
    setValues(Object.fromEntries(Object.keys(capacities).map(key => [key,
      subscription && Object.prototype.hasOwnProperty.call(subscription.limits, key)
        ? String(subscription.limits[key] ?? 'unlimited') : ''])));
    setEditing(true);
  }
  async function save() {
    const overrides: Record<string, number | null> = {};
    for (const key of Object.keys(capacities)) {
      const raw = (values[key] ?? '').trim().toLowerCase();
      if (!raw) continue;
      if (raw === 'unlimited') overrides[key] = null;
      else {
        const value = Number(raw);
        if (!/^\\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 0) throw Error('Invalid capacity: ' + capacities[key as keyof typeof capacities]);
        overrides[key] = value;
      }
    }
    if (subscription?.schemaVersion === 2) {
      await call('updateCommercialCapacity', { communityId, capacityOverrides: overrides });
    } else {
      const percent = Number(discount);
      if (plan !== 'promotional' && (!/^\\d+(\\.\\d{1,2})?$/.test(discount.trim()) || percent < 0 || percent > 100)) throw Error('Enter a discount from 0 to 100, up to two decimal places.');
      await call('assignCommercialSubscription', { communityId, planId: plan, startsAtMs: Date.now(), capacityOverrides: overrides, discountBps: plan === 'promotional' ? 0 : Math.round(percent * 100), paymentSchedule: plan === 'promotional' ? 'none' : schedule });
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
    const result = await call<CommercialDetails>('getCommercialSubscriptionDetails', { communityId });
    setDetails(result);
  }
import { useEffect, useState, type FormEvent } from 'react';
import { call } from './firebase';
import { SubscriptionPaymentSettings } from './SubscriptionPaymentSettings';\nimport { SubscriptionPaymentReview } from './SubscriptionPaymentReview';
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
type CommercialDetails = {
  communityId: string; planId: string; status: string; contractStartsAtMs: number; contractEndsAtMs: number;
  price: { totalMinor: number; discountBps: number; paymentSchedule: string };
  obligations: Obligation[];
  renewal: null | { state: string; discountBps: number; paymentSchedule: string; contract: { startsAtMs: number; endsAtMs: number; price: { totalMinor: number } } | null };
};
type Subscription = CommunityEntitlement & { contractEndsAtMs?: number | null };
type DeviceCounts = { admin: DeviceList; security: DeviceList };
const date = (ms?: number | null) => ms == null ? 'No fixed date' : new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
const dateTime = (ms?: number | null) => ms == null ? 'Not recorded' : new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const money = (minor: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
const todayIndia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
function rupeesToMinor(raw: string): number {
  const value = raw.trim();
  if (!/^\\d+(\\.\\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ''] = value.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : NaN;
}

export function CommercialSubscriptionPanel({ communityId }: { communityId: string }) {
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
  const [values, setValues] = useState<Record<string, string>>({});
  const [devices, setDevices] = useState<{ role: 'admin' | 'security'; result: DeviceList } | null>(null);
  const [installment, setInstallment] = useState('1');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIndia());
  const [paymentMethod, setPaymentMethod] = useState<'upi' | 'bank_transfer' | 'cash'>('upi');
  const [paymentReference, setPaymentReference] = useState('');
  const [renewalDiscount, setRenewalDiscount] = useState('0');
  const [renewalSchedule, setRenewalSchedule] = useState<'yearly' | 'half-yearly'>('yearly');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setEditing(false);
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
        if (result.renewal) {
          setRenewalDiscount(String(result.renewal.discountBps / 100));
          setRenewalSchedule(result.renewal.paymentSchedule === 'half-yearly' ? 'half-yearly' : 'yearly');
        } else {
          setRenewalDiscount(String(result.price.discountBps / 100));
          setRenewalSchedule(result.price.paymentSchedule === 'half-yearly' ? 'half-yearly' : 'yearly');
        }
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
    setValues(Object.fromEntries(Object.keys(capacities).map(key => [key,
      subscription && Object.prototype.hasOwnProperty.call(subscription.limits, key)
        ? String(subscription.limits[key] ?? 'unlimited') : ''])));
    setEditing(true);
  }
  async function save() {
    const overrides: Record<string, number | null> = {};
    for (const key of Object.keys(capacities)) {
      const raw = (values[key] ?? '').trim().toLowerCase();
      if (!raw) continue;
      if (raw === 'unlimited') overrides[key] = null;
      else {
        const value = Number(raw);
        if (!/^\\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 0) throw Error('Invalid capacity: ' + capacities[key as keyof typeof capacities]);
        overrides[key] = value;
      }
    }
    if (subscription?.schemaVersion === 2) {
      await call('updateCommercialCapacity', { communityId, capacityOverrides: overrides });
    } else {
      const percent = Number(discount);
      if (plan !== 'promotional' && (!/^\\d+(\\.\\d{1,2})?$/.test(discount.trim()) || percent < 0 || percent > 100)) throw Error('Enter a discount from 0 to 100, up to two decimal places.');
      await call('assignCommercialSubscription', { communityId, planId: plan, startsAtMs: Date.now(), capacityOverrides: overrides, discountBps: plan === 'promotional' ? 0 : Math.round(percent * 100), paymentSchedule: plan === 'promotional' ? 'none' : schedule });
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
    const result = await call<CommercialDetails>('getCommercialSubscriptionDetails', { communityId });
    setDetails(result);
  }
  async function recordPayment(event: FormEvent) {
    event.preventDefault();
    if (!details) return;
    const amountMinor = rupeesToMinor(paymentAmount);
    const selected = details.obligations.find(item => item.installment === Number(installment));
    const paidAtMs = Date.parse(paymentDate + 'T00:00:00+05:30');
    if (!selected || !Number.isSafeInteger(amountMinor) || amountMinor <= 0 || amountMinor > selected.outstandingMinor) throw Error('Enter a valid payment amount within the outstanding balance.');
    if (!Number.isFinite(paidAtMs) || paidAtMs > Date.now()) throw Error('Select a valid payment date that is not in the future.');
    if (!paymentReference.trim()) throw Error('Enter the payment reference or cash receipt number.');
    await call('recordCommercialSubscriptionPayment', {
      communityId, contractStartsAtMs: details.contractStartsAtMs, installment: Number(installment),
      amountMinor, paidAtMs, method: paymentMethod, reference: paymentReference.trim(),
    });
    setPaymentAmount('');
    setPaymentReference('');
    await refreshDetails();
    setMessage('Subscription payment recorded and verified.');
  }
  async function renew(event: FormEvent) {
    event.preventDefault();
    if (!details) return;
    const percent = Number(renewalDiscount);
    if (!/^\\d+(\\.\\d{1,2})?$/.test(renewalDiscount.trim()) || percent < 0 || percent > 100) throw Error('Enter a renewal discount from 0 to 100.');
    if (details.obligations.some(item => item.outstandingMinor > 0)) throw Error('Settle all current contract obligations before renewal.');
    await call('renewCommercialSubscription', {
      communityId, contractStartsAtMs: details.contractStartsAtMs,
      discountBps: Math.round(percent * 100), paymentSchedule: renewalSchedule,
    });
    setRevision(n => n + 1);
    setMessage(Date.now() < details.contractEndsAtMs ? 'Renewal prepared. It will activate when the current contract expires.' : 'Renewal activated.');
  }

  if (loading) return <section><h3>Subscription</h3><p>Loading…</p></section>;
  const commercial = subscription?.schemaVersion === 2;
  const outstanding = details?.obligations.reduce((sum, item) => sum + item.outstandingMinor, 0) ?? 0;
  const renewalReady = !!details && details.obligations.every(item => item.outstandingMinor === 0);
  const renewalPrepared = details?.renewal?.state === 'prepared';
  const expired = !!details && Date.now() >= details.contractEndsAtMs;
  return <section className="commercial-subscription-panel">
    <div className="commercial-subscription-heading">
      <h3>Subscription</h3>
      <button disabled={busy} onClick={() => setRevision(n => n + 1)}>Refresh subscription</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {subscription && <div className="commercial-subscription-summary">
      <div className="commercial-subscription-heading"><strong>{subscription.planName}</strong><span className={'pill ' + subscription.status.toLowerCase()}>{subscription.status}</span></div>
      <dl className="commercial-subscription-facts"><div><dt>Started</dt><dd>{date(subscription.startsAtMs)}</dd></div><div><dt>{commercial ? 'Contract ends' : 'Ends'}</dt><dd>{date(commercial ? subscription.contractEndsAtMs : subscription.endsAtMs)}</dd></div></dl>
    </div>}
    {subscription && !commercial && <p>Legacy subscription. Commercial migration is not enabled.</p>}
    {commercial && subscription && <>
      <div className="commercial-subscription-heading"><h4>Capacity limits</h4><button disabled={busy} onClick={beginEdit}>Edit capacity limits</button></div>
      <dl className="commercial-subscription-limits">{Object.entries(capacities).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{Object.prototype.hasOwnProperty.call(subscription.limits, key) ? String(subscription.limits[key] ?? 'Unlimited') : 'Not available'}</dd></div>)}</dl>
      <dl className="commercial-subscription-limits"><div><dt>New bills</dt><dd>{subscription.features.newBillGeneration ? 'Enabled' : 'Restricted'}</dd></div><div><dt>Paid bookings</dt><dd>{subscription.features.paidFacilityBooking ? 'Enabled' : 'Restricted'}</dd></div></dl>
      <h4>Mobile app installations</h4>
      <p>Counts show active registered installations. Uninstalling an app alone does not release its device slot.</p>
      <div className="commercial-subscription-limits">
        <div><dt>Admin app installations</dt><dd>{deviceCounts ? deviceCounts.admin.used + ' / ' + (deviceCounts.admin.limit ?? 'Unlimited') : deviceCountsLoading ? 'Loading' : 'Unavailable'}</dd></div>
        <div><dt>Security app installations</dt><dd>{deviceCounts ? deviceCounts.security.used + ' / ' + (deviceCounts.security.limit ?? 'Unlimited') : deviceCountsLoading ? 'Loading' : 'Unavailable'}</dd></div>
      </div>
      <div className="button-row">
        <button disabled={busy} onClick={() => void run(() => loadDevices('admin'))}>Manage Admin devices</button>
        <button disabled={busy} onClick={() => void run(() => loadDevices('security'))}>Manage Security devices</button>
      </div>
      {details?.planId !== 'promotional' && <>
      <h4>Subscription payments</h4>
      {detailsLoading && <p role="status">Loading payment details…</p>}
      {details && <>
        <p>Total contract amount: <strong>{money(details.price.totalMinor)}</strong> · Outstanding: <strong>{money(outstanding)}</strong></p>
        <dl className="commercial-subscription-limits">
          {details.obligations.map(item => <div key={item.installment}>
            <dt>Installment {item.installment} · {item.paymentStatus.replaceAll('_', ' ')}</dt>
            <dd>{money(item.verifiedPaidMinor)} paid / {money(item.amountMinor)} · {money(item.outstandingMinor)} due · Due {date(item.dueAtMs)}</dd>
          </div>)}
        </dl>
        {details.obligations.some(item => item.outstandingMinor > 0) && <p>Community Admin payment submissions are reviewed by a Super Admin before the balance changes.</p>}\n        {details.obligations.every(item => item.outstandingMinor === 0) && <p>All current contract installments are paid.</p>}
        <h4>Renewal</h4>
        {renewalPrepared && <p>Renewal prepared for {date(details.renewal?.contract?.startsAtMs)}. {expired ? 'The current contract has expired; activate the prepared renewal below.' : 'It will become active at expiry.'}</p>}
        {!renewalReady && <p>Settle all outstanding installments before preparing or activating renewal.</p>}
        <form className="commercial-subscription-editor" onSubmit={event => void run(() => renew(event))}>
          <label>Renewal discount (%)<input required inputMode="decimal" value={renewalDiscount} disabled={!!renewalPrepared} onChange={e => setRenewalDiscount(e.target.value)} /></label>
          <label>Renewal payment schedule<select value={renewalSchedule} disabled={!!renewalPrepared} onChange={e => setRenewalSchedule(e.target.value as typeof renewalSchedule)}><option value="yearly">Yearly</option><option value="half-yearly">Half-yearly</option></select></label>
          <button className="primary" disabled={busy || detailsLoading || !renewalReady}>
            {renewalPrepared && expired ? 'Activate prepared renewal' : renewalPrepared ? 'Check renewal status' : 'Prepare renewal'}
          </button>
        </form>
      </>}
        </>}
    </>}
    {!subscription && !error && <><p>No subscription assigned. Commercial activation is currently disabled.</p><button disabled={busy} onClick={beginEdit}>Prepare commercial allocation</button></>}
    {editing && <div className="commercial-subscription-editor">
      {!commercial && <>
        <label>Plan <select value={plan} onChange={e => setPlan(e.target.value)}><option value="promotional">Promotional</option><option value="essential">Essential</option><option value="premium">Premium</option></select></label>
        {plan !== 'promotional' && <><label>Payment schedule <select value={schedule} onChange={e => setSchedule(e.target.value)}><option value="yearly">Yearly</option><option value="half-yearly">Half-yearly</option></select></label><label>Discount (%)<input value={discount} onChange={e => setDiscount(e.target.value)} /></label></>}
      </>}
      <p>Blank uses plan default. Enter a whole number or unlimited. Lower limits do not delete existing records.</p>
      <div className="commercial-subscription-inputs">{Object.entries(capacities).map(([key, label]) => <label key={key}>{label}<input value={values[key] ?? ''} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} /></label>)}</div>
      <div className="button-row"><button className="primary" disabled={busy} onClick={() => void run(save)}>{commercial ? 'Save limits' : 'Submit allocation'}</button>
      <button disabled={busy} onClick={() => setEditing(false)}>Cancel</button></div>
    </div>}
    {devices && <div className="commercial-subscription-editor">
      <h4>{devices.role === 'admin' ? 'Admin' : 'Security'} app installations</h4>
      <p>Active: {devices.result.used} / {devices.result.limit ?? 'Unlimited'}</p>
      {devices.result.installations.length === 0 && <p>No registered installations.</p>}
      {devices.result.installations.map(d => {
        const deviceStatus = d.status ?? (d.revoked ? 'Revoked' : 'Active');
        return <div className="commercial-subscription-device" key={d.installationKey}>
          <p>{d.platform || 'Platform unavailable'} · Registered {dateTime(d.registeredAtMs)} · Last login {dateTime(d.lastActiveAtMs)} · Status: {deviceStatus} · Ref {d.installationKey.slice(-6)}</p>
          {deviceStatus !== 'Revoked' && <button disabled={busy} onClick={() => {
            if (window.confirm('Revoke this installation? Its slot will be freed. The device will be denied at its next backend authorization check.')) void run(async () => {
              await call('revokeMobileInstallation', { communityId, role: devices.role, installationKey: d.installationKey });
              await loadDevices(devices.role);
              setMessage('Installation revoked. Its slot is available for another device.');
            });
          }}>Revoke installation</button>}
        </div>;
      })}
      <button disabled={busy} onClick={() => setDevices(null)}>Close device list</button>
    </div>}
    <SubscriptionPaymentReview communityId={communityId} />\n    <SubscriptionPaymentSettings communityId={communityId} />
  </section>;
}
