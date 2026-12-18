import { useEffect, useRef, useState } from 'react';
import { call } from './firebase';
import { currentAuthority } from './actions';
import type { Session, Row, Data } from './models';
import { Link } from 'react-router-dom';
import { StorageImage } from './privateImages';
import { Modal } from './components';
import { facilityReservationExpired, facilityBookingDate, facilityTimeSlot } from './facilityPresentation';

export function eligibleExpiredBooking(d: Data) {
  return d.facilityFinancialVersion === 1 && (d.status === 'expired' || (d.status === 'pending' && facilityReservationExpired(d))) && d.paymentStatus !== 'paid' && !d.facilityBillId && !d.facilitySettlementId && !d.facilityTransactionId;
}
const bookingName = (d: Data) => String(d.amenityName || 'Amenity');
const residentName = (d: Data) => String(d.residentName || d.userName || d.name || 'Resident');
const unitName = (d: Data) => [d.buildingName, d.flatLabel || d.unitLabel || d.flatNumber || d.flatId].filter(Boolean).join(' · ');
const money = (n: number) => '₹' + (n / 100).toFixed(2);
const normalizeSearch = (v: unknown) => String(v ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

function ConfirmedDateTime({label,value,onChange,disabled}:{label:string;value:string;onChange:(value:string)=>void;disabled:boolean}) {
  const [draft,setDraft]=useState<string|null>(null);
  const valid=draft!==null&&draft!==''&&Number.isFinite(new Date(draft).getTime())&&new Date(draft).getTime()<=Date.now();
  useEffect(()=>{setDraft(null);},[value]);
  return <div style={{display:'grid',gap:8,minWidth:0}}>
    <span style={{fontWeight:600}}>{label}</span>
    <button type="button" disabled={disabled||draft!==null} onClick={()=>setDraft(value)}>{value?new Date(value).toLocaleString():'Select date and time'}</button>
    {draft!==null&&<div style={{display:'grid',gap:8,padding:12,border:'1px solid var(--line, #dce6ef)',borderRadius:8}}>
      <label>Date and time<input aria-label={label} type="datetime-local" value={draft} disabled={disabled} onChange={e=>setDraft(e.target.value)}/></label>
      <small>Times are in your device's local time zone.</small>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="button" disabled={disabled||!valid} onClick={()=>{if(valid&&draft!==null){onChange(draft);setDraft(null);}}}>Apply</button>
        <button type="button" disabled={disabled} onClick={()=>setDraft(null)}>Cancel</button>
      </div>
    </div>}
    {draft!==null&&<input type="text" required value="" onChange={()=>{}} tabIndex={-1} aria-label="Apply or cancel date and time changes" onInvalid={e=>{e.preventDefault();}} style={{position:'absolute',width:1,height:1,opacity:0,pointerEvents:'none'}}/>}
  </div>;
}
function RefundProof({assetId}:{assetId:string}) {
  const [expanded,setExpanded]=useState(false);
  return <div style={{display:'grid',gap:8,justifyItems:'start',marginTop:8}}>
    <button type="button" className="outline-link" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?'Collapse payment proof':'View full payment proof'}</button>
    <div className={expanded?'refund-proof-expanded':'refund-proof-thumbnail'}>
      <StorageImage reference={'hominode-image:'+assetId} alt="Refund request payment proof"/>
    </div>
  </div>;
}
type RefundRequest = {bookingId:string;residentId:string;amountMinor:number;paymentMethod:string;paymentReference:string;paidAtMs:number;status:string;rejectionReason?:string;proofAssetId?:string|null};
type Receipt = {id:string; bookingId:string; residentId:string; amountMinor:number; paymentReference:string; receivedAtMs:number; refund?:{payoutReference:string; payoutAtMs:number}};
export function BookingRefundSummary({session,bookingId}:{session:Session;bookingId:string}) {
  const [state,setState]=useState<{receipts:Receipt[];requests:RefundRequest[]}|null>(null);
  const [error,setError]=useState(false);
  const communityId=session.community?.id;
  useEffect(()=>{let active=true;setState(null);setError(false);
    if(!communityId)return;
    void (async()=>{await currentAuthority(session);const [a,b]=await Promise.all([call<{receipts:Receipt[]}>('listUnreportedFacilityReceipts',{communityId}),call<{requests:RefundRequest[]}>('listExpiredFacilityRefunds',{communityId})]);if(active)setState({receipts:a.receipts,requests:b.requests});})().catch(()=>{if(active)setError(true);});
    return()=>{active=false;};
  },[communityId,bookingId,session.uid]);
  const receipt=state?.receipts.find(r=>r.bookingId===bookingId);
  const claim=state?.requests.find(r=>r.bookingId===bookingId);
  const labels:Record<string,string>={awaiting_verification:'Awaiting verification',refund_pending:'Refund pending',verified:'Refund pending',refunded:'Refunded',rejected:'Rejected'};
  const status=receipt?(receipt.refund?'Refunded':'Refund pending'):claim?(labels[claim.status]||claim.status):'Not requested';
  return <div className="financial-report-card"><h3>Refund details</h3>{error?<p>Refund status unavailable.</p>:!state?<p>Loading refund status…</p>:<><p>Refund status: <strong>{status}</strong></p>{receipt?<p>{receipt.refund?'Refunded amount':'Refund due'}: {money(receipt.amountMinor)}</p>:claim&&<p>Claimed amount: {money(claim.amountMinor)}</p>}{receipt?.refund&&<p>Refund reference: {receipt.refund.payoutReference} · {new Date(receipt.refund.payoutAtMs).toLocaleString()}</p>}{claim?.status==='rejected'&&claim.rejectionReason&&<p>Reason: {claim.rejectionReason}</p>}</>}<Link className="outline-link" to={'/facilities?reconciliation=1&reconcileBooking='+encodeURIComponent(bookingId)}>Open refund management</Link></div>;
}
export function FacilityReconciliation({session,onChanged,bookings,bookingsLoading,bookingsError,initialBookingId}:{session:Session;onChanged:()=>void;bookings:Row[];bookingsLoading:boolean;bookingsError:boolean;initialBookingId:string}) {
  const [tab,setTab]=useState<'requests'|'pending'|'history'|'manual'>(initialBookingId?'manual':'requests');
  const [decision,setDecision]=useState<'review'|'reject'>('review');
  const [editClaim,setEditClaim]=useState(false);
  const [requests,setRequests]=useState<RefundRequest[]>([]);
  const [requestPage,setRequestPage]=useState(0);
  const [review,setReview]=useState<RefundRequest|null>(null);
  const [rejectReason,setRejectReason]=useState('');
  const [search,setSearch]=useState('');
  const [bookingDate,setBookingDate]=useState('');
  const [bookingPage,setBookingPage]=useState(0);
  const [historyPage,setHistoryPage]=useState(0);
  const pageSize=5;
  const [historyFilter,setHistoryFilter]=useState('all');
  const [showForm,setShowForm]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [rows,setRows]=useState<Receipt[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [refund,setRefund]=useState<Receipt|null>(null);
  const [bookingId,setBookingId]=useState(initialBookingId),[amount,setAmount]=useState(''),[method,setMethod]=useState('upi'),[reference,setReference]=useState(''),[at,setAt]=useState(''),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false);
  const lock=useRef(false);
  const communityId=session.community?.id;
  const eligible=bookings.filter(b=>eligibleExpiredBooking(b.data)&&!rows.some(r=>r.bookingId===b.id));
  const selected=eligible.find(b=>b.id===bookingId);
  const tokens=normalizeSearch(search).split(' ').filter(Boolean);
  const matching=eligible.filter(b=>{
    if(bookingDate && b.data.bookingDateKey!==bookingDate)return false;
    const haystack=normalizeSearch([b.id,b.id.slice(0,8),bookingName(b.data),residentName(b.data),unitName(b.data),b.data.buildingName,b.data.flatLabel,b.data.unitLabel,b.data.flatNumber,b.data.flatId,b.data.unitNumber,b.data.bookingDateKey,facilityBookingDate(b.data.bookingDateKey)].join(' '));
    return tokens.every(token=>haystack.includes(token));
  }).sort((a,b)=>String(b.data.bookingDateKey||'').localeCompare(String(a.data.bookingDateKey||''))||a.id.localeCompare(b.id));
  const currentBookingPage=Math.min(bookingPage,Math.max(0,Math.ceil(matching.length/pageSize)-1));
  const bookingResults=matching.slice(currentBookingPage*pageSize,(currentBookingPage+1)*pageSize);
  const visibleRows=rows.filter(r=>tab==='pending'?!r.refund:!!r.refund);
  const rejected=requests.filter(r=>r.status==='rejected');
  const historyItems=[...visibleRows.map(r=>({key:r.id,at:r.refund?.payoutAtMs||r.receivedAtMs,receipt:r,claim:null as RefundRequest|null})),...(tab==='history'?rejected.map(r=>({key:'rejected-'+r.bookingId,at:r.paidAtMs,receipt:null,claim:r})):[])].filter(r=>tab!=='history'||historyFilter==='all'||(historyFilter==='refunded'?!!r.receipt:!!r.claim));
  const sortedHistory=historyItems.sort((a,b)=>b.at-a.at||a.key.localeCompare(b.key));
  const currentHistoryPage=Math.min(historyPage,Math.max(0,Math.ceil(sortedHistory.length/pageSize)-1));
  const historyResults=sortedHistory.slice(currentHistoryPage*pageSize,(currentHistoryPage+1)*pageSize);
  const received=rows.reduce((n,r)=>n+r.amountMinor,0);
  const refunded=rows.reduce((n,r)=>n+(r.refund?r.amountMinor:0),0);
  async function load(){
    setLoaded(false);setError('');
    if(!communityId)return;
    await currentAuthority(session);
    const result=await call<{receipts:Receipt[]}>('listUnreportedFacilityReceipts',{communityId});
    const claims=await call<{requests:RefundRequest[]}>('listExpiredFacilityRefunds',{communityId});
    setRows(result.receipts);setRequests(claims.requests);setLoaded(true);
  }
  useEffect(()=>{void load().catch(e=>setError(String(e)));},[communityId]);
  useEffect(()=>{reset();setBookingId(initialBookingId);if(initialBookingId)setTab('manual');},[initialBookingId]);
  useEffect(()=>{if(!loaded||!initialBookingId)return;const receipt=rows.find(r=>r.bookingId===initialBookingId);const claim=requests.find(r=>r.bookingId===initialBookingId);if(receipt){setTab(receipt.refund?'history':'pending');setBookingId('');}else if(claim){setTab(claim.status==='rejected'?'history':'requests');setBookingId('');}},[loaded,initialBookingId]);
  function reset(){setEditClaim(false);setDecision('review');setMethod('upi');setReview(null);setRejectReason('');setShowForm(false);setRefund(null);setBookingId('');setSearch('');setBookingDate('');setBookingPage(0);setAmount('');setReference('');setAt('');setReason('');setConfirmed(false);}
  function selectBooking(id:string){reset();setBookingId(id);setReview(null);}
  const pendingRequests=requests.filter(r=>r.status==='awaiting_verification');
  const claimPage=Math.min(requestPage,Math.max(0,Math.ceil(pendingRequests.length/5)-1));
  function reviewRequest(r:RefundRequest){
    selectBooking(r.bookingId);setReview(r);setAmount((r.amountMinor/100).toFixed(2));setMethod(r.paymentMethod);setReference(r.paymentReference);
    const d=new Date(r.paidAtMs);setAt(new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16));
    setReason('Verified resident refund request');setRejectReason('');setDecision('review');
  }
  async function rejectRequest(){
    if(!review||!rejectReason.trim()||lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{await currentAuthority(session);await call('rejectExpiredFacilityRefund',{bookingId:review.bookingId,reason:rejectReason.trim()});reset();setReview(null);await load();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;setBusy(false);}
  }
  async function save(){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      await currentAuthority(session);
      const ms=review&&at===new Date(review.paidAtMs-new Date(review.paidAtMs).getTimezoneOffset()*60000).toISOString().slice(0,16)?review.paidAtMs:new Date(at).getTime();
      const minor=Math.round(Number(amount)*100);
      if(!confirmed||!reference.trim()||!reason.trim()||!Number.isFinite(ms)||ms>Date.now())throw Error('Confirm the actual transaction and complete all fields.');
      if(refund)await call('confirmUnreportedFacilityRefund',{receiptId:refund.id,payoutMethod:method,payoutReference:reference.trim(),payoutAtMs:ms,payoutCompleted:true,reason:reason.trim()});
      else {
        if(!selected||!/^\d+(\.\d{1,2})?$/.test(amount)||!Number.isSafeInteger(minor)||minor<=0)throw Error('Select an eligible expired booking and enter the actual amount.');
        await call('recordUnreportedFacilityReceipt',{bookingId:bookingId.trim(),amountMinor:minor,paymentMethod:method,paymentReference:reference.trim(),receivedAtMs:ms,paymentReceived:true,reason:reason.trim()});
      }
      const next=refund?'history':'pending';reset();setTab(next);setHistoryPage(0);setHistoryFilter('all');await load();onChanged();
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;setBusy(false);}
  }
  return <section id="facility-reconciliation" className="financial-report reports-section reconciliation-section" aria-labelledby="reconciliation-title">
    <header className="financial-report-header"><div><p className="eyebrow">Refundable liabilities</p><h2 id="reconciliation-title">Expired Booking — Refund Management</h2>
    <p>Use this section only when money was received against an expired, unsettled reservation. Verify the actual receipt, record it as refundable, then confirm the full refund after returning the money externally. The booking remains expired. Ordinary paid booking cancellations use the existing booking refund process.</p></div>
    <button className="outline-link" type="button" disabled={busy} onClick={()=>void load().catch(e=>setError(String(e)))}>Refresh reconciliation</button></header>
    {error&&<p role="alert">{error}</p>}
    {loaded&&<div className="financial-report-kpis">{[['Total received',received],['Refund pending',received-refunded],['Total refunded',refunded]].map(([label,value])=><article className="financial-report-kpi" key={String(label)}><span>{label}</span><strong>{money(Number(value))}</strong></article>)}</div>}
    <p className="financial-report-disclosure">Reconciliation totals cover all community history.</p>
    <div className="reconciliation-actions" style={{display:'flex',flexWrap:'wrap',gap:8,margin:'16px 0'}} aria-label="Refund management views">
      {([{id:'requests',label:'New requests ('+pendingRequests.length+')'},{id:'pending',label:'Refunds to process ('+rows.filter(r=>!r.refund).length+')'},{id:'history',label:'Refund history'},{id:'manual',label:'Record unreported payment ('+eligible.length+' eligible bookings)'}] as const).map(t=><button key={t.id} type="button" className={tab===t.id?'primary':'outline-link'} aria-pressed={tab===t.id} disabled={busy} onClick={()=>{reset();setTab(t.id);setHistoryPage(0);setHistoryFilter('all');}}>{t.label}</button>)}
    </div>
    {tab==='requests'&&<div className="financial-report-card reconciliation-selector">
      <h3>Refund requests awaiting verification ({pendingRequests.length})</h3>
      {!loaded?<p role="status">Loading refund requests…</p>:pendingRequests.length===0?<p>No new refund requests.</p>:pendingRequests.slice(claimPage*5,(claimPage+1)*5).map(r=><article className="reconciliation-booking-summary" key={r.bookingId}>
        <strong>{bookingName(bookings.find(b=>b.id===r.bookingId)?.data||{})} · {r.bookingId.slice(0,8).toUpperCase()}</strong>
        <p>{residentName(bookings.find(b=>b.id===r.bookingId)?.data||{})} · Claimed payment {money(r.amountMinor)}</p>
        <p>{r.paymentMethod} · {r.paymentReference} · {new Date(r.paidAtMs).toLocaleString()}</p>
        <button className="outline-link" type="button" disabled={busy} onClick={()=>reviewRequest(r)}>Review request</button>
      </article>)}
      {pendingRequests.length>5&&<div className="reconciliation-pagination"><span>Showing {claimPage*5+1}–{Math.min((claimPage+1)*5,pendingRequests.length)} of {pendingRequests.length}</span><button type="button" className="outline-link" disabled={claimPage===0||busy} onClick={()=>setRequestPage(claimPage-1)}>Previous</button><button type="button" className="outline-link" disabled={(claimPage+1)*5>=pendingRequests.length||busy} onClick={()=>setRequestPage(claimPage+1)}>Next</button></div>}
    </div>}
    {review&&<Modal title="Review refund request" onClose={()=>{if(!busy)reset();}} dismissible={!busy}>
      <div className="reconciliation-selector" style={{display:'grid',gap:12}}>
        <div className="reconciliation-booking-summary"><strong>{bookingName(selected?.data||{})} · {review.bookingId.slice(0,8).toUpperCase()}</strong><p>{residentName(selected?.data||{})} · {unitName(selected?.data||{})}</p><p>{facilityBookingDate(selected?.data.bookingDateKey)} · {facilityTimeSlot(selected?.data.timeSlot)}</p><Link to={'/bookings?record='+encodeURIComponent(review.bookingId)}>View original booking</Link></div>
        <dl className="reconciliation-booking-details"><div><dt>Claimed payment</dt><dd>{money(review.amountMinor)}</dd></div><div><dt>Booking amount</dt><dd>{selected?money(Number(selected.data.amountMinor||0)):'—'}</dd></div><div><dt>Method</dt><dd>{review.paymentMethod==='upi'?'UPI':review.paymentMethod==='bank_transfer'?'Bank transfer':'Cash'}</dd></div><div><dt>Reference</dt><dd>{review.paymentReference}</dd></div><div><dt>Payment date</dt><dd>{new Date(review.paidAtMs).toLocaleString()}</dd></div></dl>
        {review.proofAssetId?<RefundProof key={review.proofAssetId} assetId={review.proofAssetId}/>:<p>No payment proof attached.</p>}
        <p>Check that the community actually received this payment. The image is optional evidence. The booking stays expired.</p>
        {error&&<p role="alert">{error}</p>}
        {decision==='reject'?<><label>Rejection reason<input value={rejectReason} maxLength={500} disabled={busy} onChange={e=>setRejectReason(e.target.value)}/></label><div className="reconciliation-actions"><button type="button" disabled={busy||!rejectReason.trim()} onClick={()=>void rejectRequest()}>Confirm rejection</button><button type="button" disabled={busy} onClick={()=>setDecision('review')}>Back</button></div></>:<form onSubmit={e=>{e.preventDefault();void save();}} style={{display:'grid',gap:12}}><button type="button" className="outline-link" disabled={busy} onClick={()=>{setEditClaim(v=>!v);setConfirmed(false);}}>{editClaim?'Hide corrections':'Correct received amount or payment date'}</button>{editClaim&&<fieldset disabled={busy} style={{display:'grid',gap:12}}><label>Actual received amount (INR)<input required inputMode="decimal" value={amount} onChange={e=>{setAmount(e.target.value);setConfirmed(false);}}/></label><ConfirmedDateTime label="Actual received date and time" value={at} onChange={v=>{setAt(v);setConfirmed(false);}} disabled={busy}/></fieldset>}<p>Actual amount to record: {money(Math.round(Number(amount)*100))} · {at?new Date(at).toLocaleString():'Date not selected'}</p><label className="reconciliation-confirm" style={{display:'flex',flexDirection:'row',alignItems:'center',gap:8,justifyContent:'flex-start'}}><input style={{width:16,height:16,minWidth:16,minHeight:16,flex:'0 0 16px',margin:0,padding:0}} type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm the money was actually received.</label><div className="reconciliation-actions"><button type="button" disabled={busy} onClick={()=>{setConfirmed(false);setDecision('reject');}}>Reject request</button><button className="primary" type="submit" disabled={busy||!selected||!loaded||!confirmed}>{busy?'Saving…':'Confirm payment received'}</button></div></form>}
      </div>
    </Modal>}
    {tab==='manual'&&!showForm&&<div className="financial-report-card reconciliation-selector">
      <h3>Record unreported payment</h3><p>Use only when a resident contacts Admin directly. Eligible bookings are not refund obligations until actual payment is confirmed.</p>
      <div className="reconciliation-search-filters">
        <label className="reconciliation-search-label">Search booking ID, resident, unit, amenity or date<input placeholder="e.g. N014, Badminton or 30/12/2026" value={search} disabled={busy} onChange={e=>{setSearch(e.target.value);setBookingPage(0);}}/></label>
        <label className="reconciliation-search-label">Booking date<input type="date" aria-label="Booking date filter" value={bookingDate} disabled={busy} onChange={e=>{setBookingDate(e.target.value);setBookingPage(0);}}/></label>
        <button className="outline-link" type="button" disabled={busy||(!search&&!bookingDate)} onClick={()=>{setSearch('');setBookingDate('');setBookingPage(0);}}>Clear filters</button>
      </div>
      {bookingsLoading?<p role="status">Loading bookings…</p>:bookingsError?<p role="alert">Bookings unavailable.</p>:(!selected||search.trim()||bookingDate)&&<div className="reconciliation-search-results">
        <p className="reconciliation-result-count" role="status">{matching.length} eligible expired booking{matching.length===1?'':'s'} found</p>
        {matching.length===0?<p className="reconciliation-no-results">No matching expired bookings. Try changing your search or booking date.</p>:<div className="reconciliation-result-list" aria-label="Matching expired bookings">
          {bookingResults.map(b=><button className="reconciliation-result" type="button" key={b.id} disabled={busy} onClick={()=>selectBooking(b.id)} aria-pressed={b.id===bookingId}>
            <strong>{bookingName(b.data)} · {b.id.slice(0,8).toUpperCase()}</strong>
            <span>{residentName(b.data)} · {unitName(b.data)||'Unit unavailable'}</span>
            <span>{facilityBookingDate(b.data.bookingDateKey)} · {facilityTimeSlot(b.data.timeSlot)}</span>
          </button>)}
        </div>}
        {matching.length>0&&<div className="reconciliation-pagination"><span>Showing {currentBookingPage*pageSize+1}–{Math.min((currentBookingPage+1)*pageSize,matching.length)} of {matching.length}</span><button type="button" className="outline-link" disabled={busy||currentBookingPage===0} onClick={()=>setBookingPage(currentBookingPage-1)}>Previous</button><button type="button" className="outline-link" disabled={busy||(currentBookingPage+1)*pageSize>=matching.length} onClick={()=>setBookingPage(currentBookingPage+1)}>Next</button></div>}
      </div>}
      {selected&&<div className="reconciliation-booking-summary">
        <div className="reconciliation-booking-heading"><strong>{bookingName(selected.data)}</strong><span className="reconciliation-expired-status">Expired</span><button type="button" className="outline-link" disabled={busy} onClick={reset}>Change booking</button></div>
        <dl className="reconciliation-booking-details">
          <div><dt>Resident</dt><dd>{residentName(selected.data)}</dd></div>
          <div><dt>Unit</dt><dd>{unitName(selected.data)||'—'}</dd></div>
          <div><dt>Booking date</dt><dd>{facilityBookingDate(selected.data.bookingDateKey)||'—'}</dd></div>
          <div><dt>Time slot</dt><dd>{facilityTimeSlot(selected.data.timeSlot)||'—'}</dd></div>
          <div><dt>Booking amount</dt><dd>{money(Number(selected.data.amountMinor||0))}</dd></div>
          <div><dt>Booking reference</dt><dd><Link to={'/bookings?record='+encodeURIComponent(selected.id)}>View original booking · {selected.id.slice(0,8).toUpperCase()}</Link></dd></div>
        </dl>
      </div>}
      {!selected&&initialBookingId&&!bookingsLoading&&<p>Linked booking is unavailable or not eligible.</p>}
      <button className="primary" type="button" disabled={!selected||busy||!loaded||bookingsLoading||bookingsError} onClick={()=>setShowForm(true)}>Record actual payment received</button>
    </div>}
    {(showForm||refund)&&<Modal title={refund?'Confirm completed refund':'Verify actual payment'} onClose={()=>{if(!busy)reset();}} dismissible={!busy}>
    {error&&<p role="alert">{error}</p>}
    <form className="reconciliation-receipt-form" onSubmit={e=>{e.preventDefault();void save();}}>
      <fieldset className="reconciliation-fields" disabled={busy}>
        <legend>{refund?'Confirm full refund':'Record unreported receipt'}</legend>
        {refund?<p>Refund ₹{(refund.amountMinor/100).toFixed(2)} · Booking {refund.bookingId}</p>:<>
          <p>2. Record actual receipt for {selected ? bookingName(selected.data) : "selected booking"} · {bookingId.slice(0,8).toUpperCase()}</p>
          <label>Actual amount (INR)<input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
        </>}
        <label>Method<select disabled={!!review} value={method} onChange={e=>setMethod(e.target.value)}><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option></select></label>
        <label>Actual transaction reference / cash voucher<input readOnly={!!review} required maxLength={200} value={reference} onChange={e=>setReference(e.target.value)}/></label>
        <ConfirmedDateTime key={refund?.id||bookingId} label="Actual date and time (local)" value={at} onChange={setAt} disabled={busy}/>
        <label>Reason<input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <label className="reconciliation-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>I confirm the money was actually {refund?'refunded':'received'}.</span></label>
        <div className="reconciliation-actions"><button className="primary" type="submit" disabled={!confirmed||(!refund&&!selected)}>{busy?'Saving…':refund?'Confirm refund':'Record receipt'}</button>
        <button className="outline-link" type="button" onClick={reset}>Cancel</button></div>
      </fieldset>
    </form></Modal>}
    {(tab==='pending'||tab==='history')&&<div className="reconciliation-history"><h3>{tab==='pending'?'Refunds to process':'Refund history'}</h3>{tab==='pending'&&<p>Return the verified amount externally before recording the completed refund.</p>}{tab==='history'&&<label>Filter history<select value={historyFilter} onChange={e=>{setHistoryFilter(e.target.value);setHistoryPage(0);}}><option value="all">All completed and rejected</option><option value="refunded">Refunded</option><option value="rejected">Rejected</option></select></label>}
    {loaded&&sortedHistory.length===0&&<p>{tab==='pending'?'No verified payments awaiting refund.':'No matching history records.'}</p>}
    {historyResults.map(item=>{const r=item.receipt;return !r?<article className="financial-report-card" key={item.key}><p><Link to={'/bookings?record='+encodeURIComponent(item.claim!.bookingId)}>Booking {item.claim!.bookingId.slice(0,8).toUpperCase()}</Link> · Rejected</p><p>Claimed {money(item.claim!.amountMinor)} · {item.claim!.rejectionReason}</p></article>:<article className="financial-report-card" key={r.id}>
      <p><Link to={'/bookings?record='+encodeURIComponent(r.bookingId)}>Booking {r.bookingId.slice(0,8).toUpperCase()}</Link> · {residentName(bookings.find(b=>b.id===r.bookingId)?.data||{})} · ₹{(r.amountMinor/100).toFixed(2)} · {r.refund?'Refunded':'Refund due'}</p>
      <p>Receipt: {r.paymentReference} · {new Date(r.receivedAtMs).toLocaleString()}</p>
      {r.refund?<p>Refund: {r.refund.payoutReference} · {new Date(r.refund.payoutAtMs).toLocaleString()}</p>:<button className="outline-link" type="button" disabled={busy} onClick={()=>{reset();setRefund(r);document.getElementById('facility-reconciliation')?.scrollIntoView({block:'start'});}}>Record full refund</button>}
    </article>;})}
    {sortedHistory.length>0&&<div className="reconciliation-pagination"><span>Showing {currentHistoryPage*pageSize+1}–{Math.min((currentHistoryPage+1)*pageSize,sortedHistory.length)} of {sortedHistory.length}</span><button type="button" className="outline-link" disabled={busy||currentHistoryPage===0} onClick={()=>setHistoryPage(currentHistoryPage-1)}>Previous</button><button type="button" className="outline-link" disabled={busy||(currentHistoryPage+1)*pageSize>=sortedHistory.length} onClick={()=>setHistoryPage(currentHistoryPage+1)}>Next</button></div>}
    </div>}
  </section>;
}
