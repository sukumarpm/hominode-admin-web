import { useEffect, useState } from 'react';
import { Card } from './components';
import { call } from './firebase';
import { useAuth } from './session';

type Obligation={installment:number;amountMinor:number;verifiedPaidMinor:number;outstandingMinor:number;dueAtMs:number;originalDueAtMs:number;extendedDueAtMs:number|null;overdue:boolean;paymentStatus:string};
type Row={conversionPlanId?:string;conversionEffectiveAtMs?:number;communityId:string;communityName:string;planId:string|null;status:string|null;recordType:'commercial'|'legacy'|'unassigned'|'invalid';startsAtMs:number|null;endsAtMs:number|null;renewalMode:string|null;paymentSchedule:string|null;totalMinor:number|null;verifiedPaidMinor:number|null;outstandingMinor:number|null;overdueMinor:number|null;obligations:Obligation[]};
type Report={asOfMs:number;rows:Row[];conversionDues?:Row[]};
const money=(n:number|null)=>n===null?'—':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
const date=(n:number|null)=>n===null?'—':new Date(n).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'});
const day=86400000;
const pageSize=10;
const label=(s:string|null)=>s?s.replaceAll('_',' ').replace(/^./,x=>x.toUpperCase()):'—';
const schedule=(r:Row)=>r.paymentSchedule==='none'?'Not required':label(r.paymentSchedule);
const paymentName=(r:Row,o:Obligation)=>(r.status==='conversion_scheduled'?'Conversion · ':'')+(r.paymentSchedule==='yearly'?'Annual payment':o.installment===1?'First half-yearly payment':'Second half-yearly payment');
const nextDue=(r:Row)=>r.obligations.filter(o=>o.outstandingMinor>0).sort((a,b)=>a.dueAtMs-b.dueAtMs)[0];
const status=(r:Row)=>r.recordType!=='commercial'?label(r.recordType):r.planId==='promotional'?'Free':r.overdueMinor!>0?'Overdue':r.outstandingMinor!>0?'Pending':'Paid';
type Cell=string|number|null;
// CSV is Excel-compatible. Guard spreadsheet formula injection in text cells.
function csvCell(v:Cell){const s=v===null?'':String(v);const safe=typeof v==='string'&&/^[\s]*[=+\-@\t\r]/.test(s)?"'"+s:s;return '"'+safe.replaceAll('"','""')+'"';}
function exportCsv(headers:string[],rows:Cell[][],name:string){
  const body=[headers,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\ufeff',body],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=name+'.csv';a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function SubscriptionReportsPage(){
  const {session}=useAuth();
  if(session?.role!=='superAdmin')return <p role="alert">Super Admin access is required.</p>;
  return <SubscriptionReports/>;
}
function SubscriptionReports(){
  const [report,setReport]=useState<Report|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const [view,setView]=useState<'communities'|'dues'>('communities');
  const [search,setSearch]=useState(''),[plan,setPlan]=useState('all'),[payment,setPayment]=useState('all'),[windowDays,setWindowDays]=useState('all'),[from,setFrom]=useState(''),[to,setTo]=useState(''),[dateType,setDateType]=useState<'due'|'expiry'>('due'),[page,setPage]=useState(0);
  useEffect(()=>{let active=true;setLoading(true);setError('');setReport(null);
    void call<Report>('getCommercialSubscriptionReport').then(r=>{if(active){setReport(r);setPage(0);}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Unable to load subscription report.');}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[revision]);
  const now=report?.asOfMs??Date.now();
  const low=from?Date.parse(from+'T00:00:00+05:30'):-Infinity;
  const high=to?Date.parse(to+'T23:59:59.999+05:30'):Infinity;
  const validRange=low<=high;
  const dateFilter=windowDays!=='all'||!!from||!!to;
  function matchesDate(ms:number|null){
    if(!dateFilter)return true;
    return ms!==null&&validRange&&ms>=low&&ms<=high&&(windowDays==='all'||(ms>=now&&ms<=now+Number(windowDays)*day));
  }
  const matchesBase=(r:Row)=>(!search.trim()||(r.communityName+' '+r.communityId).toLowerCase().includes(search.trim().toLowerCase()))&&(plan==='all'||(plan==='unassigned'?r.recordType==='unassigned':plan==='legacy'?r.recordType==='legacy':r.planId===plan&&r.recordType==='commercial'));
  const base=(report?.rows??[]).filter(matchesBase);
  const dueBase=[...base,...(report?.conversionDues??[]).filter(matchesBase)];
  function matchesPayment(o:Obligation){return payment==='all'||(payment==='outstanding'&&o.outstandingMinor>0)||(payment==='overdue'&&o.overdue)||(payment==='upcoming'&&o.outstandingMinor>0&&!o.overdue)||(payment==='paid'&&o.outstandingMinor===0);}
  function matchesCommunityPayment(r:Row){if(payment==='all')return true;if(r.recordType!=='commercial')return false;if(payment==='paid')return r.planId!=='promotional'&&r.outstandingMinor===0;return r.obligations.some(matchesPayment);}
  const communities=base.filter(r=>matchesCommunityPayment(r)&&(!dateFilter||(dateType==='expiry'?matchesDate(r.endsAtMs):r.obligations.some(o=>o.outstandingMinor>0&&matchesPayment(o)&&matchesDate(o.dueAtMs)))));
  const dues=dueBase.flatMap(r=>r.obligations.filter(o=>matchesPayment(o)&&matchesDate(dateType==='expiry'?r.endsAtMs:o.dueAtMs)).map(o=>({r,o}))).sort((a,b)=>a.o.dueAtMs-b.o.dueAtMs||a.r.communityId.localeCompare(b.r.communityId)||a.o.installment-b.o.installment);
  const totalRows=view==='communities'?communities.length:dues.length;
  const pages=Math.max(1,Math.ceil(totalRows/pageSize)),activePage=Math.min(page,pages-1),offset=activePage*pageSize;
  const sum=(key:'totalMinor'|'verifiedPaidMinor'|'outstandingMinor'|'overdueMinor')=>communities.reduce((n,r)=>n+(r[key]??0),0);
  const selectedDues=dues.reduce((n,{o})=>n+o.outstandingMinor,0);
  const exportReport=()=>{
    if(view==='communities')exportCsv(['Community','Community ID','Record type','Plan','Subscription status','Start','Expiry','Schedule','Contract amount INR','Verified paid INR','Outstanding INR','Overdue INR','Next due','Renewal mode','Payment status'],communities.map(r=>[r.communityName,r.communityId,r.recordType,r.planId,r.status,date(r.startsAtMs),date(r.endsAtMs),schedule(r),r.totalMinor===null?null:r.totalMinor/100,r.verifiedPaidMinor===null?null:r.verifiedPaidMinor/100,r.outstandingMinor===null?null:r.outstandingMinor/100,r.overdueMinor===null?null:r.overdueMinor/100,date(nextDue(r)?.dueAtMs??null),r.conversionPlanId?'Conversion to '+label(r.conversionPlanId)+' · '+date(r.conversionEffectiveAtMs??null):r.renewalMode,status(r)]),'hominode-subscription-overview');
    else exportCsv(['Community','Community ID','Plan','Contract expiry','Schedule','Payment','Amount INR','Verified paid INR','Outstanding INR','Original due','Effective due','Status','Renewal mode'],dues.map(({r,o})=>[r.communityName,r.communityId,r.planId,date(r.endsAtMs),schedule(r),paymentName(r,o),o.amountMinor/100,o.verifiedPaidMinor/100,o.outstandingMinor/100,date(o.originalDueAtMs),date(o.dueAtMs),label(o.paymentStatus),r.renewalMode]),'hominode-subscription-dues');
  };
  function reset(){setPage(0);}
  const invalidCount=communities.filter(r=>r.recordType==='invalid').length;
  return <Card title="Subscription Reports">
    <p>Current subscription contracts across all communities. Payment dues also includes initial payments for scheduled Promotional conversions. Historical contracts and resident maintenance bills are excluded.</p>
    <div className="button-row"><button type="button" disabled={loading} onClick={()=>setRevision(n=>n+1)}>Refresh report</button><button type="button" disabled={loading||!report||!totalRows} onClick={exportReport}>Export for Excel (CSV)</button></div>
    {loading&&<p role="status">Loading subscription report…</p>}{error&&<p role="alert">{error}</p>}
    {report&&<>
      <p>As of {new Date(report.asOfMs).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} (India time).</p>
      <div className="button-row"><button type="button" className={view==='communities'?'primary':''} aria-pressed={view==='communities'} onClick={()=>{setView('communities');reset();}}>Community overview</button><button type="button" className={view==='dues'?'primary':''} aria-pressed={view==='dues'} onClick={()=>{setView('dues');reset();}}>Payment dues</button></div>
      <div className="commercial-subscription-inputs" style={{marginTop:12}}>
        <label>Community<input value={search} placeholder="Name or ID" onChange={e=>{setSearch(e.target.value);reset();}}/></label>
        <label>Plan<select value={plan} onChange={e=>{setPlan(e.target.value);reset();}}><option value="all">All plans</option><option value="essential">Essential</option><option value="premium">Premium</option><option value="promotional">Promotional</option><option value="legacy">Legacy</option><option value="unassigned">Unassigned</option></select></label>
        <label>Payment status<select value={payment} onChange={e=>{setPayment(e.target.value);reset();}}><option value="all">All statuses</option><option value="outstanding">Outstanding</option><option value="upcoming">Upcoming</option><option value="overdue">Overdue</option><option value="paid">Paid</option></select></label>
        <label>Date filter applies to<select value={dateType} onChange={e=>{setDateType(e.target.value as typeof dateType);reset();}}><option value="due">Payment deadline</option><option value="expiry">Contract expiry</option></select></label>
        <label>Upcoming window<select value={windowDays} onChange={e=>{setWindowDays(e.target.value);reset();}}><option value="all">Any time</option>{[7,15,30,60].map(n=><option key={n} value={n}>Next {n} days</option>)}</select></label>
        <label>From<input type="date" value={from} onChange={e=>{setFrom(e.target.value);reset();}}/></label><label>To<input type="date" value={to} onChange={e=>{setTo(e.target.value);reset();}}/></label>
      </div>
      {!validRange&&<p role="alert">From date must not be later than To date.</p>}
      <button type="button" onClick={()=>{setSearch('');setPlan('all');setPayment('all');setWindowDays('all');setFrom('');setTo('');setDateType('due');reset();}}>Clear filters</button>
      {view==='communities'?<>
        <dl className="commercial-subscription-limits">
          <div><dt>Contract value</dt><dd>{money(sum('totalMinor'))}</dd></div><div><dt>Verified collections</dt><dd>{money(sum('verifiedPaidMinor'))}</dd></div><div><dt>Outstanding</dt><dd>{money(sum('outstandingMinor'))}</dd></div><div><dt>Overdue</dt><dd>{money(sum('overdueMinor'))}</dd></div>
        </dl><p>Totals represent complete current commercial contracts for matching communities. Legacy, unassigned and invalid balances are excluded.{invalidCount>0?' '+invalidCount+' matching record(s) require review.':''}</p>
        <div className="table-wrap"><table className="dues-table" style={{width:'max-content',minWidth:'100%'}}><thead><tr>{['Community','Plan / status','Contract expiry','Schedule','Contract value','Verified paid','Outstanding','Overdue','Next due','Renewal','Payment status'].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead><tbody>
          {communities.slice(offset,offset+pageSize).map(r=><tr key={r.communityId}><td><strong>{r.communityName}</strong><div>{r.communityId}</div></td><td>{label(r.planId)} · {label(r.recordType==='commercial'?r.status:r.recordType)}</td><td>{date(r.endsAtMs)}</td><td>{schedule(r)}</td><td>{money(r.totalMinor)}</td><td>{money(r.verifiedPaidMinor)}</td><td>{money(r.outstandingMinor)}</td><td>{money(r.overdueMinor)}</td><td>{date(nextDue(r)?.dueAtMs??null)}</td><td>{r.conversionPlanId ? 'Conversion to '+label(r.conversionPlanId)+' · '+date(r.conversionEffectiveAtMs??null) : label(r.renewalMode)}</td><td>{status(r)}</td></tr>)}
        </tbody></table></div>
      </>:<>
        <p>Outstanding on matching installments: <strong>{money(selectedDues)}</strong>. Each installment is counted once.</p>
        <div className="table-wrap"><table className="dues-table" style={{width:'max-content',minWidth:'100%'}}><thead><tr>{['Community','Plan / payment','Contract expiry','Amount','Verified paid','Outstanding','Original due','Effective due','Status','Renewal'].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{dues.slice(offset,offset+pageSize).map(({r,o})=><tr key={r.communityId+'/'+o.installment}><td><strong>{r.communityName}</strong><div>{r.communityId}</div></td><td>{label(r.planId)} · {paymentName(r,o)}</td><td>{date(r.endsAtMs)}</td><td>{money(o.amountMinor)}</td><td>{money(o.verifiedPaidMinor)}</td><td>{money(o.outstandingMinor)}</td><td>{date(o.originalDueAtMs)}</td><td>{date(o.dueAtMs)}{o.extendedDueAtMs!==null&&<div>Extended</div>}</td><td>{label(o.paymentStatus)}</td><td>{label(r.renewalMode)}</td></tr>)}</tbody></table></div>
      </>}
      {!totalRows&&<p>No matching records.</p>}
      <div className="button-row"><span>{totalRows?offset+1:0}–{Math.min(offset+pageSize,totalRows)} of {totalRows}</span><button type="button" disabled={activePage===0} onClick={()=>setPage(activePage-1)}>Previous</button><span>Page {activePage+1} of {pages}</span><button type="button" disabled={activePage+1>=pages} onClick={()=>setPage(activePage+1)}>Next</button></div>
    </>}
  </Card>;
}
