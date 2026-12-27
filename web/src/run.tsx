import { useEffect, useRef, useState } from 'react';
import { api, useLive } from './api.ts';
import { Receipt } from './sides.tsx';

interface Parcel { i: number; name: string; city: string; lang: string; at: string; disputed: boolean; sender: string | null; text: string | null; said: string | null; confirming: boolean; mid: number }
const DOCKS = [['rescued', 'Rescued'], ['fixed', 'Fixed, day still to choose'], ['returned', 'Returned'], ['desk', 'With the desk'], ['stopped', 'Opted out']] as const;
/** The line that matters: the read-back while we wait for a yes, otherwise the question. */
const gist = (p: Parcel) => { const lines = (p.text ?? '').split('\n').filter((l) => l.trim() && !/STOP|— — —/.test(l)); return (p.confirming ? lines[0] : lines.at(-1)) ?? ''; };
const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** Different wordings first, so the four shown are not the same sentence. */
const unlike = (rows: any[]) => [...new Map(rows.map((c) => [c.story_text, c])).values()];
/** Places every parcel: waiting on the left, one card per open chat in the middle, results on the right. On a phone the three stack. */
function layout(width: number, parcels: Parcel[], cells: Map<number, number>, docksShown: Dock[]) {
  const narrow = width < 760, many = parcels.length > 100, box = many ? 11 : 15, gap = many ? 3 : 4, step = box + gap;
  const side = narrow ? width : 172, right = narrow ? width : 218;
  const middle = narrow ? width : width - side - right - 56, cols = Math.max(1, Math.floor(middle / 218)), rows = narrow ? 5 : 6, cardH = 74;
  const cardW = (middle - (cols - 1) * 10) / cols, perRow = Math.floor(side / step);
  const waitH = narrow ? Math.ceil(parcels.length / perRow) * step + 48 : 0;
  const midX = narrow ? 0 : side + 28, midY = narrow ? waitH + 34 : 34;
  const rightX = narrow ? 0 : width - right, rightY = narrow ? midY + rows * (cardH + 10) + 14 : 0, rightPer = Math.floor(right / step);
  const height = narrow ? rightY + docksShown.length * 44 + 30 + Math.ceil(parcels.length / rightPer) * step : 34 + rows * (cardH + 10);

  // A chat keeps its card until it ends, so cards do not jump around.
  const open = new Set(parcels.filter((p) => p.at === 'talking' || p.at === 'saving').map((p) => p.i));
  for (const i of cells.keys()) if (!open.has(i)) cells.delete(i);
  const taken = new Set(cells.values());
  for (const i of open) if (!cells.has(i)) { let c = 0; while (taken.has(c)) c++; taken.add(c); cells.set(i, c); }

  const docks: Record<string, { x: number; y: number; n: number }> = {};
  let y = rightY;
  for (const [k] of docksShown) { const n = parcels.filter((p) => p.at === k).length; docks[k] = { x: rightX, y, n }; y += 34 + Math.max(1, Math.ceil(n / rightPer)) * step + (k === 'rescued' && !narrow ? 14 : 10); }
  const seen: Record<string, number> = {};
  const spots = parcels.map((p) => {
    if (p.at === 'failed') return { p, x: (p.i % perRow) * step, y: 34 + Math.floor(p.i / perRow) * step };
    const cell = cells.get(p.i);
    if (cell != null) return { p, x: midX + (cell % cols) * (cardW + 10) + 10, y: midY + Math.floor(cell / cols) * (cardH + 10) + 11, cell };
    const d = docks[p.at], n = (seen[p.at] = (seen[p.at] ?? -1) + 1);
    return { p, x: d.x + (n % rightPer) * step, y: d.y + 30 + Math.floor(n / rightPer) * step };
  });
  return { box, height, midX, midY, cardW, cardH, cols, cap: cols * rows, docks, spots, middle };
}

type Dock = (typeof DOCKS)[number];
const KEY: Record<string, string> = { reattempt: 'Book the day and time asked for', address_update: 'Correct the address', prepaid: 'Switch to online payment', rto: 'Confirm the return', no_reply: 'One reminder, then the desk', close_politely: 'End politely after abuse', redirect: 'Steer back to the delivery', no_promise: 'Promise no discount or refund', opt_out: 'Stop all messages' };

