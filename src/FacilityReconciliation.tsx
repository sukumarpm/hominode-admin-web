import { useEffect, useRef, useState } from 'react';
import { call } from './firebase';
import { currentAuthority } from './actions';
import type { Session, Row, Data } from './models';
import { Link } from 'react-router-dom';
import { facilityReservationExpired, facilityBookingDate, facilityTimeSlot } from './facilityPresentation';

export function eligibleExpiredBooking(d: Data) {
  return d.facilityFinancialVersion === 1 && (d.status === 'expired' || (d.status === 'pending' && facilityReservationExpired(d))) && d.paymentStatus !== 'paid' && !d.facilityBillId && !d.facilitySettlementId && !d.facilityTransactionId;
}
const bookingName = (d: Data) => String(d.amenityName || 'Facility');
const residentName = (d: Data) => String(d.residentName || d.userName || d.name || 'Resident');
const unitName = (d: Data) => [d.buildingName, d.flatLabel || d.unitLabel || d.flatNumber || d.flatId].filter(Boolean).join(' · ');
const money = (n: number) => '₹' + (n / 100).toFixed(2);

type Receipt = {id:string; bookingId:string; residentId:string; amountMinor:number; paymentReference:string; receivedAtMs:number; refund?:{payoutReference:string; payoutAtMs:number}};
export function FacilityReconciliation({session,onChanged,bookings,bookingsLoading,bookingsError,initialBookingId}:{session:Session;onChanged:()=>void;bookings:Row[];bookingsLoading:boolean;bookingsError:boolean;initialBookingId:string}) {
  const [search,setSearch]=useState('');
  const [historyFilter,setHistoryFilter]=useState('all');
  const [showForm,setShowForm]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [rows,setRows]=useState<Receipt[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [refund,setRefund]=useState<Receipt|null>(null);
  const [bookingId,setBookingId]=useState(initialBookingId),[amount,setAmount]=useState(''),[method,setMethod]=useState('upi'),[reference,setReference]=useState(''),[at,setAt]=useState(''),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false);
  const lock=useRef(false);
  const communityId=session.community?.id;
  const eligible=bookings.filter(b=>eligibleExpiredBooking(b.data));
  const selected=eligible.find(b=>b.id===bookingId);
  const matching=eligible.filter(b=>[b.id,bookingName(b.data),residentName(b.data),unitName(b.data)].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const visibleRows=rows.filter(r=>historyFilter==='all'||(historyFilter==='refunded'?!!r.refund:!r.refund));
  const received=rows.reduce((n,r)=>n+r.amountMinor,0);
  const refunded=rows.reduce((n,r)=>n+(r.refund?r.amountMinor:0),0);
  async function load(){
    setLoaded(false);
    if(!communityId)return;
    await currentAuthority(session);
    const result=await call<{receipts:Receipt[]}>('listUnreportedFacilityReceipts',{communityId});
    setRows(result.receipts);setLoaded(true);
  }
  useEffect(()=>{void load().catch(e=>setError(String(e)));},[communityId]);
  useEffect(()=>{setBookingId(initialBookingId);setShowForm(false);setRefund(null);},[initialBookingId]);
  function reset(){setShowForm(false);setRefund(null);setBookingId('');setAmount('');setReference('');setAt('');setReason('');setConfirmed(false);}
  async function save(){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      await currentAuthority(session);
      const ms=new Date(at).getTime();
      const minor=Math.round(Number(amount)*100);
      if(!confirmed||!reference.trim()||!reason.trim()||!Number.isFinite(ms)||ms>Date.now())throw Error('Confirm the actual transaction and complete all fields.');
      if(refund)await call('confirmUnreportedFacilityRefund',{receiptId:refund.id,payoutMethod:method,payoutReference:reference.trim(),payoutAtMs:ms,payoutCompleted:true,reason:reason.trim()});
      else {
        if(!selected||!/^\d+(\.\d{1,2})?$/.test(amount)||!Number.isSafeInteger(minor)||minor<=0)throw Error('Select an eligible expired booking and enter the actual amount.');
        await call('recordUnreportedFacilityReceipt',{bookingId:bookingId.trim(),amountMinor:minor,paymentMethod:method,paymentReference:reference.trim(),receivedAtMs:ms,paymentReceived:true,reason:reason.trim()});
      }
      reset();await load();onChanged();
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;setBusy(false);}
  }
  return <section id="facility-reconciliation" className="financial-report reports-section reconciliation-section" aria-labelledby="reconciliation-title">
    <header className="financial-report-header"><div><p className="eyebrow">Refundable liabilities</p><h2 id="reconciliation-title">Expired Booking — Payment &amp; Refund Management</h2>
    <p>Use this section only when money was received against an expired, unsettled reservation. Verify the actual receipt, record it as refundable, then confirm the full refund after returning the money externally. The booking remains expired. Ordinary paid booking cancellations use the existing booking refund process.</p></div>
    <button className="outline-link" type="button" disabled={busy} onClick={()=>void load().catch(e=>setError(String(e)))}>Refresh reconciliation</button></header>
    {error&&<p role="alert">{error}</p>}
    {loaded&&<div className="financial-report-kpis">{[['Total received',received],['Refund pending',received-refunded],['Total refunded',refunded]].map(([label,value])=><article className="financial-report-kpi" key={String(label)}><span>{label}</span><strong>{money(Number(value))}</strong></article>)}</div>}
    <p className="financial-report-disclosure">Reconciliation totals cover all community history.</p>
    {!refund&&<div className="financial-report-card reconciliation-selector">
      <h3>1. Select expired booking</h3>
      <label>Search booking ID, resident, unit or facility<input value={search} disabled={busy} onChange={e=>setSearch(e.target.value)}/></label>
      {bookingsLoading?<p role="status">Loading bookings…</p>:bookingsError?<p role="alert">Bookings unavailable.</p>:<label>Eligible expired bookings<select value={bookingId} disabled={busy} onChange={e=>{setBookingId(e.target.value);setShowForm(false);setConfirmed(false);setAmount('');setReference('');setAt('');setReason('');}}>
        <option value="">Select booking</option>
        {selected&&!matching.some(b=>b.id===selected.id)&&<option value={selected.id}>{bookingName(selected.data)} · {selected.id.slice(0,8).toUpperCase()}</option>}
        {matching.map(b=><option key={b.id} value={b.id}>{bookingName(b.data)} · {residentName(b.data)} · {unitName(b.data)} · {b.id.slice(0,8).toUpperCase()}</option>)}
      </select></label>}
      {selected&&<div className="reconciliation-booking-summary"><strong>{bookingName(selected.data)} · Expired</strong><p>{residentName(selected.data)} · {unitName(selected.data)}</p><p>{facilityBookingDate(selected.data.bookingDateKey)} · {facilityTimeSlot(selected.data.timeSlot)} · Booking amount {money(Number(selected.data.amountMinor||0))}</p><Link to={'/bookings?record='+encodeURIComponent(selected.id)}>View original booking · {selected.id.slice(0,8).toUpperCase()}</Link></div>}
      {!selected&&initialBookingId&&!bookingsLoading&&<p>Linked booking is unavailable or not eligible.</p>}
      <button className="primary" type="button" disabled={!selected||busy||!loaded||bookingsLoading||bookingsError} onClick={()=>setShowForm(true)}>Record actual payment received</button>
    </div>}
    {(showForm||refund)&&<form onSubmit={e=>{e.preventDefault();void save();}}>
      <fieldset className="reconciliation-fields" disabled={busy}>
        <legend>{refund?'Confirm full refund':'Record unreported receipt'}</legend>
        {refund?<p>Refund ₹{(refund.amountMinor/100).toFixed(2)} · Booking {refund.bookingId}</p>:<>
          <p>2. Record actual receipt for {selected ? bookingName(selected.data) : "selected booking"} · {bookingId.slice(0,8).toUpperCase()}</p>
          <label>Actual amount (INR)<input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
        </>}
        <label>Method<select value={method} onChange={e=>setMethod(e.target.value)}><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option></select></label>
        <label>Actual transaction reference / cash voucher<input required maxLength={200} value={reference} onChange={e=>setReference(e.target.value)}/></label>
        <label>Actual date and time (local)<input required type="datetime-local" value={at} onChange={e=>setAt(e.target.value)}/></label>
        <label>Reason<input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <label className="reconciliation-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm the money was actually {refund?'refunded':'received'}.</label>
        <div className="reconciliation-actions"><button className="primary" type="submit" disabled={!confirmed||(!refund&&!selected)}>{busy?'Saving…':refund?'Confirm refund':'Record receipt'}</button>
        <button className="outline-link" type="button" onClick={reset}>Cancel</button></div>
      </fieldset>
    </form>}
    <div className="reconciliation-history"><h3>Payment &amp; refund history</h3><label>Filter history<select value={historyFilter} onChange={e=>setHistoryFilter(e.target.value)}><option value="all">All records</option><option value="pending">Refund pending</option><option value="refunded">Refunded</option></select></label>
    {loaded&&visibleRows.length===0&&<p>No matching reconciliation records.</p>}
    {visibleRows.map(r=><article className="financial-report-card" key={r.id}>
      <p><Link to={'/bookings?record='+encodeURIComponent(r.bookingId)}>Booking {r.bookingId.slice(0,8).toUpperCase()}</Link> · {residentName(bookings.find(b=>b.id===r.bookingId)?.data||{})} · Resident {r.residentId} · ₹{(r.amountMinor/100).toFixed(2)} · {r.refund?'Refunded':'Refund due'}</p>
      <p>Receipt: {r.paymentReference} · {new Date(r.receivedAtMs).toLocaleString()}</p>
      {r.refund?<p>Refund: {r.refund.payoutReference} · {new Date(r.refund.payoutAtMs).toLocaleString()}</p>:<button className="outline-link" type="button" disabled={busy} onClick={()=>{reset();setRefund(r);document.getElementById('facility-reconciliation')?.scrollIntoView({block:'start'});}}>Record full refund</button>}
    </article>)}</div>
  </section>;
}
