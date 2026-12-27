import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, useLive, when } from './api.ts';
import { Bubbles, Mark } from './chat.tsx';
import { LANG, REASON } from './names.ts';
import { Run } from './run.tsx';
import { CopyEvidence, Receipt, Sides } from './sides.tsx';

const OUTCOME: Record<string, string> = { reattempt: 'Re-attempt booked', address_updated: 'Address fixed, no slot yet', prepaid: 'Online payment, no slot yet', rto: 'Return confirmed', opted_out: 'Opted out', abuse: 'Closed politely', no_reply: 'No reply', handled_elsewhere: 'Handled elsewhere' };
const VIEWS = [['', 'All'], ['attention', 'Needs the desk'], ['disputes', 'Disputed'], ['active', 'In chat'], ['human', 'With the desk'], ['closed', 'Closed'], ['new', 'Not contacted'], ['opted_out', 'Opted out']];
const EVENT: Record<string, string> = {
  ndr_received: 'Failed delivery received', conversation_started: 'Conversation started', message_in: 'Customer wrote', message_out: 'Message sent', language_set: 'Language changed', read_back: 'Read back to customer',
  customer_confirmed: 'Customer confirmed', write_uncertain: 'TMS reply lost or failed, checking', write_done: 'Written to the TMS', write_rejected: 'TMS refused the update', write_mismatch: 'TMS replayed an old booking, sent again', reminder_sent: 'Reminder sent',
  needs_ops: 'Passed to the desk', story_disputes: 'Customer disputes the courier', story_agrees: 'Customer agrees with the courier', taken_over: 'Desk took over', handed_back: 'Handed back to the agent', desk_action: 'Desk action', opted_out: 'Customer opted out', closed_politely: 'Closed politely',
  pincode_rejected: 'Pincode not accepted', date_rejected: 'Date not accepted', discount_declined: 'Discount or refund declined', not_contacted: 'Not contacted', llm_failed: 'Language model failed, used rules',
};
const status = (c: any): [string, string] => c.needs_ops ? ['Needs the desk', 'warn'] : c.status === 'human' ? [`With ${c.taken_by || 'the desk'}`, 'warn'] : c.outcome ? [OUTCOME[c.outcome] ?? c.outcome, ['reattempt', 'address_updated', 'prepaid'].includes(c.outcome) ? 'good' : 'quiet'] : c.status === 'new' ? ['Not contacted', 'quiet'] : ['In chat', 'live'];

const Face = ({ name }: { name: string }) => <span className="face" aria-hidden>{name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase()}</span>;

export function Console() {
  const me = useLive('/ops/me', 15000);
  if (me.error?.status === 401) return <Login done={me.reload} />;
  if (!me.data) return <div className="empty"><p>{me.error ? me.error.message : 'Loading…'}</p></div>;
  return <Shell me={me.data} reloadMe={me.reload} />;
}

function Login({ done }: { done: () => void }) {
  const [name, setName] = useState(''), [password, setPassword] = useState(''), [problem, setProblem] = useState('');
  async function go(e: FormEvent) { e.preventDefault(); try { await api('/ops/login', { name, password }); done(); } catch (x) { setProblem((x as Error).message); } }
  return (
    <main className="login">
      <section className="pitch">
        <p className="name"><Mark /> Dellivery</p>
        <div><h2>Every failed delivery has two sides</h2><p>The courier reports one. Dellivery asks the customer for the other, books the next attempt and keeps the evidence.</p></div>
        <Receipt c={{ courier_remark: 'Phone switched off, no answer at door', reason_code: 'CUSTOMER_NOT_REACHABLE', story_text: 'कोई नहीं आया, मैं घर पर ही था', claims: ['no_visit', 'was_home'] }}><span>Example</span></Receipt>
      </section>
      <form onSubmit={go}>
      <div><h1>Sign in</h1><p>Delivery rescue desk</p></div>
      <label>ID<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" required /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <button className="primary">Sign in</button>
    </form></main>
  );
}

