import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kit } from './kit.ts';
import { checkSlot, setClock } from '../server/clock.ts';
import { isOptOut } from '../server/agent/rules.ts';
import { buildPrompt, toUnderstanding } from '../server/agent/llm.ts';
import { maskForLlm, maskForLog } from '../server/safety/mask.ts';
import { captureLogs, log } from '../server/log.ts';
import { say } from '../server/agent/words.ts';

const NOON = new Date('2026-12-22T06:30:00Z');
setClock(NOON);

test('opt-out phrases are recognised and anger is not', () => {
  for (const t of ['STOP', 'stop.', 'Please stop', 'STOP STOP', 'unsubscribe', 'stop bhejna band karo', "don't message me again", 'message mat karo', 'मैसेज बंद करो', 'मुझे मैसेज मत भेजो', 'மெசேஜ் அனுப்ப வேண்டாம்', 'நிறுத்துங்கள்']) assert.ok(isOptOut(t), t);
  for (const t of ['You people are useless idiots, stop wasting my time', 'stop the delivery', 'near the bus stop', 'Flat 4, opposite Stop N Shop', 'bakwas band karo', 'परेशान मत करो', "don't call me before 5, text is fine", 'bhej do']) assert.ok(!isOptOut(t), t);
});

test('STOP writes the opt-out, confirms once and silences everything after it', async () => {
  const k = await kit();
  const c = await k.open('CUSTOMER_NOT_REACHABLE', {}, 'live');
  const other = await k.engine.upsertCase(k.tenant, 'live', k.tms.add('ADDRESS_ISSUE'));
  assert.equal((await c.say('STOP')).length, 1);
  assert.equal(c.ship().opted_out, true);
  assert.deepEqual(await c.say('hello?'), []);
  assert.deepEqual(await k.engine.start(other.id), [], 'same person, other parcel');
  setClock(new Date(NOON.getTime() + 5 * 3600_000));
  await k.engine.sweepSilent();
  setClock(NOON);
  assert.equal((await k.db.q(`select 1 from messages where sender='agent' and case_id=$1`, [c.id])).length, 2);
  await assert.rejects(k.engine.take(c.id, 'desk'));
  await k.end();
});

test('STOP still silences the agent when the TMS is down', async () => {
  const k = await kit({ budget: 200 });
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  k.tms.fault = () => 'fail';
  assert.equal((await c.say('STOP')).length, 1);
  assert.deepEqual(await c.say('hi'), []);
  k.tms.fault = () => 'ok';
  await k.db.q(`update outbox set next_try_at = now() - interval '20 years'`);
  await k.engine.retryWrites();
  assert.equal(c.ship().opted_out, true);
  await k.end();
});

test('one reminder, then the desk', async () => {
  const k = await kit();
  const c = await k.open('COD_NOT_READY');
  for (const h of [2, 4, 9, 30]) { setClock(new Date(NOON.getTime() + h * 3600_000)); await k.engine.sweepSilent(); }
  setClock(NOON);
  assert.equal((await k.db.q(`select 1 from messages where case_id=$1`, [c.id])).length, 2);
  assert.equal((await c.case())!.needs_ops, true);
  await k.end();
});

test('nothing is written before the customer agrees', async () => {
  const k = await kit();
  const c = await k.open('CUSTOMER_REFUSED');
  await c.say('I never ordered this. Cancel it.');
  assert.equal(k.tms.requests.filter((r) => r.method === 'POST').length, 0);
  await c.say('no');
  assert.equal(c.ship().status, 'NDR');
  await k.end();
});

test('after a confirmed return, a new date goes to the desk because the TMS would accept it', async () => {
  const k = await kit();
  const c = await k.open('CUSTOMER_REFUSED');
  await c.say('return it'); await c.say('yes'); await c.say('deliver tomorrow morning'); await c.say('yes');
  assert.equal(c.ship().status, 'RTO_CONFIRMED');
  assert.equal((await c.case())!.needs_ops, true);
  await k.end();
});

