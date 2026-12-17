import { useState, type ReactNode } from 'react';

export type PaymentHistoryRow = {
  submissionId: string; contractStartsAtMs?: number; paidAtMs: number; amountMinor: number;
  installment: number; method: string; reference?: string | null; status: string;
  reviewReason?: string | null; receipt?: { receiptNumber: string };
};
const money = (minor: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
const date = (ms: number) => Number.isFinite(ms) && ms > 0 ? new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Not recorded';
const year = (ms?: number) => typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? new Intl.DateTimeFormat('en-IN', { year: 'numeric', timeZone: 'Asia/Kolkata' }).format(ms) : 'unknown';
const PAGE_SIZE = 10;

export function SubscriptionPaymentHistory<T extends PaymentHistoryRow>({ items, defaultStatus = 'all', disabled = false, renderDetails }: {
  items: T[]; defaultStatus?: string; disabled?: boolean; renderDetails: (item: T) => ReactNode;
}) {
  const [status, setStatus] = useState(defaultStatus);
  const [contractYear, setContractYear] = useState('all');
  const [page, setPage] = useState(0);
  const [opened, setOpened] = useState<string | null>(null);
  const years = [...new Set(items.map(item => year(item.contractStartsAtMs)))].sort((a,b) => b.localeCompare(a));
  const activeYear = contractYear === 'all' || years.includes(contractYear) ? contractYear : 'all';
  const filtered = items.filter(item => (status === 'all' || item.status === status) &&
    (activeYear === 'all' || year(item.contractStartsAtMs) === activeYear));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const activePage = Math.min(page, pages - 1);
  const visible = filtered.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE);
  function reset() { setPage(0); setOpened(null); }
  function move(next: number) { setPage(next); setOpened(null); }
  return <div>
    <div className="button-row" style={{ flexWrap: 'wrap', alignItems: 'end', marginBottom: 12 }}>
      <label>Status<select value={status} disabled={disabled} onChange={e => {setStatus(e.target.value);reset();}}>
        <option value="all">All statuses</option><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
      </select></label>
      <label>Contract year<select value={activeYear} disabled={disabled} onChange={e => {setContractYear(e.target.value);reset();}}>
        <option value="all">All years</option>{years.map(y => <option key={y} value={y}>{y === 'unknown' ? 'Not recorded' : y}</option>)}
      </select></label>
    </div>
    <p style={{fontSize: '0.85em'}}>Contract year is based on the subscription start date, not the payment date.</p>
    {filtered.length === 0 ? <p>{status === 'pending' ? 'No pending payments for the selected year.' : 'No payment submissions match the selected filters.'}</p> :
    <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',textAlign:'left'}}>
      <thead><tr>{['Payment date / Reference','Contract year','Amount','Status','Details'].map(h => <th key={h} scope="col" style={{padding:'8px',borderBottom:'1px solid #94a3b8'}}>{h}</th>)}</tr></thead>
      <tbody>{visible.map(item => <PaymentRow key={item.submissionId} item={item} opened={opened === item.submissionId} disabled={disabled} onToggle={() => setOpened(opened === item.submissionId ? null : item.submissionId)} renderDetails={renderDetails} />)}</tbody>
    </table></div>}
    <div className="button-row" style={{alignItems:'center',flexWrap:'wrap',marginTop:12}}>
      <span>{filtered.length ? activePage * PAGE_SIZE + 1 : 0}–{Math.min((activePage + 1) * PAGE_SIZE, filtered.length)} of {filtered.length} records</span>
      <button type="button" disabled={disabled || activePage === 0} onClick={() => move(activePage - 1)}>Previous</button>
      <span>Page {activePage + 1} of {pages}</span>
      <button type="button" disabled={disabled || activePage + 1 >= pages} onClick={() => move(activePage + 1)}>Next</button>
    </div>
  </div>;
}
function PaymentRow<T extends PaymentHistoryRow>({item, opened, disabled, onToggle, renderDetails}: {
  item:T; opened:boolean; disabled:boolean; onToggle:()=>void; renderDetails:(item:T)=>ReactNode;
}) {
  const cell = {padding:'8px',borderBottom:'1px solid #94a3b8',verticalAlign:'top' as const};
  return <><tr>
    <td style={cell}>{date(item.paidAtMs)}<div style={{fontSize:'0.85em',overflowWrap:'anywhere'}}>{item.reference || 'No reference'}</div></td>
    <td style={cell}>{year(item.contractStartsAtMs) === 'unknown' ? '—' : year(item.contractStartsAtMs)}</td>
    <td style={cell}>{money(item.amountMinor)}</td>
    <td style={cell}><span style={{fontWeight:600,textTransform:'capitalize'}}>{item.status}</span></td>
    <td style={cell}><button type="button" aria-expanded={opened} disabled={disabled} onClick={onToggle}>{opened ? 'Close' : 'View'}</button></td>
  </tr>{opened && <tr><td colSpan={5} style={cell}><div className="commercial-subscription-editor">
    <p>Contract started: {item.contractStartsAtMs ? date(item.contractStartsAtMs) : 'Not recorded'}</p>
    <p>Scheduled payment: {item.installment} · {item.method === 'upi' ? 'UPI' : item.method === 'bank_transfer' ? 'Bank transfer' : item.method}</p>
    <p>Transaction reference: {item.reference || 'Not provided'}</p>
    {item.status === 'rejected' && <p>Rejection reason: {item.reviewReason || 'Not recorded'}</p>}
    {renderDetails(item)}
  </div></td></tr>}</>;
}
