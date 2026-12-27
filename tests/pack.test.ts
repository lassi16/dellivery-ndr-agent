process.env.LOG_SILENT = '1';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kit } from './kit.ts';
import { setClock } from '../server/clock.ts';
import { buildApp } from '../server/app.ts';
import { config } from '../server/config.ts';
import { LiveRun } from '../server/sim/run.ts';
import { castPack, packEvents } from '../server/sim/pack.ts';
import { autoContact, contactNext, setAutoContact } from '../server/worker.ts';

const NOON = Date.parse('2026-12-22T06:30:00Z');
const minutesAgo = (m: number) => new Date(NOON - m * 60_000).toISOString();

test('automatic messages: closest to missing 30 minutes first, then newest, never older than a day', async () => {
  setClock(new Date(NOON));
  const k = await kit();
  for (const m of [5, 3000, 25, 600, 90, 12]) await k.engine.upsertCase(k.tenant, 'live', k.tms.add('COD_NOT_READY', { attempted_at: minutesAgo(m), customer: { name: 'A', phone: `p${m}` } }));
  const waitedMin = async () => (await k.db.q(`select round(extract(epoch from $1::timestamptz - c.attempted_at) / 60)::int as m from events e join cases c on c.id=e.case_id where e.type='conversation_started' order by e.id`, [new Date(NOON)])).map((r) => r.m);
  await contactNext(k.engine, k.tenant, 10, 24);
  assert.deepEqual(await waitedMin(), [25, 12, 5, 90, 600]);
  await contactNext(k.engine, k.tenant, 10);
  assert.deepEqual((await waitedMin()).at(-1), 3000, 'the desk can still start an old one');
  await k.end();
});

test('the desk switch for automatic messages is saved', async () => {
  const k = await kit();
  assert.equal(await autoContact(k.db), false);
  await setAutoContact(k.db, true);
  assert.equal(await autoContact(k.db), true);
  await setAutoContact(k.db, false);
  assert.equal(await autoContact(k.db), false);
  await k.end();
});

test('at the rate failures arrive in the pack, everyone gets a first message within 30 minutes', () => {
  const at = packEvents().map((e) => Date.parse(e.attempted_at) / 60_000).sort((a, b) => a - b);
  assert.equal(at.length, 2000);
  // Read every 5 minutes. A full read of 40 pages can take 5 more. Then 6 messages a minute.
  const heard = at.map((t) => (Math.floor(t / 5) + 1) * 5 + 5);
  let free = 0, worst = 0;
  heard.forEach((h, i) => { free = Math.max(free, h) + 1 / 6; worst = Math.max(worst, free - at[i]); });
  assert.ok(worst < 30, `the slowest waits ${worst.toFixed(1)} minutes`);
});

test('every sample chat gets its own delivery with the same failure reason', () => {
  const cast = castPack();
  assert.equal(cast.length, 300);
  assert.equal(new Set(cast.map((c) => c.event)).size, 300);
  assert.ok(cast.every((c) => c.chat.reason_code === c.event.reason_code));
  assert.ok(packEvents().every((e) => !('phone' in e.customer)), 'no phone numbers in the repository');
});

test('sample chats played live match the answer key while the TMS fails, also when a day falls on a Sunday', async () => {
  for (const day of ['2026-12-22', '2026-12-26']) {
    setClock(new Date(`${day}T06:30:00Z`));
    const run = await LiveRun.start(60, true, 0.05, true);
    let v = await run.view();
    for (let i = 0; i < 900 && v.running; i++) { await new Promise((r) => setTimeout(r, 100)); v = await run.view(); }
    assert.equal(v.running, false);
    assert.deepEqual(v.key!.filter((k) => k.right !== k.total), [], day);
    assert.deepEqual(v.parcels.filter((p) => ['failed', 'talking', 'saving'].includes(p.at)), []);
    assert.equal(v.writes.repeated, 0);
    await run.stop();
  }
  setClock(null);
});

test('updates that outlast the first try still finish within the run', async () => {
  setClock(new Date(NOON));
  const run = await LiveRun.start(40, true, 0.05, true, 200);
  let v = await run.view();
  for (let i = 0; i < 900 && v.running; i++) { await new Promise((r) => setTimeout(r, 100)); v = await run.view(); }
  assert.deepEqual(v.key!.filter((k) => k.right !== k.total), []);
  assert.equal(v.writes.repeated, 0);
  await run.stop();
  setClock(null);
});

test('New test delivery opens an existing one when the sandbox cannot make a new one', async () => {
  const k = await kit();
  await k.engine.upsertCase(k.tenant, 'live', k.tms.add('COD_NOT_READY', { customer: { name: 'A', phone: 'a' } }));
  const { id } = await k.engine.upsertCase(k.tenant, 'live', k.tms.add('ADDRESS_ISSUE', { customer: { name: 'B', phone: 'b' } }));
  k.tms.fault = (m) => (m === 'POST' ? 'fail' : 'ok');
  const app = await buildApp(k.engine, k.tenant);
  const login = await app.inject({ method: 'POST', url: '/api/ops/login', payload: { name: 'desk', password: config.opsPassword } });
  const r = await app.inject({ method: 'POST', url: '/api/ops/demo', payload: { reason_code: 'ADDRESS_ISSUE' }, headers: { cookie: String(login.headers['set-cookie']).split(';')[0] } });
  assert.deepEqual(r.json(), { id, existing: true });
  assert.equal((await k.engine.get(id))!.status, 'active');
  await app.close();
  await k.end();
});