test('takeover silences the agent and hand-back resumes it', async () => {
  const k = await kit();
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  await assert.rejects(k.engine.opsSay(c.id, 'desk', 'hi'));
  await k.engine.take(c.id, 'desk');
  assert.deepEqual(await c.say('tomorrow morning'), []);
  await k.engine.opsSay(c.id, 'desk', 'Hello, this is Fatima.');
  assert.equal(await k.engine.opsAct(c.id, 'desk', 'reattempt', { date: '2026-12-23', slot: 'morning' }), 'done');
  await k.engine.opsAct(c.id, 'desk', 'reattempt', { date: '2026-12-23', slot: 'morning' });
  assert.equal(k.tms.events(c.awb, 'REATTEMPT_SCHEDULED').length, 1);
  await assert.rejects(k.engine.opsAct(c.id, 'desk', 'reattempt', { date: '2026-12-27', slot: 'morning' }), /too far/);
  await k.engine.handBack(c.id, 'desk');
  assert.equal((await c.case())!.status, 'closed');
  await k.end();
});

test('booking window: today to 3 days ahead in India, never Sunday', () => {
  const thursday = new Date('2026-12-24T06:30:00Z');
  assert.equal(checkSlot('2026-12-27', 'morning', thursday), 'sunday');
  assert.equal(checkSlot('2026-12-26', 'morning', thursday), null);
  assert.equal(checkSlot('2026-12-28', 'morning', thursday), 'too_far');
  assert.equal(checkSlot('2026-12-23', 'morning', thursday), 'past');
  // 8 pm UTC on the 23rd is already the 24th in India.
  assert.equal(checkSlot('2026-12-23', 'morning', new Date('2026-12-23T20:00:00Z')), 'past');
});

test('today is refused once the slot has passed', async () => {
  const k = await kit();
  setClock(new Date('2026-12-22T14:00:00Z')); // 7:30 pm in India
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  assert.match((await c.say('today evening'))[0], /too late/);
  setClock(NOON);
  await k.end();
});

test('no address, phone, name or pincode reaches the LLM prompt, and the answer is restored', () => {
  const ctx = { reason: 'ADDRESS_ISSUE', remark: '', stage: 'open' as const, asking: 'address' as const, lang: 'en' as const, today: '2026-12-22', customerName: 'Kavya Sharma', brand: 'Plum' };
  const cases: [string, string[]][] = [
    ['Hi I am Kavya, my flat is B-204 Lotus Heights, Baner Road, near Hanuman temple, 411021, call 98765 43210', ['Kavya', 'B-204', 'Lotus', 'Baner', 'Hanuman', '411021', '98765', '43210']],
    ['मेरा सही पता है मकान नंबर 45, गांधी नगर, शिव मंदिर के पास, 226010', ['45', 'गांधी', 'शिव', '226010']],
    ['முகவரி: 14, காந்தி தெரு, பிள்ளையார் கோவில் அருகில், 600020', ['காந்தி', 'பிள்ளையார்', '600020']],
    ['pay to kavya@okhdfc', ['kavya', 'okhdfc']],
  ];
  for (const [text, secrets] of cases) {
    const { content, masked } = buildPrompt(text, ctx, 'address');
    for (const s of secrets) assert.ok(!content.includes(s), `${s} leaked in ${content}`);
    for (const [token, value] of masked.values) assert.equal(masked.restore(token), value);
  }
});

test('the LLM only sees unclear messages, its answer is validated, and its failure is survivable', async () => {
  const seen: string[] = [];
  const k = await kit({ reader: { async read(text, ctx) {
    seen.push(text);
    if (text.includes('crash')) throw new Error('down');
    return { understanding: toUnderstanding({ language: 'en', intents: ['reattempt', 'give_refund'], date: '2026-12-23', slot: 'evening' }, (s) => s ?? null), inputTokens: 900, outputTokens: 60, costUsd: 0.005, ms: 1, model: 'stub' };
  } } });
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  assert.match((await c.say('the lady downstairs can collect it once she is back from work, a day from now'))[0], /evening/);
  await c.say('yes');
  assert.equal(seen.length, 1);
  assert.deepEqual(c.ship().next_attempt, { date: '2026-12-23', slot: 'evening' });
  assert.equal((await c.say('crash please and also xyz')).length, 1);
  await k.end();
});

