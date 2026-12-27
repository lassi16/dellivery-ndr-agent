import type { Engine } from './agent/engine.ts';
import { now } from './clock.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { log } from './log.ts';

export const intake = { lastSweep: null as string | null, seen: 0, error: null as string | null, running: false };

/** Polling is the source of truth. The webhook drops events, so it only makes the next look happen sooner. */
export async function sweepNdrs(engine: Engine, tenantId: string) {
  if (intake.running) return;
  intake.running = true;
  let seen = 0, created = 0;
  try {
    for await (const page of (await engine.client(tenantId)).openNdrs()) {
      for (const n of page) {
        if (config.pilotBrands.length && !config.pilotBrands.includes(n.brand)) continue;
        seen++;
        if ((await engine.upsertCase(tenantId, 'live', n)).created) created++;
      }
    }
    Object.assign(intake, { lastSweep: new Date().toISOString(), seen, error: null });
    log('info', 'ndr_sweep', { seen, created });
  } catch (e) {
    intake.error = (e as Error).message;
    log('warn', 'ndr_sweep_failed', { why: intake.error, seen });
  } finally { intake.running = false; }
}

export const PROMISE_MIN = 30;
/** Who to message next. Failures still inside the 30-minute promise go first, the one closest to missing it at the front. Older ones follow, newest first. */
export async function contactNext(engine: Engine, tenantId: string, limit: number, maxAgeH: number | null = null) {
  const ago = (min: number) => new Date(now().getTime() - min * 60_000);
  const next = await engine.db.q(`select id from cases where tenant_id=$1 and channel='live' and status='new' and ($4::timestamptz is null or attempted_at > $4)
    order by (attempted_at > $3) desc nulls last, case when attempted_at > $3 then attempted_at end asc, attempted_at desc nulls last limit $2`, [tenantId, limit, ago(PROMISE_MIN), maxAgeH == null ? null : ago(maxAgeH * 60)]);
  for (const { id } of next) await engine.start(id).catch((e) => log('warn', 'contact_failed', { case: id, why: e.message }));
  return next.length;
}

/** The desk's switch wins over AUTO_CONTACT and survives a restart. */
export async function autoContact(db: Db): Promise<boolean> {
  const [r] = await db.q(`select value from settings where name='auto_contact'`);
  return r ? r.value === 'on' : config.autoContact;
}
const setting = (db: Db, name: string, value: string) => db.q('insert into settings (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value', [name, value]);
export async function setAutoContact(db: Db, on: boolean) {
  if (on && !(await autoContact(db))) await setting(db, 'auto_since', now().toISOString());
  await setting(db, 'auto_contact', on ? 'on' : 'off');
}
/** The 30-minute figure starts here: before this, nobody had asked the app to send first messages. */
export async function autoSince(db: Db): Promise<string | null> {
  return (await db.q(`select value from settings where name='auto_since'`))[0]?.value ?? null;
}

export function startWorker(engine: Engine, liveTenant: string | null) {
  const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try { await fn(); } catch (e) { log('error', `${name}_failed`, { why: (e as Error).message }); } finally { busy = false; }
    };
    setTimeout(tick, 500);
    return setInterval(tick, ms);
  };
  const timers = [every(5_000, 'retry_writes', () => engine.retryWrites()), every(30_000, 'silent_sweep', () => engine.sweepSilent())];
  if (liveTenant) {
    timers.push(every(5 * 60_000, 'ndr_sweep', () => sweepNdrs(engine, liveTenant)));
    timers.push(every(60_000, 'contact', async () => { if (await autoContact(engine.db)) await contactNext(engine, liveTenant, config.contactsPerMinute, config.contactMaxAgeH); }));
  }
  return () => timers.forEach(clearInterval);
}
