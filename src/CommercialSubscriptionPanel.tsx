import { useEffect, useState } from 'react';
import { call } from './firebase';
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
type Device = { installationKey: string; platform: string; registeredBy: string; registeredAtMs: number | null; revoked: boolean };
type DeviceList = { used: number; limit: number | null; installations: Device[] };
type Subscription = CommunityEntitlement & { contractEndsAtMs?: number | null };
const date = (ms?: number | null) => ms == null ? 'No fixed date' : new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });

export function CommercialSubscriptionPanel({ communityId }: { communityId: string }) {
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [plan, setPlan] = useState('essential');
  const [schedule, setSchedule] = useState('yearly');
  const [discount, setDiscount] = useState('0');
  const [values, setValues] = useState<Record<string, string>>({});
  const [devices, setDevices] = useState<{ role: string; result: DeviceList } | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setEditing(false);
    setDevices(null);
    void call<Subscription | null>('getCommunitySubscription', { communityId })
      .then(result => { if (active) setSubscription(result); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to load subscription.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [communityId, revision]);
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
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 0) throw Error('Invalid capacity: ' + capacities[key as keyof typeof capacities]);
        overrides[key] = value;
      }
    }
    if (subscription?.schemaVersion === 2) {
      await call('updateCommercialCapacity', { communityId, capacityOverrides: overrides });
    } else {
      const percent = Number(discount);
      if (plan !== 'promotional' && (!/^\d+(\.\d{1,2})?$/.test(discount.trim()) || percent < 0 || percent > 100)) throw Error('Enter a discount from 0 to 100, up to two decimal places.');
      await call('assignCommercialSubscription', { communityId, planId: plan, startsAtMs: Date.now(), capacityOverrides: overrides, discountBps: plan === 'promotional' ? 0 : Math.round(percent * 100), paymentSchedule: plan === 'promotional' ? 'none' : schedule });
    }
    setMessage('Subscription updated.');
    setRevision(n => n + 1);
  }
  async function loadDevices(role: string) {
    const result = await call<DeviceList>('listMobileInstallations', { communityId, role });
    setDevices({ role, result });
  }
  if (loading) return <section><h3>Subscription</h3><p>Loading…</p></section>;
  const commercial = subscription?.schemaVersion === 2;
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
      <h4>Mobile installations</h4>
      <div className="button-row">
        <button disabled={busy} onClick={() => void run(() => loadDevices('admin'))}>Manage Admin Mobile installations</button>
        <button disabled={busy} onClick={() => void run(() => loadDevices('security'))}>Manage Security Mobile installations</button>
      </div>
    </>}
    {!subscription && !error && <><p>No subscription assigned. Commercial activation is currently disabled.</p><button disabled={busy} onClick={beginEdit}>Prepare commercial allocation</button></>}
    {editing && <div className="commercial-subscription-editor">
      {!commercial && <>
        <label>Plan <select value={plan} onChange={e => setPlan(e.target.value)}><option value="promotional">Promotional</option><option value="essential">Essential</option><option value="premium">Premium</option></select></label>
        {plan !== 'promotional' && <><label>Payment schedule <select value={schedule} onChange={e => setSchedule(e.target.value)}><option value="yearly">Yearly</option><option value="half-yearly">Half-yearly</option></select></label><label>Discount (%) <input value={discount} onChange={e => setDiscount(e.target.value)} /></label></>}
      </>}
      <p>Blank uses plan default. Enter a whole number or unlimited. Lower limits do not delete existing records.</p>
      <div className="commercial-subscription-inputs">{Object.entries(capacities).map(([key, label]) => <label key={key}>{label}<input value={values[key] ?? ''} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} /></label>)}</div>
      <div className="button-row"><button className="primary" disabled={busy} onClick={() => void run(save)}>{commercial ? 'Save limits' : 'Submit allocation'}</button>
      <button disabled={busy} onClick={() => setEditing(false)}>Cancel</button></div>
    </div>}
    {devices && <div className="commercial-subscription-editor">
      <h4>{devices.role === 'admin' ? 'Admin' : 'Security'} Mobile installations</h4>
      <p>Used: {devices.result.used} / {devices.result.limit ?? 'Unlimited'}</p>
      {devices.result.installations.length === 0 && <p>No registered installations.</p>}
      {devices.result.installations.map(d => <div className="commercial-subscription-device" key={d.installationKey}>
        <p>{d.platform} — {d.revoked ? 'Revoked' : 'Active'} · {date(d.registeredAtMs)} · {d.registeredBy}</p>
        <small style={{ overflowWrap: 'anywhere' }}>{d.installationKey}</small>
        {!d.revoked && <button disabled={busy} onClick={() => {
          if (window.confirm('Revoke this installation? It will be denied at its next authorization check.')) void run(async () => {
            await call('revokeMobileInstallation', { communityId, role: devices.role, installationKey: d.installationKey });
            await loadDevices(devices.role);
            setMessage('Installation revoked.');
          });
        }}>Revoke</button>}
      </div>)}
      <button disabled={busy} onClick={() => setDevices(null)}>Close device list</button>
    </div>}
  </section>;
}
