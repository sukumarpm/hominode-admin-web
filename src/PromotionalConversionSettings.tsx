import { useEffect, useState } from 'react';
import { call } from './firebase';

type Contract = {planId:string;startsAtMs:number;endsAtMs:number;price:{annualPriceMinor:number;discountMinor:number;surchargeMinor:number;totalMinor:number;paymentSchedule:string};obligations:{installment:number;amountMinor:number;originalDueAtMs:number;verifiedPaidMinor:number}[]};
type Saved = {effectiveAtMs:number;contract:Contract};
type Result = {minimumStartAtMs:number;conversion?:Saved|null;contract?:Contract;quoteToken?:string};
const date=(ms:number)=>new Date(ms).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'});
const inputDate=(ms:number)=>new Date(ms+19800000).toISOString().slice(0,10);
const money=(minor:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(minor/100);
const errorText=(e:unknown)=>e instanceof Error?e.message:'Conversion could not be loaded.';
export function PromotionalConversionSettings({communityId}:{communityId:string}) {
  const [minimum,setMinimum]=useState('');
  const [effective,setEffective]=useState('');
  const [plan,setPlan]=useState('essential');
  const [schedule,setSchedule]=useState('yearly');
  const [discount,setDiscount]=useState('0');
  const [saved,setSaved]=useState<Saved|null>(null);
  const [quote,setQuote]=useState<Result|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let active=true;
    setLoading(true);setQuote(null);setError('');
    void call<Result>('configurePromotionalConversion',{communityId,action:'get'}).then(r=>{
      if(!active)return;
      const min=inputDate(r.minimumStartAtMs);
      setMinimum(min);setEffective(min);setSaved(r.conversion??null);
    }).catch(e=>{if(active)setError(errorText(e));}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[communityId,refresh]);
  const discountBps=Math.round(Number(discount)*100);
  const valid=!!minimum&&effective>=minimum&&/^\d+(\.\d{1,2})?$/.test(discount.trim())&&discountBps>=0&&discountBps<=10000;
  async function submit(action:'preview'|'save'){
    if(!valid||busy)return;
    if(action==='save'&&(!quote?.quoteToken||!window.confirm('Schedule this paid conversion? The Promotional plan remains active until the effective date and first payment verification.')))return;
    setBusy(true);setError('');
    try{
      const r=await call<Result>('configurePromotionalConversion',{communityId,action,planId:plan,paymentSchedule:schedule,discountBps,startsAtMs:Date.parse(effective+'T00:00:00+05:30'),...(action==='save'?{quoteToken:quote?.quoteToken}:{})});
      setMinimum(inputDate(r.minimumStartAtMs));
      if(action==='save'){setSaved(r.conversion??null);setQuote(null);}else setQuote(r);
    }catch(e){setQuote(null);setError(errorText(e));}
    finally{setBusy(false);}
  }
  const contract=saved?.contract??quote?.contract;
  const first=contract?.obligations[0];
  return <section className="commercial-subscription-editor">
    <div className="commercial-subscription-heading"><h4>Promotional conversion</h4><button type="button" disabled={busy||loading} onClick={()=>setRefresh(n=>n+1)}>Refresh conversion</button></div>
    {loading&&<p role="status">Loading conversion…</p>}{error&&<p role="alert">{error}</p>}
    {!loading&&minimum&&<>
      <p>Promotional access continues until the scheduled date and the first payment is verified. If payment is verified late, the paid year starts at verification.</p>
      {saved?<p><strong>Conversion scheduled</strong> · {first&&first.verifiedPaidMinor===first.amountMinor?'Initial payment settled; awaiting activation date.':'Awaiting initial payment verification.'}</p>:<>
        <fieldset disabled={busy} style={{border:0,padding:0,minWidth:0}}>
          <label>Paid plan<select value={plan} onChange={e=>{setPlan(e.target.value);setQuote(null);}}><option value="essential">Essential</option><option value="premium">Premium</option></select></label>
          <label>Effective date (India time)<input type="date" min={minimum} value={effective} onChange={e=>{setEffective(e.target.value);setQuote(null);}}/></label>
          <label>Payment schedule<select value={schedule} onChange={e=>{setSchedule(e.target.value);setQuote(null);}}><option value="yearly">Yearly</option><option value="half-yearly">Half-yearly</option></select></label>
          <label>Discount (%)<input inputMode="decimal" value={discount} onChange={e=>{setDiscount(e.target.value);setQuote(null);}}/></label>
        </fieldset>
        <p>Minimum effective date: {date(Date.parse(minimum+'T00:00:00+05:30'))}. Central pricing and existing explicit capacity overrides are used.</p>
      </>}
      {contract&&<dl className="commercial-subscription-limits">
        <div><dt>Target plan</dt><dd>{contract.planId==='premium'?'Premium':'Essential'}</dd></div>
        <div><dt>Scheduled start</dt><dd>{date(contract.startsAtMs)}</dd></div><div><dt>Estimated expiry</dt><dd>{date(contract.endsAtMs)}</dd></div>
        <div><dt>Standard annual price</dt><dd>{money(contract.price.annualPriceMinor)}</dd></div><div><dt>Discount</dt><dd>{money(contract.price.discountMinor)}</dd></div><div><dt>Surcharge</dt><dd>{money(contract.price.surchargeMinor)}</dd></div><div><dt>Contract amount</dt><dd>{money(contract.price.totalMinor)}</dd></div>
        {contract.obligations.map(o=><div key={o.installment}><dt>{contract.price.paymentSchedule==='yearly'?'Annual payment':o.installment===1?'First half-yearly payment':'Second half-yearly payment (estimated)'}</dt><dd>{money(o.amountMinor)} · Due {date(o.originalDueAtMs)} · Verified {money(o.verifiedPaidMinor)}</dd></div>)}
      </dl>}
      {!saved&&<div className="button-row"><button type="button" disabled={!valid||busy} onClick={()=>void submit('preview')}>Preview conversion</button><button type="button" className="primary" disabled={!valid||busy||!quote?.quoteToken} onClick={()=>void submit('save')}>Schedule conversion</button></div>}
    </>}
  </section>;
}
