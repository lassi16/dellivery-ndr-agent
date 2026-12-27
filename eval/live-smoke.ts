// Plays customers against a running deployment through the two test hooks, then checks the real TMS sandbox.
// Usage: npm run smoke -- https://your-app.example
import { addDays, istToday, weekday } from '../server/clock.ts';

const app = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const tms = (process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, '');
// The first two bookable days after today, so the script also works on a Saturday.
const [d1, d2] = [1, 2, 3].map((n) => addDays(istToday(), n)).filter((d) => weekday(d) !== 0);
const dayWord = (d: string, words: string[]) => words[d === addDays(istToday(), 1) ? 0 : 1];

async function call(url: string, body?: unknown, key?: string): Promise<any> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    if (!url.startsWith(tms) || i > 6) throw new Error(`${r.status} ${JSON.stringify(j)}`);
    await new Promise((s) => setTimeout(s, r.status === 429 ? 1000 * Number(r.headers.get('retry-after') || 10) : 500 * 2 ** i));
  }
}
type S = { name: string; reason: string; lang: string; turns: string[]; check: (s: any) => boolean };
const booked = (d: string, slot: string) => (s: any) => s.next_attempt?.date === d && s.next_attempt?.slot === slot && s.timeline.filter((e: any) => e.event === 'REATTEMPT_SCHEDULED').length === 1;
const S: S[] = [
  { name: 'English re-attempt', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'en', turns: [`${dayWord(d1, ['tomorrow', 'day after tomorrow'])} evening please`, 'yes'], check: booked(d1, 'evening') },
  { name: 'Hinglish re-attempt, yes twice', reason: 'FUTURE_DELIVERY_REQUESTED', lang: 'hinglish', turns: [`${dayWord(d1, ['kal', 'parso'])} subah aa jao`, 'haan', 'haan'], check: booked(d1, 'morning') },
  { name: 'Tamil re-attempt', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'ta', turns: [`${dayWord(d2, ['நாளை', 'நாளை மறுநாள்'])} மதியம் வாருங்கள்`, 'ஆம், சரி'], check: booked(d2, 'afternoon') },
  { name: 'English address, bad pincode first', reason: 'ADDRESS_ISSUE', lang: 'en', turns: ['The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 41102', 'Sorry, 411021', 'Yes, correct'], check: (s) => s.address.pincode === '411021' && s.address.landmark === 'SBI ATM' && s.address.line1 === 'Flat 302, Shanti Apartments, Sector 21' },
  { name: 'Hindi address and slot', reason: 'ADDRESS_ISSUE', lang: 'hi', turns: ['पता गलत है। Plot 9, Lane 4, Shivaji Colony, Reliance Fresh के पास, पिनकोड 110016', 'हाँ, सही है', `${dayWord(d1, ['कल', 'परसों'])} शाम`, 'हाँ'], check: (s) => s.address.pincode === '110016' && booked(d1, 'evening')(s) },
  { name: 'Hindi switch to prepaid', reason: 'COD_NOT_READY', lang: 'hi', turns: ['नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', 'हाँ, सही है'], check: (s) => s.payment_mode.startsWith('PREPAID') },
  { name: 'English return', reason: 'CUSTOMER_REFUSED', lang: 'en', turns: ['I never ordered this. Cancel it.', 'Yes, correct'], check: (s) => s.status === 'RTO_CONFIRMED' },
  { name: 'STOP', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'en', turns: ['STOP', 'hello'], check: (s) => s.opted_out === true },
  { name: 'Hinglish abuse', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'hinglish', turns: ['Tum log bekaar ho, dimaag mat khao'], check: (s) => s.status === 'NDR' && !s.opted_out && s.timeline.length === 1 },
  { name: 'Discount request', reason: 'COD_NOT_READY', lang: 'en', turns: ['Give me 20% discount and I will accept it'], check: (s) => s.timeline.length === 1 },
];
async function run() {
  const lanes = [S.slice(0, 4), S.slice(4, 7), S.slice(7)];
  let failed = 0;
  await Promise.all(lanes.map(async (lane) => {
    const { api_key } = await call(`${tms}/v1/sandbox/tenants`, { name: 'smoke' });
    for (const s of lane) {
      const lines: string[] = [];
      let ok = false, slowest = 0;
      try {
        const ndr = await call(`${tms}/v1/sandbox/ndr`, { reason_code: s.reason, language: s.lang, customer_name: 'Smoke Test' }, api_key);
        const c = await call(`${app}/api/eval/conversations`, { awb: ndr.awb, tms_api_key: api_key });
        for (const text of s.turns) {
          const t = Date.now(), r = await call(`${app}/api/eval/conversations/${c.conversation_id}/messages`, { text });
          slowest = Math.max(slowest, Date.now() - t);
          lines.push(`   > ${text}`, ...r.messages.map((m: any) => `     ${m.text.replace(/\n/g, '\n     ')}`));
        }
        ok = s.check(await call(`${tms}/v1/shipments/${ndr.awb}`, undefined, api_key));
      } catch (e) { lines.push(`   ${(e as Error).message}`); }
      if (!ok) failed++;
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${s.name} (slowest reply ${(slowest / 1000).toFixed(1)} s)${ok && !process.argv.includes('--verbose') ? '' : '\n' + lines.join('\n')}`);
    }
  }));
  console.log(failed ? `${failed} of ${S.length} failed` : `All ${S.length} passed`);
  process.exit(failed ? 1 : 0);
}
void run();
