import { useEffect, useState } from 'react';
import { call } from './firebase';

type Settings = {mode:'manual'|'automatic'; discountBps:number; paymentSchedule:'yearly'|'half-yearly'};
type Quote = {settings:Settings; configured:boolean; outstandingMinor:number; quoteToken:string; contract:{
  startsAtMs:number; endsAtMs:number; price:{annualPriceMinor:number;discountMinor:number;surchargeMinor:number;totalMinor:number};
  obligations:{installment:number;amountMinor:number;originalDueAtMs:number}[];
}};
const date=(ms:number)=>new Date(ms).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'});
const money=(minor:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(minor/100);

export function SubscriptionRenewalSettings({communityId,contractStartsAtMs,contractEndsAtMs,onActivated,onChanged,disabled}:{
  communityId:string;contractStartsAtMs:number;contractEndsAtMs:number;onActivated:()=>void;onChanged?:()=>void;disabled:boolean;
}) {
  const [saved,setSaved]=useState<Quote|null>(null);
  const [quote,setQuote]=useState<Quote|null>(null);
  const [mode,setMode]=useState<Settings['mode']>('manual');
  const [schedule,setSchedule]=useState<Settings['paymentSchedule']>('yearly');
  const [discount,setDiscount]=useState('0');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [refresh,setRefresh]=useState(0);
  const base={communityId,contractStartsAtMs};
  const discountBps=Math.round(Number(discount)*100);
  const valid=/^\d+(\.\d{1,2})?$/.test(discount.trim()) && discountBps>=0 && discountBps<=10000;
  const dirty=!!saved && (mode!==saved.settings.mode || schedule!==saved.settings.paymentSchedule || discountBps!==saved.settings.discountBps);
  useEffect(()=>{
    let active=true;
    setLoading(true);setError('');setQuote(null);setSaved(null);
    void call<Quote>('configureCommercialSubscriptionRenewal',{communityId,contractStartsAtMs,action:'get'})
      .then(r=>{if(!active)return;setSaved(r);setQuote(r);setMode(r.settings.mode);setSchedule(r.settings.paymentSchedule);setDiscount(String(r.settings.discountBps/100));})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'Renewal settings could not be loaded.');})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[communityId,contractStartsAtMs,refresh]);
  useEffect(()=>{
    if(!saved||loading||busy||!valid)return;
    if(!dirty){setQuote(saved);return;}
    let active=true;
    setQuote(null);
    const timer=window.setTimeout(()=>{
      void call<Quote>('configureCommercialSubscriptionRenewal',{communityId,contractStartsAtMs,action:'preview',mode,paymentSchedule:schedule,discountBps})
        .then(r=>{if(active){setQuote(r);setError('');}})
        .catch(e=>{if(active)setError(e instanceof Error?e.message:'Renewal quote could not be loaded.');});
    },300);
    return()=>{active=false;window.clearTimeout(timer);};
  },[saved,loading,busy,valid,dirty,communityId,contractStartsAtMs,mode,schedule,discountBps]);
  async function save(){
    if(!valid||busy||!quote)return;
    if(!window.confirm(mode==='automatic'?'Enable automatic renewal at expiry when all obligations are settled, using the standard pricing at activation?':'Save manual renewal settings? The current contract will remain unchanged.'))return;
    setBusy(true);setError('');setMessage('');
    try{
      const r=await call<Quote>('configureCommercialSubscriptionRenewal',{...base,action:'save',mode,paymentSchedule:schedule,discountBps});
      setSaved(r);setQuote(r);setMessage(mode==='automatic'?'Automatic renewal settings saved.':'Manual renewal prepared. You can edit the settings before activation.');
      onChanged?.();
    }catch(e){setError(e instanceof Error?e.message:'Renewal settings could not be saved.');}
    finally{setBusy(false);}
  }
  async function activate(){
    if(!saved?.configured||dirty||!quote||busy)return;
    if(!window.confirm('Activate the next subscription contract for '+money(quote.contract.price.totalMinor)+'?'))return;
    setBusy(true);setError('');setMessage('');
    try{
      const r=await call<{state:string}>('configureCommercialSubscriptionRenewal',{...base,action:'activate',quoteToken:quote.quoteToken});
      if(r.state!=='activated')throw Error('Renewal activation could not be confirmed.');
      onActivated();
    }catch(e){setError(e instanceof Error?e.message:'Renewal could not be activated.');}
    finally{setBusy(false);}
  }
  const locked=disabled||busy||loading;
  const expired=Date.now()>=contractEndsAtMs;
  return <section className="commercial-subscription-editor">
    <div className="commercial-subscription-heading"><h4>Renewal</h4><button type="button" disabled={locked} onClick={()=>{if(!dirty||window.confirm('Discard unsaved changes and refresh pricing?'))setRefresh(n=>n+1);}}>Refresh renewal pricing</button></div>
    {loading&&<p role="status">Loading renewal settings…</p>}
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    {saved&&<>
      <p>{saved.configured?(saved.settings.mode==='automatic'?'Automatic renewal enabled':'Manual renewal prepared'):'No renewal settings saved. Manual renewal is the default.'}</p>
      <fieldset disabled={locked} style={{border:0,padding:0,minWidth:0}}>
        <label>Renewal mode<select value={mode} onChange={e=>{setQuote(null);setMode(e.target.value as Settings['mode']);}}><option value="manual">Manual renewal</option><option value="automatic">Automatic renewal</option></select></label>
        <label>Renewal payment schedule<select value={schedule} onChange={e=>{setQuote(null);setSchedule(e.target.value as Settings['paymentSchedule']);}}><option value="yearly">Yearly</option><option value="half-yearly">Half-yearly</option></select></label>
        <label>Renewal discount (%)<input inputMode="decimal" value={discount} onChange={e=>{setQuote(null);setDiscount(e.target.value);}}/></label>
      </fieldset>
      {!valid&&<p role="alert">Enter a discount between 0 and 100 with up to two decimal places.</p>}
      <p>Pricing is retrieved from central Subscription Pricing. The current contract is not repriced. The next contract price is finalized at activation.</p>
      {quote&&valid?<><dl className="commercial-subscription-limits">
        <div><dt>Renewal start</dt><dd>{date(quote.contract.startsAtMs)}</dd></div><div><dt>Renewal end</dt><dd>{date(quote.contract.endsAtMs)}</dd></div>
        <div><dt>Standard annual price</dt><dd>{money(quote.contract.price.annualPriceMinor)}</dd></div><div><dt>Discount</dt><dd>{money(quote.contract.price.discountMinor)}</dd></div><div><dt>Surcharge</dt><dd>{money(quote.contract.price.surchargeMinor)}</dd></div><div><dt>Estimated renewal total</dt><dd><strong>{money(quote.contract.price.totalMinor)}</strong></dd></div>
      </dl><dl className="commercial-subscription-limits">{quote.contract.obligations.map(o=><div key={o.installment}><dt>{schedule==='yearly'?'Annual payment':o.installment===1?'First half-yearly payment':'Second half-yearly payment'}</dt><dd>{money(o.amountMinor)} · Due {date(o.originalDueAtMs)}</dd></div>)}</dl></>:valid&&<p>Updating renewal estimate…</p>}
      {saved.outstandingMinor>0&&<p>Outstanding {money(saved.outstandingMinor)} must be settled before activation. Settings can still be saved or edited.</p>}
      <p>{mode==='automatic'?'Automatic renewal activates after expiry when current obligations are settled. It does not debit a bank account.':'Super Admin must activate manual renewal at or after expiry.'}</p>
      <div className="button-row">
        <button type="button" className="primary" disabled={locked||!valid||!quote||(saved.configured&&!dirty)} onClick={()=>void save()}>{mode==='automatic'?'Save auto-renewal settings':saved.configured?'Save manual renewal settings':'Prepare manual renewal'}</button>
        {saved.configured&&saved.settings.mode==='manual'&&<button type="button" disabled={locked||dirty||!expired||saved.outstandingMinor>0||!quote} onClick={()=>void activate()}>Activate manual renewal</button>}
      </div>
    </>}
  </section>;
}
