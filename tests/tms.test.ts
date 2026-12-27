import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kit } from './kit.ts';
import { RateLimiter, TmsClient, TmsRejected, TmsUncertain } from '../server/tms/client.ts';
import { addDays, istToday, setClock } from '../server/clock.ts';

setClock(new Date('2026-12-22T06:30:00Z'));

test('paging returns every event once and survives random 500s', async () => {
  const k = await kit();
  for (let i = 0; i < 230; i++) k.tms.add('ADDRESS_ISSUE');
  k.tms.fault = (_m, _p, n) => (n % 3 === 0 ? 'fail' : 'ok');
  const seen = new Set<string>();
  for await (const page of new TmsClient(k.tms.url, 'k', { rpm: 1e5, baseDelayMs: 2 }).openNdrs()) for (const n of page) seen.add(n.ndr_id);
  assert.equal(seen.size, 230);
  await k.end();
});

test('a read honours Retry-After and then succeeds', async () => {
  const k = await kit();
  const n = k.tms.add('ADDRESS_ISSUE');
  k.tms.fault = (_m, _p, i) => (i === 1 ? 'limit' : 'ok');
  const t = Date.now();
  await new TmsClient(k.tms.url, 'k', { rpm: 1000, baseDelayMs: 2 }).shipment(n.awb);
  assert.ok(Date.now() - t >= 950);
  await k.end();
});

test('a 4xx is final, a 5xx is uncertain', async () => {
  const k = await kit();
  const c = new TmsClient(k.tms.url, 'k', { rpm: 1e5, baseDelayMs: 1 });
  await assert.rejects(c.shipment('NOPE'), TmsRejected);
  k.tms.fault = () => 'fail';
  await assert.rejects(c.shipment('NOPE', { deadline: Date.now() + 100 }), TmsUncertain);
  await k.end();
});

test('the limiter never exceeds its window, serves customers first and keeps room from polling', async () => {
  const l = new RateLimiter(10, 300), order: string[] = [], at: number[] = [];
  const go = async (name: string, p: 0 | 2) => { if (await l.take(p, Date.now() + 5000)) { order.push(name); at.push(Date.now()); } };
  await Promise.all([...Array.from({ length: 12 }, () => go('poll', 2)), ...Array.from({ length: 8 }, () => go('customer', 0))]);
  assert.equal(at.length, 20);
  for (const t of at) assert.ok(at.filter((x) => x >= t && x < t + 295).length <= 10);
  assert.ok(order.indexOf('customer') <= 6, 'polling left room');
  assert.ok(order.lastIndexOf('customer') < order.lastIndexOf('poll'));
});

const tomorrow = () => addDays(istToday(), 1);
for (const fault of ['lost', 'lost500', 'fail'] as const) {
  test(`exactly one booking when the write is hit by "${fault}"`, async () => {
    const k = await kit();
    const c = await k.open('CUSTOMER_NOT_REACHABLE');
    await c.say('tomorrow evening');
    let hits = 0;
    k.tms.fault = (m) => (m === 'POST' && hits++ < 2 ? fault : 'ok');
    const reply = await c.say('yes');
    assert.match(reply[0], /booked for/);
    assert.deepEqual(c.ship().next_attempt, { date: tomorrow(), slot: 'evening' });
    assert.equal(k.tms.events(c.awb, 'REATTEMPT_SCHEDULED').length, 1);
    const keys = new Set(k.tms.requests.filter((r) => r.method === 'POST').map((r) => r.key));
    assert.equal(keys.size, 1, 'every retry used the same key');
    await k.end();
  });
}

test('exactly one booking even when read-backs fail too', async () => {
  const k = await kit();
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  await c.say('tomorrow evening');
  let n = 0;
  k.tms.fault = () => (n++ < 6 ? 'lost' : 'ok');
  await c.say('yes');
  assert.equal(k.tms.events(c.awb, 'REATTEMPT_SCHEDULED').length, 1);
  await k.end();
});

test('while the TMS is down the customer is not told it is booked, and the write finishes later', async () => {
  const k = await kit({ budget: 300 });
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  await c.say('tomorrow evening');
  k.tms.fault = () => 'fail';
  const r = await c.say('yes');
  assert.match(r[0], /not booked yet/);
  k.tms.fault = () => 'ok';
  await k.db.q('update outbox set next_try_at = now() - interval \'20 years\'');
  await k.engine.retryWrites();
  assert.equal(k.tms.events(c.awb, 'REATTEMPT_SCHEDULED').length, 1);
  const msgs = await k.db.q('select text from messages where case_id=$1 order by id desc limit 1', [c.id]);
  assert.match(msgs[0].text, /booked for/);
  await k.engine.retryWrites();
  assert.equal(k.tms.events(c.awb, 'REATTEMPT_SCHEDULED').length, 1);
  await k.end();
});

test('changing to B and back to A ends on A, although the TMS replays old keys', async () => {
  const k = await kit();
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  for (const m of ['tomorrow morning', 'yes', 'make it tomorrow evening', 'yes', 'sorry, tomorrow morning', 'yes']) await c.say(m);
  assert.deepEqual(c.ship().next_attempt, { date: tomorrow(), slot: 'morning' });
  await k.end();
});

test('repeating yes, or sending two at once, books once', async () => {
  const k = await kit();
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  await c.say('tomorrow morning');
  await Promise.all([c.say('yes'), c.say('yes'), c.say('haan')]);
  await c.say('tomorrow morning'); await c.say('yes');
  assert.equal(k.tms.events(c.awb, 'REATTEMPT_SCHEDULED').length, 1);
  await k.end();
});

test('the same event delivered twice opens one case', async () => {
  const k = await kit();
  const n = k.tms.add('ADDRESS_ISSUE');
  const a = await k.engine.upsertCase(k.tenant, 'live', n), b = await k.engine.upsertCase(k.tenant, 'live', n);
  assert.equal(a.id, b.id); assert.equal(b.created, false);
  await k.end();
});

test('several writes for one customer happen in order, and a rejected address stops the booking', async () => {
  const k = await kit();
  const c = await k.open('ADDRESS_ISSUE');
  await c.say('Flat 9, Sun Towers, near SBI ATM, 400021'); await c.say('tomorrow evening'); 
  k.tms.unserved.add('400021');
  const r = await c.say('yes');
  assert.match(r[0], /do not deliver to 400021/);
  assert.equal(c.ship().next_attempt, null);
  await k.end();
});
