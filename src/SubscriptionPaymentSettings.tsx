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

type Field = 'vpa' | 'payeeName' | 'accountHolderName' | 'bankName' | 'accountNumber' | 'ifsc' | 'branchName';

function validateFields(config: Config): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  if (config.upi.enabled) {
    const vpa = config.upi.vpa.trim();
    const name = config.upi.payeeName.trim();
    if (!vpa) errors.vpa = 'Enter UPI ID.';
    else if (vpa.length > 120 || !/^[A-Za-z0-9._-]{2,100}@[A-Za-z0-9.-]{2,50}$/.test(vpa)) errors.vpa = 'Enter a valid UPI ID (e.g. name@bank), up to 120 characters.';
    if (!name) errors.payeeName = 'Enter payee name.';
    else if (name.length > 120) errors.payeeName = 'Payee name must not exceed 120 characters.';
  }
  if (config.bank.enabled) {
    const bank = config.bank;
    if (!bank.accountHolderName.trim()) errors.accountHolderName = 'Enter account holder name.';
    else if (bank.accountHolderName.trim().length > 120) errors.accountHolderName = 'Account holder name must not exceed 120 characters.';
    if (!bank.bankName.trim()) errors.bankName = 'Enter bank name.';
    else if (bank.bankName.trim().length > 120) errors.bankName = 'Bank name must not exceed 120 characters.';
    if (!/^[A-Z0-9]{6,40}$/.test(bank.accountNumber.trim())) errors.accountNumber = 'Enter 6–40 alphanumeric characters (digits and uppercase letters only).';
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank.ifsc.trim())) errors.ifsc = 'Enter a valid 11-character IFSC code (4 letters, zero, then 6 letters or digits).';
    if (bank.branchName.trim().length > 120) errors.branchName = 'Branch name must not exceed 120 characters.';
  }
  return errors;
}

export function SubscriptionPaymentSettings({ communityId }: { communityId: string }) {
  const [config, setConfig] = useState<Config>(empty);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [validationAttempted, setValidationAttempted] = useState(false);
  const fieldErrors = validationAttempted ? validateFields(config) : {};
  function fieldError(field: Field) {
    return fieldErrors[field] ? <span id={'subscription-payment-error-' + field} role="alert" style={{ color: '#b91c1c', fontWeight: 600 }}>{fieldErrors[field]}</span> : null;
  }
  function errorProps(field: Field) {
    return { 'aria-invalid': !!fieldErrors[field], 'aria-describedby': fieldErrors[field] ? 'subscription-payment-error-' + field : undefined };
  }

  useEffect(() => {
    let active = true;
    setLoading(true); setLoaded(false); setError(''); setMessage(''); setValidationAttempted(false);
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
    setValidationAttempted(true);
    if (Object.keys(validateFields(config)).length) {
      setError('Correct the highlighted payment details before saving.'); return;
    }
    if (!config.upi.enabled && !config.bank.enabled &&
        !window.confirm('Neither payment method is enabled. Disable all Hominode subscription payment methods for every community?')) {
      setError('Select Enable UPI or Enable bank transfer before entering payment details, or explicitly confirm disabling both methods.'); return;
    }
    setBusy(true);
    try {
      const result = await call<{ saved: boolean }>('updateSubscriptionPaymentConfig', { config });
      if (result?.saved !== true) throw Error('Save could not be confirmed. Refresh and check the saved details.');
      setValidationAttempted(false);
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
        <label>UPI ID<input {...errorProps('vpa')} disabled={!config.upi.enabled} value={config.upi.vpa} onChange={e => update('upi', { vpa: e.target.value })} />{fieldError('vpa')}</label>
        <label>Payee name<input {...errorProps('payeeName')} disabled={!config.upi.enabled} value={config.upi.payeeName} onChange={e => update('upi', { payeeName: e.target.value })} />{fieldError('payeeName')}</label>
      </fieldset>
      <fieldset>
        <legend>Bank transfer</legend>
        <label><input type="checkbox" checked={config.bank.enabled} onChange={e => update('bank', { enabled: e.target.checked })} /> Enable bank transfer</label>
        {!config.bank.enabled && <p role="status" style={{ color: '#a16207', fontWeight: 600 }}>Select Enable bank transfer to enter or edit bank account details.</p>}
        <label>Account holder name<input {...errorProps('accountHolderName')} disabled={!config.bank.enabled} value={config.bank.accountHolderName} onChange={e => update('bank', { accountHolderName: e.target.value })} />{fieldError('accountHolderName')}</label>
        <label>Bank name<input {...errorProps('bankName')} disabled={!config.bank.enabled} value={config.bank.bankName} onChange={e => update('bank', { bankName: e.target.value })} />{fieldError('bankName')}</label>
        <label>Account number<input {...errorProps('accountNumber')} disabled={!config.bank.enabled} autoComplete="off" value={config.bank.accountNumber} onChange={e => update('bank', { accountNumber: e.target.value })} />{fieldError('accountNumber')}</label>
        <label>IFSC code<input {...errorProps('ifsc')} disabled={!config.bank.enabled} autoCapitalize="characters" value={config.bank.ifsc} onChange={e => update('bank', { ifsc: e.target.value.toUpperCase() })} />{fieldError('ifsc')}</label>
        <label>Branch name<input {...errorProps('branchName')} disabled={!config.bank.enabled} value={config.bank.branchName} onChange={e => update('bank', { branchName: e.target.value })} />{fieldError('branchName')}</label>
      </fieldset>
      {!config.upi.enabled && !config.bank.enabled && <p role="status" style={{ color: '#a16207' }}>No payment methods enabled. Saving will disable subscription payments for every community.</p>}
      </fieldset>
      <button className="primary" type="submit" disabled={busy || !loaded}>{busy ? 'Saving…' : 'Save payment details'}</button>
      {error && <p role="alert" style={{ color: '#b91c1c', fontWeight: 600 }}>{error}</p>}
      {message && <p role="status" style={{ color: '#15803d', fontWeight: 600 }}>{message}</p>}
    </form>
  </section>;
}
