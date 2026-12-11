import { useEffect, useRef, useState } from 'react';
import { call } from './firebase';
import { currentAuthority } from './actions';
import type { Session } from './models';

type Receipt = {id:string; bookingId:string; residentId:string; amountMinor:number; paymentReference:string; receivedAtMs:number; refund?:{payoutReference:string; payoutAtMs:number}};
export function FacilityReconciliation({session,onChanged}:{session:Session;onChanged:()=>void}) {
  const [rows,setRows]=useState<Receipt[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [refund,setRefund]=useState<Receipt|null>(null);
  const [bookingId,setBookingId]=useState(''),[amount,setAmount]=useState(''),[method,setMethod]=useState('upi'),[reference,setReference]=useState(''),[at,setAt]=useState(''),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false);
  const lock=useRef(false);
  const communityId=session.community?.id;
  async function load(){
    if(!communityId)return;
    await currentAuthority(session);
    const result=await call<{receipts:Receipt[]}>('listUnreportedFacilityReceipts',{communityId});
    setRows(result.receipts);
  }
  useEffect(()=>{void load().catch(e=>setError(String(e)));},[communityId]);
  function reset(){setRefund(null);setBookingId('');setAmount('');setReference('');setAt('');setReason('');setConfirmed(false);}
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
        if(!bookingId.trim()||!/^\d+(\.\d{1,2})?$/.test(amount)||!Number.isSafeInteger(minor)||minor<=0)throw Error('Enter the full expired booking ID and actual amount.');
        await call('recordUnreportedFacilityReceipt',{bookingId:bookingId.trim(),amountMinor:minor,paymentMethod:method,paymentReference:reference.trim(),receivedAtMs:ms,paymentReceived:true,reason:reason.trim()});
      }
      reset();await load();onChanged();
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;setBusy(false);}
  }
  return <section id="facility-reconciliation" className="financial-report reports-section reconciliation-section" aria-labelledby="reconciliation-title">
    <header className="financial-report-header"><div><p className="eyebrow">Refundable liabilities</p><h2 id="reconciliation-title">Expired facility payment reconciliation</h2>
    <p>Record only money actually received or refunded. This does not restore a reservation or create facility revenue.</p></div>
    <button className="outline-link" type="button" disabled={busy} onClick={()=>void load().catch(e=>setError(String(e)))}>Refresh reconciliation</button></header>
    {error&&<p role="alert">{error}</p>}
    <form onSubmit={e=>{e.preventDefault();void save();}}>
      <fieldset className="reconciliation-fields" disabled={busy}>
        <legend>{refund?'Confirm full refund':'Record unreported receipt'}</legend>
        {refund?<p>Refund ₹{(refund.amountMinor/100).toFixed(2)} · Booking {refund.bookingId}</p>:<>
          <label>Full booking ID<input required value={bookingId} onChange={e=>setBookingId(e.target.value)}/></label>
          <label>Actual amount (INR)<input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
        </>}
        <label>Method<select value={method} onChange={e=>setMethod(e.target.value)}><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option></select></label>
        <label>Actual transaction reference / cash voucher<input required maxLength={200} value={reference} onChange={e=>setReference(e.target.value)}/></label>
        <label>Actual date and time (local)<input required type="datetime-local" value={at} onChange={e=>setAt(e.target.value)}/></label>
        <label>Reason<input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <label className="reconciliation-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm the money was actually {refund?'refunded':'received'}.</label>
        <div className="reconciliation-actions"><button className="primary" type="submit" disabled={!confirmed}>{busy?'Saving…':refund?'Confirm refund':'Record receipt'}</button>
        {refund&&<button className="outline-link" type="button" onClick={reset}>Cancel</button>}</div>
      </fieldset>
    </form>
    <div className="reconciliation-history"><h3>Reconciliation history</h3>
    {rows.length===0&&<p>No reconciliation records.</p>}
    {rows.map(r=><article className="financial-report-card" key={r.id}>
      <p>Booking {r.bookingId} · Resident {r.residentId} · ₹{(r.amountMinor/100).toFixed(2)} · {r.refund?'Refunded':'Refund due'}</p>
      <p>Receipt: {r.paymentReference} · {new Date(r.receivedAtMs).toLocaleString()}</p>
      {r.refund?<p>Refund: {r.refund.payoutReference} · {new Date(r.refund.payoutAtMs).toLocaleString()}</p>:<button className="outline-link" type="button" disabled={busy} onClick={()=>{reset();setRefund(r);document.getElementById('facility-reconciliation')?.scrollIntoView({block:'start'});}}>Record full refund</button>}
    </article>)}</div>
  </section>;
}