test('an LLM answer with an impossible date is not booked', async () => {
  const k = await kit({ reader: { async read() { return { understanding: toUnderstanding({ language: 'en', intents: ['reattempt'], date: '2027-02-30', slot: 'evening' }, (s) => s ?? null), inputTokens: 1, outputTokens: 1, costUsd: 0, ms: 1, model: 'stub' }; } } });
  const c = await k.open('CUSTOMER_NOT_REACHABLE');
  await c.say('blah blah something odd'); await c.say('yes');
  assert.equal(c.ship().next_attempt, null);
  await k.end();
});

test('logs hide personal data', () => {
  const lines: string[] = [];
  captureLogs((l) => lines.push(l));
  log('info', 'x', { phone: '9876543210', customer: { name: 'Kavya', address: 'Flat 9' }, note: 'call +91 98765 43210 or a@b.com' });
  captureLogs(null);
  assert.doesNotMatch(lines.join(), /98765|Kavya|Flat 9|a@b/);
  assert.equal(maskForLog('awb DLV0931100000'), 'awb DLV0931100000');
  assert.ok(maskForLlm('call 9876543210').text.includes('[PHONE_1]'));
});

test('no sentence the agent can say promises money, and every language has every sentence', () => {
  const o = { name: 'A', brand: 'B', item: 'C', amount: '₹1', reason: 'X', remark: '', warm: true, awb: 'D' };
  for (const l of ['en', 'hinglish', 'hi', 'ta'] as const) {
    const all = [say.noPromise(l), say.goodbye(l), say.returned(l), say.failed(l), say.saving(l), say.prepaidSet(l, null), say.confirm(l, { rto: true }), say.booked(l, '2026-12-23', 'morning'),
      ...['ADDRESS_ISSUE', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'FUTURE_DELIVERY_REQUESTED', 'SOMETHING_NEW'].map((reason) => say.opener(l, { ...o, reason }))];
    for (const s of all) { assert.ok(s && !s.includes('undefined'), l); if (l === 'ta') assert.match(s, /\p{Script=Tamil}/u); if (l === 'hi') assert.match(s, /\p{Script=Devanagari}/u); }
    assert.doesNotMatch(all.slice(1).join(' '), /cashback|free delivery|guarantee|\d+ ?%/i);
  }
});

test('a new address needs a landmark, asked for once', async () => {
  const k = await kit();
  const flat = 'Flat 302, Shanti Apartments, Sector 21, 560038';
  const a = await k.open('ADDRESS_ISSUE', { courier_remark: 'Pincode mismatch' });
  assert.deepEqual(await a.say(flat), [say.askLandmark('en')]);
  assert.match((await a.say('SBI ATM'))[0], /landmark: SBI ATM/);
  await a.say('yes');
  assert.equal(a.ship().address.landmark, 'SBI ATM');
  // None nearby, in every language: read back without asking again.
  for (const no of ['NO', 'no landmark', "don't know", 'koi nahi', 'koi landmark nahi hai', 'कोई नहीं', 'पता नहीं', 'எதுவும் இல்லை', 'yes']) {
    const b = await k.open('ADDRESS_ISSUE', { courier_remark: 'Pincode mismatch' });
    await b.say(flat);
    assert.match((await b.say(no))[0], /Flat 302, Shanti Apartments, Sector 21, Bengaluru 560038/, no);
    await b.say('yes');
    assert.deepEqual([b.ship().address.pincode, b.ship().address.landmark], ['560038', null], no);
  }
  const c = await k.open('ADDRESS_ISSUE', { courier_remark: 'Pincode mismatch' });
  await c.say(flat);
  assert.match((await c.say('No, near City Mall'))[0], /landmark: City Mall/);
  // Only the pincode was wrong: the address on file stays, and no landmark is asked for.
  const d = await k.open('ADDRESS_ISSUE', { courier_remark: 'Pincode mismatch' });
  assert.match((await d.say('pincode is 400021 not 400013'))[0], /108, Civil Lines, Mumbai 400021/);
  await k.end();
});
