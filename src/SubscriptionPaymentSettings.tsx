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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void call<Partial<Config>>('getSubscriptionPaymentConfig', { communityId })
      .then(result => {
        if (!active) return;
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
    setConfig(current => ({ ...current, [key]: { ...current[key], ...value } }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      await call('updateSubscriptionPaymentConfig', { config });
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
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    <form onSubmit={save}>
      <fieldset>
        <legend>UPI</legend>
        <label><input type="checkbox" checked={config.upi.enabled} onChange={e => update('upi', { enabled: e.target.checked })} /> Enable UPI</label>
        <label>UPI ID<input value={config.upi.vpa} onChange={e => update('upi', { vpa: e.target.value })} /></label>
        <label>Payee name<input value={config.upi.payeeName} onChange={e => update('upi', { payeeName: e.target.value })} /></label>
      </fieldset>
      <fieldset>
        <legend>Bank transfer</legend>
        <label><input type="checkbox" checked={config.bank.enabled} onChange={e => update('bank', { enabled: e.target.checked })} /> Enable bank transfer</label>
        <label>Account holder name<input value={config.bank.accountHolderName} onChange={e => update('bank', { accountHolderName: e.target.value })} /></label>
        <label>Bank name<input value={config.bank.bankName} onChange={e => update('bank', { bankName: e.target.value })} /></label>
        <label>Account number<input autoComplete="off" value={config.bank.accountNumber} onChange={e => update('bank', { accountNumber: e.target.value })} /></label>
        <label>IFSC code<input autoCapitalize="characters" value={config.bank.ifsc} onChange={e => update('bank', { ifsc: e.target.value.toUpperCase() })} /></label>
        <label>Branch name<input value={config.bank.branchName} onChange={e => update('bank', { branchName: e.target.value })} /></label>
      </fieldset>
      <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save payment details'}</button>
    </form>
  </section>;
}
