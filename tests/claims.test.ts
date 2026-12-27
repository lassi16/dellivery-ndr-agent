import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atLeast, readStory } from '../server/agent/claims.ts';
import { kit } from './kit.ts';
import { setClock } from '../server/clock.ts';

const NR = 'CUSTOMER_NOT_REACHABLE';
const DISPUTES: [string, string][] = [
  [NR, 'Nobody came, I was home all day'], [NR, 'I was at home the whole day and no one called'], [NR, 'the delivery boy never came'], [NR, 'I did not get any call'],
  [NR, 'Koi nahi aaya, main ghar pe hi tha'], [NR, 'call hi nahi aaya mujhe'], [NR, 'delivery wala aaya hi nahi'], [NR, 'कोई नहीं आया, मैं घर पर ही था'], [NR, 'मुझे कोई फोन नहीं आया'],
  [NR, 'யாரும் வரவில்லை, நான் வீட்டில் தான் இருந்தேன்'], [NR, 'கால் வரவே இல்லை'], ['CUSTOMER_REFUSED', 'I never refused it'], ['CUSTOMER_REFUSED', 'maine mana nahi kiya'], ['CUSTOMER_REFUSED', 'मैंने मना नहीं किया'],
  ['CUSTOMER_REFUSED', 'நான் மறுக்கவில்லை'], ['FUTURE_DELIVERY_REQUESTED', 'I never asked for a later delivery, nobody called me'], ['COD_NOT_READY', 'I had the cash ready'], ['COD_NOT_READY', 'paise toh ready the'], ['ADDRESS_ISSUE', 'my address is correct'], ['ADDRESS_ISSUE', 'पता बिल्कुल सही है'],
];
const NOT: [string, string][] = [
  [NR, 'I was not at home, come tomorrow'], [NR, "I wasn't home"], [NR, 'Main ghar pe nahi tha, parso subah theek hai'], [NR, 'Sorry I missed the call'], [NR, 'मैं घर पर नहीं था'], [NR, 'நான் வீட்டில் இல்லை'], [NR, 'I was out, nobody was home'],
  [NR, 'I will be home tomorrow'], [NR, 'kal ghar pe hoon'], [NR, 'call me tomorrow'], [NR, 'yes'], ['CUSTOMER_REFUSED', 'I had the cash ready'], ['CUSTOMER_REFUSED', 'I never ordered this'], ['COD_NOT_READY', 'I have cash problem'],
];
test('a customer who contradicts the courier is heard, in four languages', () => {
  for (const [reason, t] of DISPUTES) assert.equal(readStory(t, reason)?.side, 'disputes', t);
});
test('admissions, plans and unrelated claims are not disputes', () => {
  for (const [reason, t] of NOT) assert.notEqual(readStory(t, reason)?.side, 'disputes', t);
});
test('two of two never outranks thirty of forty', () => { assert.ok(atLeast(2, 2) < atLeast(30, 40)); assert.equal(atLeast(0, 0), 0); });

test('a dispute is saved once, acknowledged once, and the parcel still gets booked', async () => {
  setClock(new Date('2026-12-22T06:30:00Z'));
  const k = await kit();
  try {
    const c = await k.open(NR, {}, 'live');
    const [a] = await c.say('Nobody came! I was home all day');
    assert.match(a, /noted your side/); assert.match(a, /day/i);
    const [b] = await c.say('Nobody came. tomorrow morning');
    assert.doesNotMatch(b, /noted your side/);
    await c.say('yes');
    const s = (await c.case())!;
    assert.equal(s.outcome, 'reattempt'); assert.equal(s.story, 'disputes'); assert.deepEqual([...s.claims].sort(), ['no_visit', 'was_home']);
    assert.equal(c.ship().next_attempt.slot, 'morning');
    assert.equal((await k.db.q(`select 1 from events where case_id=$1 and type='story_disputes'`, [c.id])).length, 1);
  } finally { await k.end(); setClock(null); }
});

test('every suggested answer is understood the way it reads', async () => {
  setClock(new Date('2026-12-22T06:30:00Z'));
  const k = await kit();
  try {
    for (const lang of ['en', 'hinglish', 'hi', 'ta']) for (const reason of [NR, 'CUSTOMER_REFUSED', 'COD_NOT_READY']) {
      const first = await k.open(reason, { customer: { name: 'A', phone: '1', preferred_language: lang } });
      for (const tap of k.engine.suggestions((await first.case())!)) {
        const c = await k.open(reason, { customer: { name: 'A', phone: '1', preferred_language: lang } });
        await c.say(tap);
        const s = (await c.case())!;
        assert.equal(s.state.stage, 'confirm', `${lang} ${reason}: ${tap}`);
        assert.equal(s.language, lang, tap);
        const yes = k.engine.suggestions(s)[0];
        await c.say(yes);
        assert.ok((await c.case())!.outcome, `${lang}: ${tap} then ${yes}`);
      }
    }
  } finally { await k.end(); setClock(null); }
});