type Page = 'desk' | 'sides' | 'run';
const PAGES: [Page, string][] = [['desk', 'Desk'], ['sides', 'Two sides'], ['run', 'Live run']];
function Shell({ me, reloadMe }: { me: any; reloadMe: () => Promise<void> }) {
  const read = (): Page => { const p = new URLSearchParams(location.search).get('page'); return p === 'sides' || p === 'run' ? p : 'desk'; };
  const [page, setPage] = useState<Page>(read), [source, setSource] = useState<'live' | 'run'>('live');
  useEffect(() => { const back = () => setPage(read()); addEventListener('popstate', back); return () => removeEventListener('popstate', back); }, []);
  const go = (p: Page, search = p === 'desk' ? '' : `?page=${p}`) => { history.pushState(null, '', search || location.pathname); setPage(p); };
  const nav = <><Mark size={30} /><span className="brand">Dellivery</span><nav className="tabs" aria-label="Pages">{PAGES.map(([k, n]) => <button key={k} aria-current={page === k ? 'page' : undefined} onClick={() => go(k)}>{n}</button>)}</nav></>;
  const who = <span className="who"><Face name={me.name} /><span>{me.name}</span></span>;
  if (page === 'desk') return <Desk me={me} reloadMe={reloadMe} nav={nav} who={who} />;
  return (
    <div className="shell"><header className="top">{nav}<span className="spacer" />{who}</header>
      {page === 'run' ? <Run seeSides={() => { setSource('run'); go('sides'); }} /> : <Sides source={source} setSource={setSource} openCase={(id) => go('desk', `?case=${id}`)} goRun={() => go('run')} />}
    </div>
  );
}