export function Run({ seeSides }: { seeSides: () => void }) {
  const { data: d, error, reload } = useLive('/ops/run', 450);
  const sides = useLive(d?.total && !d.running && !d.pack ? '/ops/sides?source=run' : null, 60_000);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [armed, setArmed] = useState(true), [cast, setCast] = useState<'script' | 'pack' | null>(null), [width, setWidth] = useState(0);
  const stage = useRef<HTMLDivElement>(null), cells = useRef(new Map<number, number>());
  useEffect(() => { const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width)); if (stage.current) ro.observe(stage.current); return () => ro.disconnect(); }, [!!d]);
  async function go(fn: () => Promise<unknown>) { setBusy(true); setProblem(''); try { await fn(); } catch (e) { setProblem((e as Error).message); } await reload(); setBusy(false); }
  if (!d) return <main className="page"><div className="empty"><p>{error ? error.message : 'Loading…'}</p></div></main>;
  const started = d.total > 0, broken = started ? d.faults : armed, over = started && !d.running;
  // What the page shows is the last run, until the other set of customers is chosen.
  const chosen = cast ?? (d.pack ? 'pack' : 'script'), pack = chosen === 'pack', shown = started && (d.running || !!d.pack === pack), judged = shown && d.key ? d.key.reduce((n: number, k: any) => n + k.judged, 0) : 0, right = shown && d.key ? d.key.reduce((n: number, k: any) => n + k.right, 0) : 0;
  const ps: Parcel[] = shown ? d.parcels : Array.from({ length: pack ? 300 : 60 }, (_, i) => ({ i, name: '', city: '', lang: '', at: 'failed', disputed: false, sender: null, text: null, said: null, confirming: false, mid: 0 }));
  const docks = DOCKS.filter(([k]) => pack || k !== 'fixed');
  const l = width ? layout(width, ps, cells.current, docks) : null;
  const hidden = l ? l.spots.filter((s) => s.cell != null && s.cell >= l.cap).length : 0;
  const done = shown && over;
  return (
    <main className="page run">
      <header className="page-head">
        <div><h1>{!shown ? (pack ? 'The client’s 300 chats, played live' : '60 failed deliveries, one agent') : pack ? (done ? `${right} of ${d.total} match the client’s answers` : `${right} of ${judged} right so far`) : done ? `${d.rescued} of ${d.total} rescued in ${d.seconds} seconds` : `${d.rescued} rescued so far`}</h1>
          <p>{pack ? 'Customers from the pilot pack say what the pack says, and each ending is checked against its answer key. We tuned the agent on these chats, so this shows they work, not how it does on new ones.' : done ? `${d.returned} returns confirmed. The rest are with the desk or asked for no more messages.` : 'Scripted customers write in four languages at once. The agent, its rules and its write-back are the real ones.'}</p></div>
        <div className="controls">
          <div className="seg" role="group" aria-label="Customers">{([['script', '60 scripted'], ['pack', 'Client’s 300']] as const).map(([k, n]) => <button key={k} aria-pressed={chosen === k} disabled={busy || d.running} onClick={() => { cells.current.clear(); setCast(k); }}>{n}</button>)}</div>
          <button className={`breaker ${(shown && d.running ? d.faults : armed) ? 'on' : ''}`} role="switch" aria-checked={shown && d.running ? d.faults : armed} disabled={busy} onClick={() => (started && d.running ? go(() => api('/ops/run/faults', { on: !d.faults })) : setArmed(!armed))}><i /><span>{(started && d.running ? d.faults : armed) ? 'TMS is failing' : 'TMS is healthy'}</span></button>
          <button className="primary" disabled={busy} onClick={() => go(async () => { cells.current.clear(); await api('/ops/run', { count: 60, faults: armed, pack }); setCast(null); })}>{busy && !d.running ? 'Starting…' : shown ? 'Run again' : 'Start the run'}</button>
        </div>
      </header>
      {problem && <p className="banner bad" role="alert">{problem}</p>}
      <section className={`score ${broken && d.running ? 'hot' : ''}`} aria-label="Results">
        <div><b>{shown ? d.writes.broken : 0}</b><span>updates where the TMS failed or its reply was lost</span></div>
        <div className="ours"><b>{shown ? d.writes.repeated : 0}</b><span>repeated in the TMS by Dellivery</span></div>
        <div className="plain"><b>{shown ? d.writes.plain_repeated : 0}</b><span>repeated by an integration that just retries, at the same failure rate</span></div>
        <div><b>{inr(shown ? d.saved : 0)}</b><span>in return costs avoided if all are delivered, at {inr(shown ? d.return_cost : 150)} each</span></div>
      </section>
      <div className="stage" ref={stage} style={{ height: l?.height ?? 520 }}>
        {l && <>
          <h2 style={{ transform: 'translate(0,0)' }}>Courier says failed<b>{ps.filter((p) => p.at === 'failed').length}</b></h2>
          <h2 style={{ transform: `translate(${l.midX}px,${l.midY - 34}px)` }}>{done ? (pack ? 'Checked against the answer key' : 'Where the stories differ') : 'Talking now'}{hidden ? `, ${hidden} more` : ''}</h2>
          {docks.map(([k, n]) => <h2 key={k} className={`is-${k}`} style={{ transform: `translate(${l.docks[k].x}px,${l.docks[k].y}px)` }}>{n}<b>{l.docks[k].n}</b></h2>)}
          {!shown && <div className="idle" style={{ left: l.midX, top: l.midY, width: l.middle, height: l.cap / l.cols * (l.cardH + 10) - 10 }}><p>Press Start. Each square is a parcel the courier could not deliver.</p></div>}
          {done && !pack && !!sides.data?.recent.length && <div className="outcome" style={{ left: l.midX, top: l.midY, width: l.middle, height: l.cap / l.cols * (l.cardH + 10) - 10 }}>{unlike(sides.data.recent).slice(0, l.cols > 2 ? 4 : 2).map((c: any) => <Receipt key={c.id} c={c} />)}</div>}
          {done && pack && <div className="answers" style={{ left: l.midX, top: l.midY, width: l.middle }}><table><thead><tr><th>What the client expects</th><th>Chats</th><th>Right</th></tr></thead><tbody>{d.key.map((k: any) => <tr key={k.action} className={k.right < k.total ? 'miss' : ''}><td>{KEY[k.action] ?? k.action}</td><td>{k.total}</td><td>{k.right}</td></tr>)}</tbody></table></div>}
          {l.spots.filter((s) => s.cell != null && s.cell < l.cap).map(({ p, x, y }) => (
            <div key={`c${p.i}`} className={`card ${p.sender} is-${p.at}`} style={{ left: x - 10, top: y - 11, width: l.cardW, height: l.cardH }}>
              <header>{p.name}, {p.city}</header>{p.said && <p key={p.said} className="said" dir="auto">{p.said}</p>}<p key={p.mid} dir="auto" className={p.said ? 'one' : ''}>{p.at === 'saving' ? 'Not booked yet, checking the TMS' : p.sender === 'agent' ? gist(p) : '…'}</p>
            </div>))}
          {l.spots.map(({ p, x, y, cell }) => <i key={p.i} className={`parcel is-${p.at} ${p.disputed ? 'disputed' : ''}`} title={p.name ? `${p.name}, ${p.city}` : undefined} style={{ width: l.box, height: l.box, transform: `translate(${x}px,${y}px)`, opacity: cell != null && cell >= l.cap ? 0 : 1 }} />)}
        </>}
      </div>
      <footer className="key">{pack ? <span>If the pack’s day falls on a Sunday, the agent refuses it and the customer takes the next open day.</span> : <span><i className="parcel disputed is-rescued" />Customer disputes the courier's reason</span>}{shown && <span>{d.writes.done} updates written, {d.writes.recovered} of them after a failure</span>}<span className="spacer" />{shown && !pack && <button onClick={seeSides}>See what customers said</button>}</footer>
    </main>
  );
}
