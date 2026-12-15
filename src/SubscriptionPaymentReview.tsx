import { useEffect, useState } from 'react';
import { call, firebase } from './firebase';
import { getDownloadURL, ref } from 'firebase/storage';

type Submission = {
  submissionId: string; communityId: string; installment: number; amountMinor: number;
  paidAtMs: number; method: 'upi' | 'bank_transfer'; reference?: string | null;
  proofStoragePath?: string | null; submittedBy: string; status: string;
  createdAt?: unknown; receipt?: { receiptNumber: string };
};
const money = (minor: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
const date = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });

export function SubscriptionPaymentReview({ communityId }: { communityId: string }) {
  const [items, setItems] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [proofUrls, setProofUrls] = useState<Record<string, string>>({});

  async function refresh() {
    setLoading(true); setError('');
    try {
      const rows = await call<Submission[]>('listCommercialSubscriptionPaymentSubmissions', { communityId });
      const sorted = rows.sort((a, b) => (b.paidAtMs || 0) - (a.paidAtMs || 0));
      setItems(sorted);
      const urls: Record<string, string> = {};
      await Promise.all(sorted.filter(item => item.proofStoragePath).map(async item => {
        try { urls[item.submissionId] = await getDownloadURL(ref(firebase().storage, item.proofStoragePath!)); } catch { /* Keep inaccessible proof private. */ }
      }));
      setProofUrls(urls);
    } catch (e) { setError(e instanceof Error ? e.message : 'Payment submissions could not be loaded.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [communityId]);

  async function review(item: Submission, decision: 'approve' | 'reject') {
    setBusy(item.submissionId); setError(''); setMessage('');
    try {
      await call('reviewCommercialSubscriptionPayment', { submissionId: item.submissionId, decision });
      setMessage(decision === 'approve' ? 'Payment approved and receipt generated.' : 'Payment submission rejected.');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Payment review failed.'); }
    finally { setBusy(''); }
  }
  async function download(item: Submission) {
    setBusy(item.submissionId); setError('');
    try {
      const result = await call<{ receiptNumber: string; contentBase64: string }>('getCommercialSubscriptionReceipt', { submissionId: item.submissionId });
      const bytes = Uint8Array.from(atob(result.contentBase64), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = result.receiptNumber + '.pdf'; anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e instanceof Error ? e.message : 'Receipt could not be downloaded.'); }
    finally { setBusy(''); }
  }

  return <section className="commercial-subscription-editor">
    <h4>Subscription payment verification</h4>
    <button type="button" disabled={loading || !!busy} onClick={() => void refresh()}>Refresh submissions</button>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {loading ? <p>Loading submissions…</p> : items.length === 0 ? <p>No payment submissions.</p> :
      items.map(item => <article key={item.submissionId} className="commercial-subscription-device">
        <p><strong>{money(item.amountMinor)}</strong> · Installment {item.installment} · {item.method === 'upi' ? 'UPI' : 'Bank transfer'} · Paid {date(item.paidAtMs)}</p>
        <p>Community {item.communityId} · Status: {item.status}</p>
        {item.reference && <p>Reference: {item.reference}</p>}
        {item.proofStoragePath && <p>Payment proof: {proofUrls[item.submissionId] ? <a href={proofUrls[item.submissionId]} target="_blank" rel="noreferrer">View uploaded proof</a> : 'Loading or unavailable'}</p>}
        {item.status === 'pending' && <div className="button-row">
          <button className="primary" disabled={!!busy} onClick={() => void review(item, 'approve')}>Approve &amp; generate receipt</button>
          <button disabled={!!busy} onClick={() => void review(item, 'reject')}>Reject</button>
        </div>}
        {item.status === 'approved' && <p>Receipt: {item.receipt?.receiptNumber || 'Generated' } <button type="button" disabled={!!busy} onClick={() => void download(item)}>Download receipt</button></p>}
      </article>)
    }
  </section>;
}