function Desk({ me, reloadMe, nav, who }: { me: any; reloadMe: () => Promise<void>; nav: ReactNode; who: ReactNode }) {
  const q = new URLSearchParams(location.search);
  const [channel, setChannel] = useState(q.get('channel') === 'eval' ? 'eval' : 'live');
  const [f, setF] = useState({ view: q.get('view') ?? '', reason: '', language: '', brand: '', search: '', page: 1 });
  const [open, setOpen] = useState<string | null>(q.get('case')), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF({ ...f, page: 1, ...patch });
  const list = useLive(`/ops/cases?${new URLSearchParams({ channel, ...f, page: String(f.page) })}`, 4000);
  const metrics = useLive(`/ops/metrics?channel=${channel}`, 8000);
  useEffect(() => {
    const p = new URLSearchParams();
    if (channel === 'eval') p.set('channel', 'eval'); if (f.view) p.set('view', f.view); if (open) p.set('case', open);
    history.replaceState(null, '', p.size ? `?${p}` : location.pathname);
  }, [channel, f.view, open]);
  async function run(fn: () => Promise<any>) { setBusy(true); setProblem(''); try { await fn(); } catch (e) { setProblem((e as Error).message); } await Promise.all([list.reload(), metrics.reload()]); setBusy(false); }
  return (
    <div className={`desk ${open ? 'has-open' : ''}`}>
      <header className="top">
        {nav}
        <div className="seg" role="group" aria-label="Source">
          {[['live', 'Live'], ['eval', 'Test hooks']].map(([k, n]) => <button key={k} aria-pressed={channel === k} onClick={() => { setChannel(k); setOpen(null); }}>{n}</button>)}
        </div>
        <span className="spacer" />
        {channel === 'live' && me.live && <>
          <button className={`breaker auto ${me.auto ? 'on' : ''}`} role="switch" aria-checked={me.auto} disabled={busy} title="Messages new failed deliveries within 30 minutes. Failures older than a day wait for you to start them." onClick={() => run(async () => { await api('/ops/auto', { on: !me.auto }); await reloadMe(); })}><i /><span>Auto-message</span></button>
          <button disabled={busy} onClick={() => run(() => api('/ops/contact', { count: 5 }))}>Contact next 5</button>
          <button className="primary" disabled={busy} onClick={() => run(async () => setOpen((await api('/ops/demo', { reason_code: f.reason || undefined, language: f.language || undefined })).id))}>New test delivery</button>
        </>}
        {who}
      </header>
      {!me.live && channel === 'live' && <p className="banner">Set TMS_API_KEY to load failed deliveries. The test hooks work without it.</p>}
      {me.live && me.intake.error && <p className="banner">The last TMS sync failed: {me.intake.error}. It will try again.</p>}
      {problem && <p className="banner bad" role="alert">{problem}</p>}
      <Metrics m={metrics.data} llm={me.llm} />
      <div className="columns">
        <section className="list" aria-label="Deliveries">
          <div className="views" role="group" aria-label="View">{VIEWS.map(([k, n]) => <button key={k} aria-pressed={f.view === k} onClick={() => set({ view: k })}>{n}</button>)}</div>
          <div className="filters">
            <input type="search" aria-label="Search" placeholder="Tracking number or name" value={f.search} onChange={(e) => set({ search: e.target.value })} />
            <Pick label="Reason" value={f.reason} on={(reason) => set({ reason })} options={REASON} />
            <Pick label="Language" value={f.language} on={(language) => set({ language })} options={LANG} />
          </div>
          <ul>
            {list.data?.rows.map((c: any) => { const [t, tone] = status(c); return (
              <li key={c.id}><button className="row" aria-current={open === c.id} onClick={() => setOpen(c.id)}><Face name={c.customer_name || c.brand} /><span className="row-main">
                <span className="row-top"><b>{c.customer_name || c.awb}</b><time>{c.contacted_at ? when(c.last_customer_at ?? c.contacted_at) : ''}</time></span>
                <span className="row-mid">{c.brand}, {REASON[c.reason_code] ?? c.reason_code}{c.language ? `, ${LANG[c.language]}` : ''}</span>
                {c.last_text && <span className="row-text" dir="auto">{c.last_text}</span>}
                <span className="tags"><span className={`tag ${tone}`}>{t}</span>{c.story === 'disputes' && <span className="tag sides">Disputes courier</span>}</span>
              </span></button></li>); })}
          </ul>
          {list.data && !list.data.rows.length && <p className="none">{f.view || f.reason || f.search || f.language ? 'No deliveries match these filters.' : channel === 'eval' ? 'No test conversations yet.' : 'No failed deliveries loaded yet.'}</p>}
          {list.data && list.data.pages > 1 && <nav className="pager"><button disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</button><span>{f.page} of {list.data.pages}</span><button disabled={f.page >= list.data.pages} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</button></nav>}
        </section>
        {open ? <CaseView key={open} id={open} close={() => setOpen(null)} changed={() => { void list.reload(); void metrics.reload(); }} /> : <div className="empty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden><path d="M4 5h16v11H10l-4 3.5V16H4z" /></svg><h2>No delivery selected</h2><p>Choose one to see its chat and timeline.</p></div>}
      </div>
    </div>
  );
}
function Pick({ label, value, on, options }: { label: string; value: string; on: (v: string) => void; options: Record<string, string> }) {
  return <select aria-label={label} value={value} onChange={(e) => on(e.target.value)}><option value="">{label}: any</option>{Object.entries(options).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>;
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
function Metrics({ m, llm }: { m: any; llm: string | null }) {
  const [more, setMore] = useState(false);
  if (!m) return <section className="metrics" aria-busy="true" />;
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '0%');
  const fc = m.first_contact;
  const s = m.median_resolve_s == null ? null : Number(m.median_resolve_s);
  const cells: [string, ReactNode, string][] = [
    ['Contacted', m.contacted, `of ${m.total} failures, ${m.replied} replied`],
    ['First message in 30 min', fc.due ? pct(fc.on_time, fc.due) : 'None yet', fc.due ? `${fc.on_time} of ${fc.due} new failures, usually ${Math.max(1, Math.round((fc.median_s ?? 0) / 60))} min` : fc.auto ? 'waiting for a new failure' : 'counted once Auto-message is on'], ['Resolved', m.resolved, `${m.rto} of them returns`],
    ['Rescued', pct(m.rescued, m.contacted), `${m.rescued} re-attempts booked`], ['Median time to resolve', s == null ? 'None yet' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`, 'target under 2 hours'],
    ['AI cost per rescue', m.rescued && m.llm_calls ? `₹${(m.cost_inr / m.rescued).toFixed(2)}` : '₹0', llm ? (m.llm_calls ? `${m.llm_calls} AI calls, at paid prices. Limit ₹10` : 'AI is on, not needed yet') : 'AI is off, rules only'],
  ];
  return (
    <section className="metrics" aria-label="Metrics">
      <dl>{cells.map(([n, v, d]) => <div key={n} className={n === 'Rescued' ? 'lead' : undefined}><dt>{n}</dt><dd>{v}</dd><small>{d}</small></div>)}</dl>
      <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Hide breakdown' : 'Show breakdown'}</button>
      {more && <div className="breakdown">
        {[['By brand', m.by_brand, {}], ['By reason', m.by_reason, REASON], ['By language', m.by_language, LANG]].map(([title, rows, names]: any) => (
          <table key={title}><caption>{title}</caption><thead><tr><th>Group</th><th>Contacted</th><th>Rescued</th><th>Share</th></tr></thead><tbody>{rows.map((r: any) => <tr key={r.name}><td>{names[r.name] ?? r.name}</td><td>{r.contacted}</td><td>{r.rescued}</td><td>{pct(r.rescued, r.contacted)}</td></tr>)}</tbody></table>))}
        <table><caption>Money and TMS updates</caption><tbody><tr><td>Return freight avoided if every rescue is delivered</td><td>{inr(m.rescued * 150)} to {inr(m.rescued * 200)}</td></tr><tr><td>AI cost so far</td><td>₹{m.cost_inr.toFixed(2)}</td></tr><tr><td>Written</td><td>{m.writes.done}</td></tr><tr><td>Written after a lost or failed reply</td><td>{m.writes.recovered}</td></tr><tr><td>Still trying</td><td>{m.writes.pending}</td></tr><tr><td>Opted out</td><td>{m.opted_out}</td></tr></tbody></table>
      </div>}
    </section>
  );
}

function CaseView({ id, close, changed }: { id: string; close: () => void; changed: () => void }) {
  const { data: d, error, reload } = useLive(`/ops/cases/${id}`, 3000);
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [tms, setTms] = useState<any>(null), [act, setAct] = useState<'reattempt' | 'rto' | null>(null);
  const [date, setDate] = useState(''), [slot, setSlot] = useState('morning');
  if (!d) return <div className="empty"><p>{error ? error.message : 'Loading…'}</p></div>;
  const c = d.case, human = c.status === 'human';
  async function run(path: string, body: object = {}) {
    setBusy(true); setProblem('');
    try { await api(`/ops/cases/${id}/${path}`, body); return true; } catch (e) { setProblem((e as Error).message); return false; } finally { await reload(); changed(); setBusy(false); }
  }
  async function say(e: FormEvent) { e.preventDefault(); if (text.trim() && (await run('say', { text }))) setText(''); }
  async function check() { setBusy(true); setProblem(''); try { setTms(await api(`/ops/cases/${id}/tms`)); } catch (e) { setProblem((e as Error).message); } setBusy(false); }
  const [t, tone] = status(c);
  return (
    <>
      <section className="talk" aria-label="Conversation">
        <header>
          <button className="back" onClick={close}>Back</button>
          <Face name={c.customer_name || c.brand} /><div><h2>{c.customer_name || c.awb}</h2><span className={`tag ${tone}`}>{t}</span></div>
          <span className="spacer" />
          <a className="button" href={d.chat_url} target="_blank" rel="noreferrer">Open customer view</a>
          {c.status === 'new' && <button className="primary" disabled={busy} onClick={() => run('start')}>Start chat</button>}
          {['active', 'closed'].includes(c.status) && <button className="primary" disabled={busy} onClick={() => run('take')}>Take over</button>}
          {human && <button disabled={busy} onClick={() => run('handback')}>Hand back to agent</button>}
        </header>
        {c.needs_ops && <p className="banner">{c.ops_reason}</p>}
        {problem && <p className="banner bad" role="alert">{problem}</p>}
        {d.messages.length ? <Bubbles messages={d.messages} me="desk" /> : <div className="empty"><p>{c.status === 'opted_out' ? 'This customer opted out, so no message was sent.' : 'No messages yet.'}</p></div>}
        {human && <form className="reply" onSubmit={say}><input aria-label="Reply to customer" placeholder="Reply to customer" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} /><button className="primary" disabled={busy || !text.trim()}>Send</button></form>}
      </section>
      <aside className="facts" aria-label="Shipment">
        {c.story === 'disputes' && <Receipt c={c}><CopyEvidence c={c} /></Receipt>}
        <h3>Shipment</h3>
        <dl><dt>Tracking</dt><dd>{c.awb}</dd><dt>Order</dt><dd>{c.brand}, {c.item}</dd><dt>Payment</dt><dd>₹{Number(c.cod_amount).toLocaleString('en-IN')}, {c.payment_mode === 'COD' ? 'cash' : 'online, waiting for payment'}</dd><dt>Failure</dt><dd>{REASON[c.reason_code] ?? c.reason_code}{c.courier_remark ? `. ${c.courier_remark}` : ''}{c.attempt_no ? `. Attempt ${c.attempt_no}` : ''}</dd><dt>Address</dt><dd>{[c.address.line1, c.address.landmark, c.address.city, c.address.pincode].filter(Boolean).join(', ')}</dd><dt>Phone</dt><dd>{c.phone ?? 'None'}</dd></dl>
        {human && <div className="actions">
          {!act && <><button onClick={() => setAct('reattempt')}>Book a re-attempt</button><button onClick={() => setAct('rto')}>Confirm return</button></>}
          {act === 'reattempt' && <form onSubmit={async (e) => { e.preventDefault(); if (await run('act', { action: 'reattempt', date, slot })) setAct(null); }}><label>Day<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label><label>Slot<select value={slot} onChange={(e) => setSlot(e.target.value)}><option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option></select></label><button className="primary" disabled={busy}>Book in the TMS</button><button type="button" onClick={() => setAct(null)}>Cancel</button></form>}
          {act === 'rto' && <div><p>This sends the parcel back to the seller.</p><button className="danger" disabled={busy} onClick={async () => { if (await run('act', { action: 'rto' })) setAct(null); }}>Confirm return</button><button onClick={() => setAct(null)}>Cancel</button></div>}
        </div>}
        <h3>Timeline</h3>
        <ol className="timeline">{d.events.map((e: any) => <li key={e.id} className={/uncertain|rejected|failed|needs_ops|mismatch/.test(e.type) ? 'warn' : /done|confirmed/.test(e.type) ? 'good' : ''}><b>{EVENT[e.type] ?? e.type}</b><span>{detail(e)}</span><time>{when(e.at)}</time></li>)}</ol>
        <h3>In the TMS <button className="link" disabled={busy} onClick={check}>{tms ? 'Check again' : 'Check now'}</button></h3>
        {tms && <><p className="tms-now">{tms.status}{tms.next_attempt ? `, ${tms.next_attempt.date} ${tms.next_attempt.slot}` : ''}</p><ol className="timeline">{tms.timeline.map((e: any, i: number) => <li key={i}><b>{e.event}</b><span>{e.detail}</span><time>{when(e.at)}</time></li>)}</ol></>}
      </aside>
    </>
  );
}
function detail(e: any): string {
  const d = e.detail ?? {};
  if (e.type === 'write_done') return `${{ reattempt: `Re-attempt ${d.date ?? ''} ${d.slot ?? ''}`, address: 'New address', 'payment-mode': 'Online payment', rto: 'Return', 'opt-out': 'Opt-out' }[d.action as string] ?? d.action}${d.confirmed_by === 'read_back' ? ', confirmed by reading the shipment back' : ''}${d.attempts > 1 ? `, ${d.attempts} attempts` : ''}`;
  if (e.type === 'language_set') return LANG[d.language] ?? d.language;
  if (e.type === 'conversation_started') return (d.languages ?? []).map((l: string) => LANG[l]).join(' and ');
  if (e.type === 'ndr_received') return [REASON[d.reason] ?? d.reason, d.remark].filter(Boolean).join('. ');
  return String(d.what ?? d.why ?? d.reason ?? d.code ?? (d.action ? `${d.action === 'rto' ? 'Return' : `Re-attempt ${d.date} ${d.slot}`} by ${e.actor}` : e.actor === 'ops' ? 'by the desk' : ''));
}
