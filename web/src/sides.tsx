import { useState } from 'react';
import { useLive, when } from './api.ts';
import { CLAIM, REASON } from './names.ts';

interface Group { name: string; spoke: number; disputed: number; share: number | null; at_least: number | null }
const pct = (x: number) => `${Math.round(100 * x)}%`;

/** What the desk sends to a courier partner. No name, phone or address. */
export const evidence = (c: any) => [
  `Delivery attempt disputed by the customer`, `Tracking number: ${c.awb}`, `Attempt logged: ${when(c.attempted_at)}`,
  `Courier reason: ${REASON[c.reason_code] ?? c.reason_code}${c.courier_remark ? ` ("${c.courier_remark}")` : ''}`,
  `Customer reply, ${when(c.story_at)}: "${c.story_text}"`, `Read as: ${(c.claims ?? []).map((x: string) => CLAIM[x] ?? x).join(', ')}`,
].join('\n');

export function CopyEvidence({ c }: { c: any }) {
  const [said, setSaid] = useState('Copy evidence');
  async function copy() { try { await navigator.clipboard.writeText(evidence(c)); setSaid('Copied'); } catch { setSaid('Could not copy'); } setTimeout(() => setSaid('Copy evidence'), 2000); }
  return <button onClick={copy} aria-live="polite">{said}</button>;
}

/** The courier's note and the customer's words, torn down the middle. */
export function Receipt({ c, big, children }: { c: any; big?: boolean; children?: React.ReactNode }) {
  return (
    <article className={`receipt ${big ? 'big' : ''}`}>
      <div className="half courier"><h3>Courier wrote</h3><p>{c.courier_remark || REASON[c.reason_code]}</p><small>{REASON[c.reason_code]}{c.attempted_at ? `, ${when(c.attempted_at)}` : ''}</small></div>
      <div className="half customer"><h3>Customer says</h3><p dir="auto">{c.story_text}</p><small>{(c.claims ?? []).map((x: string) => CLAIM[x] ?? x).join(', ')}</small></div>
      {children && <footer>{children}</footer>}
    </article>
  );
}

function Bars({ title, note, rows, names }: { title: string; note: string; rows: Group[]; names?: Record<string, string> }) {
  return (
    <section className="bars"><h2>{title}</h2><p>{note}</p>
      <ul>{rows.map((r) => (
        <li key={r.name}><b>{names?.[r.name] ?? r.name}</b><span className="track">{r.share != null && <><i style={{ width: pct(r.share) }} /><i className="sure" style={{ width: pct(r.at_least!) }} /></>}</span>
          <span className="n">{r.share == null ? `${r.disputed} of ${r.spoke}, too few to rate` : `${r.disputed} of ${r.spoke}${r.disputed ? `, at least ${pct(r.at_least!)}` : ''}`}</span></li>))}</ul>
    </section>
  );
}

export function Sides({ source, setSource, openCase, goRun }: { source: 'live' | 'run'; setSource: (s: 'live' | 'run') => void; openCase: (id: string) => void; goRun: () => void }) {
  const { data: d, error } = useLive(`/ops/sides?source=${source}`, 3000);
  const [all, setAll] = useState(false);
  const first = d?.recent[0], rest = d?.recent.slice(1, all ? 30 : 7) ?? [];
  return (
    <main className="page">
      <header className="page-head">
        <div><h1>{d?.spoke ? `${d.disputed} of ${d.spoke} customers tell a different story` : 'Two sides of every failed delivery'}</h1>
          <p>The courier's reason next to what the customer wrote back. A dispute is not proof of a fake attempt. It shows where to look first.</p></div>
        <div className="seg" role="group" aria-label="Source">{([['live', 'Your deliveries'], ['run', 'Live run']] as const).map(([k, n]) => <button key={k} aria-pressed={source === k} onClick={() => setSource(k)}>{n}</button>)}</div>
      </header>
      {source === 'run' && d && <p className="aside">These customers are scripted. The agent that read them is the real one.</p>}
      {!d ? <div className="empty"><p>{error ? error.message : 'Loading…'}</p>{error && <button className="primary" onClick={goRun}>Go to the live run</button>}</div>
        : !first ? <div className="empty"><h2>No disputes yet</h2><p>When a customer writes "nobody came" or "I never refused", both sides appear here.</p><button className="primary" onClick={goRun}>See it in a live run</button></div>
        : <>
          <Receipt c={first} big><span>{first.city}, {first.brand}, {first.awb}</span><span className={`tag ${first.outcome === 'reattempt' ? 'good' : 'live'}`}>{first.outcome === 'reattempt' ? 'Rescued anyway' : 'Being resolved'}</span><span className="spacer" />{source === 'live' && <button onClick={() => openCase(first.id)}>Open chat</button>}<CopyEvidence c={first} /></Receipt>
          <dl className="figures">
            <div><dt>Say the courier is wrong</dt><dd>{d.disputed}</dd></div><div><dt>Agree with the courier</dt><dd>{d.agreed}</dd></div><div><dt>Did not say</dt><dd>{d.spoke - d.disputed - d.agreed}</dd></div><div className="lead"><dt>Disputed and still rescued</dt><dd>{d.disputed_rescued}</dd></div>
          </dl>
          <div className="pair">
            <Bars title="Where to look first" note={`Solid green is the lowest share that fits the replies, with 95% confidence. Areas with fewer than ${d.enough} replies are not rated.`} rows={d.by_area} />
            <div><Bars title="By courier reason" note="Some reasons are disputed more than others." rows={d.by_reason} names={REASON} />
              <section className="bars"><h2>What customers said</h2><ul className="said">{d.claims.map((x: any) => <li key={x.name}><b>{x.n}</b>{CLAIM[x.name] ?? x.name}</li>)}</ul></section></div>
          </div>
          {rest.length > 0 && <><h2 className="sub">More disputes</h2><div className="receipts">{rest.map((c: any) => <Receipt key={c.id} c={c}><span>{c.city}, {c.awb}</span><span className="spacer" /><CopyEvidence c={c} /></Receipt>)}</div>{d.recent.length > 7 && !all && <button onClick={() => setAll(true)}>Show all {d.recent.length}</button>}</>}
        </>}
    </main>
  );
}
