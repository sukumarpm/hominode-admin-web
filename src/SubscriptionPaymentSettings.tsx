import { FormEvent, useEffect, useState } from 'react';
import { call } from './firebase';

type Config = {
  upi: { enabled: boolean; vpa: string; payeeName: string };
  bank: { enabled: boolean; accountHolderName: string; bankName: string; accountNumber: string; ifsc: string; branchName: string };
};

const empty: Config = {
  upi: { enabled: false, vpa: '', payeeName: '' },
  bank: { enabled: false, accountHolderName: '', bankName: '', accountNumber: '', ifsc: '', branchName: '' },
};

export function SubscriptionPaymentSettings({ communityId }: { communityId: string }) {
  const [config, setConfig] = useState<Config>(empty);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true); setLoaded(false); setError(''); setMessage('');
    void call<Partial<Config>>('getSubscriptionPaymentConfig', { communityId })
      .then(result => {
        if (!active) return;
        setLoaded(true);
        setConfig({
          upi: { ...empty.upi, ...(result.upi ?? {}) },
          bank: { ...empty.bank, ...(result.bank ?? {}) },
        });
      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Payment details could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [communityId]);

  function update<K extends keyof Config>(key: K, value: Partial<Config[K]>) {
    setError(''); setMessage('');
    setConfig(current => ({ ...current, [key]: { ...current[key], ...value } }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(''); setMessage('');
    if (!loaded || busy) return;
    if (config.upi.enabled && (!/^[A-Za-z0-9._-]{2,100}@[A-Za-z0-9.-]{2,50}$/.test(config.upi.vpa.trim()) || !config.upi.payeeName.trim())) {
      setError('Enter a valid UPI ID and payee name.'); return;
    }
    if (config.bank.enabled && (!config.bank.accountHolderName.trim() || !config.bank.bankName.trim() ||
        !/^[A-Z0-9]{6,40}$/.test(config.bank.accountNumber.trim()) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(config.bank.ifsc.trim()))) {
      setError('Enter valid bank account holder, bank, account number and IFSC details.'); return;
    }
    if (!config.upi.enabled && !config.bank.enabled &&
        !window.confirm('Neither payment method is enabled. Disable all Hominode subscription payment methods for every community?')) {
      setError('Select Enable UPI or Enable bank transfer before entering payment details, or explicitly confirm disabling both methods.'); return;
    }
    setBusy(true);
    try {
      const result = await call<{ saved: boolean }>('updateSubscriptionPaymentConfig', { config });
      if (result?.saved !== true) throw Error('Save could not be confirmed. Refresh and check the saved details.');
      setMessage('Subscription payment details saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payment details could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <section><h4>Subscription payment details</h4><p>Loading…</p></section>;
  return <section className="commercial-subscription-editor">
    <h4>Hominode subscription payment details</h4>
    <p>These Hominode receiving details are shown to Community Admins in the Admin app. They are not community bill-payment details.</p>
    <p>These settings apply to every community.</p>
    <form onSubmit={save} noValidate>
      <fieldset disabled={busy || !loaded} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <fieldset>
        <legend>UPI</legend>
        <label><input type="checkbox" checked={config.upi.enabled} onChange={e => update('upi', { enabled: e.target.checked })} /> Enable UPI</label>
        {!config.upi.enabled && <p role="status" style={{ color: '#a16207', fontWeight: 600 }}>Select Enable UPI to enter or edit UPI payment details.</p>}
        <label>UPI ID<input disabled={!config.upi.enabled} value={config.upi.vpa} onChange={e => update('upi', { vpa: e.target.value })} /></label>
        <label>Payee name<input disabled={!config.upi.enabled} value={config.upi.payeeName} onChange={e => update('upi', { payeeName: e.target.value })} /></label>
      </fieldset>
      <fieldset>
        <legend>Bank transfer</legend>
        <label><input type="checkbox" checked={config.bank.enabled} onChange={e => update('bank', { enabled: e.target.checked })} /> Enable bank transfer</label>
        {!config.bank.enabled && <p role="status" style={{ color: '#a16207', fontWeight: 600 }}>Select Enable bank transfer to enter or edit bank account details.</p>}
        <label>Account holder name<input disabled={!config.bank.enabled} value={config.bank.accountHolderName} onChange={e => update('bank', { accountHolderName: e.target.value })} /></label>
        <label>Bank name<input disabled={!config.bank.enabled} value={config.bank.bankName} onChange={e => update('bank', { bankName: e.target.value })} /></label>
        <label>Account number<input disabled={!config.bank.enabled} autoComplete="off" value={config.bank.accountNumber} onChange={e => update('bank', { accountNumber: e.target.value })} /></label>
        <label>IFSC code<input disabled={!config.bank.enabled} autoCapitalize="characters" value={config.bank.ifsc} onChange={e => update('bank', { ifsc: e.target.value.toUpperCase() })} /></label>
        <label>Branch name<input disabled={!config.bank.enabled} value={config.bank.branchName} onChange={e => update('bank', { branchName: e.target.value })} /></label>
      </fieldset>
      {!config.upi.enabled && !config.bank.enabled && <p role="status" style={{ color: '#a16207' }}>No payment methods enabled. Saving will disable subscription payments for every community.</p>}
      </fieldset>
      <button className="primary" type="submit" disabled={busy || !loaded}>{busy ? 'Saving…' : 'Save payment details'}</button>
      {error && <p role="alert" style={{ color: '#b91c1c', fontWeight: 600 }}>{error}</p>}
      {message && <p role="status" style={{ color: '#15803d', fontWeight: 600 }}>{message}</p>}
    </form>
  </section>;
}
