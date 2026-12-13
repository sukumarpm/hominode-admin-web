import { useEffect, useState, type FormEvent } from 'react';
import { Card } from './components';
import { call } from './firebase';

type Pricing = {
  annualPricesMinor: { essential: number; premium: number };
  halfYearlySurchargeBps: number;
  configured: boolean;
};
type Draft = { essential: string; premium: string; surcharge: string };
const money = (minor: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);

function minorUnits(raw: string): number {
  const value = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(result) ? result : NaN;
}
function installmentTotal(price: number, surcharge: number) {
  const total = BigInt(price) + (BigInt(price) * BigInt(surcharge) + 5000n) / 10000n;
  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : NaN;
}
function toDraft(pricing: Pricing): Draft {
  return {
    essential: String(pricing.annualPricesMinor.essential / 100),
    premium: String(pricing.annualPricesMinor.premium / 100),
    surcharge: String(pricing.halfYearlySurchargeBps / 100),
  };
}

export function SubscriptionPricingPage() {
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [draft, setDraft] = useState<Draft>({ essential: '', premium: '', surcharge: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    void call<Pricing>('getCommercialPricing')
      .then(result => {
        if (active) { setPricing(result); setDraft(toDraft(result)); }
      })
      .catch(() => { if (active) setError('Unable to load subscription pricing. Please refresh and try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  const essential = minorUnits(draft.essential);
  const premium = minorUnits(draft.premium);
  const surcharge = minorUnits(draft.surcharge);
  const valid = essential > 0 && premium > 0 && surcharge >= 0 && surcharge <= 10000 &&
    Number.isSafeInteger(installmentTotal(essential, surcharge)) &&
    Number.isSafeInteger(installmentTotal(premium, surcharge));
  const dirty = pricing !== null && (essential !== pricing.annualPricesMinor.essential ||
    premium !== pricing.annualPricesMinor.premium || surcharge !== pricing.halfYearlySurchargeBps);
  const busy = loading || saving;
  function refresh() {
    if (dirty && !window.confirm('Discard unsaved pricing changes?')) return;
    setLoading(true);
    setPricing(null);
    setError('');
    setMessage('');
    setRevision(n => n + 1);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!pricing || busy || !valid || (pricing.configured && !dirty)) return;
    if (!window.confirm('Save standard subscription pricing? Existing contracts will not change.')) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const result = await call<Pricing>('updateCommercialPricing', {
        annualPricesMinor: { essential, premium },
        halfYearlySurchargeBps: surcharge,
      });
      setPricing(result);
      setDraft(toDraft(result));
      setMessage('Subscription pricing saved.');
    } catch {
      setError('Unable to save subscription pricing. Please try again.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card title="Subscription Pricing">
      <p>Manage standard annual prices and the half-yearly surcharge. Existing contracts are not changed.</p>
      <p>Promotional: Free (₹0)</p>
      {loading && <p role="status">Loading pricing…</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {pricing && !loading && (
        <form onSubmit={save}>
          {!pricing.configured && <p>Default prices are not yet saved. Save pricing to initialize the configuration.</p>}
          <fieldset disabled={busy}>
            <label>Essential annual price (₹)
              <input inputMode="decimal" required value={draft.essential}
                onChange={e => setDraft(v => ({ ...v, essential: e.target.value }))} />
            </label>
            <label>Premium annual price (₹)
              <input inputMode="decimal" required value={draft.premium}
                onChange={e => setDraft(v => ({ ...v, premium: e.target.value }))} />
            </label>
            <label>Half-yearly surcharge (%)
              <input inputMode="decimal" required value={draft.surcharge}
                onChange={e => setDraft(v => ({ ...v, surcharge: e.target.value }))} />
            </label>
            {!valid && <p>Enter positive annual prices and a surcharge from 0 to 100%, with up to two decimal places.</p>}
            {valid && <>
              <h3>Payment preview (before discounts)</h3>
              <p>Monthly equivalents are informational only, not a payment schedule.</p>
              <div className="table-wrap" role="region" aria-label="Payment comparison" tabIndex={0}>
                <table style={{ minWidth: 420, fontSize: 14 }}>
                  <thead>
                    <tr>
                      <th scope="col">Payment details</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Essential</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Premium</th>
                    </tr>
                  </thead>
                  <tbody>
                    {([
                      ['Monthly equivalent', essential / 12, premium / 12],
                      ['Yearly payment', essential, premium],
                      ['Half-yearly — first installment', Math.ceil(installmentTotal(essential, surcharge) / 2), Math.ceil(installmentTotal(premium, surcharge) / 2)],
                      ['Half-yearly — second installment', Math.floor(installmentTotal(essential, surcharge) / 2), Math.floor(installmentTotal(premium, surcharge) / 2)],
                      ['Half-yearly total', installmentTotal(essential, surcharge), installmentTotal(premium, surcharge)],
                    ] as const).map(([label, essentialAmount, premiumAmount]) => (
                      <tr key={label}>
                        <th scope="row">{label}</th>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}><strong>{money(essentialAmount)}</strong></td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}><strong>{money(premiumAmount)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>}
            <button className="primary" type="submit" disabled={busy || !valid || (pricing.configured && !dirty)}>
              {saving ? 'Saving…' : 'Save pricing'}
            </button>
          </fieldset>
        </form>
      )}
      <button type="button" disabled={busy} onClick={refresh}>Refresh pricing</button>
    </Card>
  );
}
