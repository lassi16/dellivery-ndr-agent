// The live run: many scripted customers talk to the real agent at once, against a stand-in TMS that can be broken on purpose.
// Everything here lives in its own in-memory database, so a run never touches real cases.
import { openDb, type Db } from '../db.ts';
import { addDays, checkSlot, istToday, now, type Slot } from '../clock.ts';
import { Engine, type Case } from '../agent/engine.ts';
import { sayDate, saySlot } from '../agent/words.ts';
import type { Lang } from '../agent/types.ts';
import { TmsClient } from '../tms/client.ts';
import { twoSides } from '../stories.ts';
import { FakeTms } from './fake-tms.ts';
import { matches, type Gold } from './gold.ts';
import { castPack, type PackChat, type PackEvent } from './pack.ts';
import { log } from '../log.ts';

type Goal = 'book' | 'dispute' | 'address' | 'online' | 'cancel' | 'person' | 'stop';
interface Customer { i: number; id: string; name: string; city: string; lang: Lang; goal: Goal; reason: string; told: boolean; done: boolean; turns: string[] | null; gold: Gold | null; bookedFor?: string; replies: string[][]; right: boolean | null }
const pickOf = <T>(list: readonly T[], r = Math.random()) => list[Math.floor(r * list.length)];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const CITIES: [string, string, Lang[]][] = [['Mumbai', '400013', ['hinglish', 'en']], ['Delhi', '110016', ['hinglish', 'hi']], ['Chennai', '600017', ['ta', 'en']], ['Bengaluru', '560038', ['en', 'hinglish']], ['Lucknow', '226010', ['hi', 'hinglish']], ['Pune', '411021', ['hinglish', 'en']], ['Coimbatore', '641012', ['ta', 'en']], ['Jaipur', '302017', ['hi', 'hinglish']]];
const NAMES = ['Kavya Sharma', 'Arjun Mehta', 'Priya Nair', 'Rohan Gupta', 'Meena Iyer', 'Imran Shaikh', 'Lakshmi Raman', 'Vikas Yadav', 'Sneha Patil', 'Karthik Subramanian', 'Anita Verma', 'Farah Khan', 'Deepak Joshi', 'Divya Menon', 'Suresh Babu', 'Pooja Singh'];
const GOODS: [string, string, number][] = [['Plum', 'Face serum', 549], ['Wakefit', 'Pillow set', 1199], ['Bewakoof', 'Kurta', 799], ['Wakefit', 'Bedsheet', 899], ['Plum', 'Body lotion', 425], ['Bewakoof', 'Sneakers', 1499]];
const REMARK: Record<string, string> = { CUSTOMER_NOT_REACHABLE: 'Phone switched off, no answer at door', FUTURE_DELIVERY_REQUESTED: 'Customer asked to come later', COD_NOT_READY: 'Customer did not have cash', CUSTOMER_REFUSED: 'Refused at door', ADDRESS_ISSUE: 'Address incomplete, house number missing' };
const SAY: Record<Goal, Record<Lang, string>> = {
  book: { en: 'Sorry, I was out. Please deliver', hinglish: 'Main ghar pe nahi tha, bhej do', hi: 'मैं घर पर नहीं था, भेज दो', ta: 'நான் வீட்டில் இல்லை, அனுப்புங்கள்' },
  dispute: { en: 'Nobody came! I was home all day', hinglish: 'Koi nahi aaya, main ghar pe hi tha', hi: 'कोई नहीं आया, मैं घर पर ही था', ta: 'யாரும் வரவில்லை, நான் வீட்டில் தான் இருந்தேன்' },
  address: { en: 'Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 560038', hinglish: 'Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 560038', hi: 'Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 560038', ta: 'Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 560038' },
  online: { en: 'Can I pay online?', hinglish: 'Online payment karna hai', hi: 'ऑनलाइन भुगतान करना है', ta: 'ஆன்லைனில் செலுத்த வேண்டும்' },
  cancel: { en: 'I do not want it', hinglish: 'Mujhe nahi chahiye', hi: 'मुझे नहीं चाहिए', ta: 'எனக்கு வேண்டாம்' },
  person: { en: 'I want to talk to a person', hinglish: 'Mujhe kisi se baat karni hai', hi: 'मुझे किसी से बात करनी है', ta: 'ஒருவரிடம் பேச வேண்டும்' },
  stop: { en: 'STOP', hinglish: 'STOP', hi: 'STOP', ta: 'STOP' },
};
const NOT_REFUSED: Record<Lang, string> = { en: 'I never refused it!', hinglish: 'Maine mana nahi kiya', hi: 'मैंने मना नहीं किया', ta: 'நான் மறுக்கவில்லை' };
const NO_CALL: Record<Lang, string> = { en: 'My phone was on. I did not get any call', hinglish: 'Phone on tha, call hi nahi aaya', hi: 'मुझे कोई फोन नहीं आया', ta: 'எனக்கு கால் வரவே இல்லை' };
const YES: Record<Lang, string> = { en: 'Yes', hinglish: 'Haan', hi: 'हाँ', ta: 'ஆம்' };

/** Out of every 20 customers. These are our script, not a measurement of real ones. */
const MIX: Goal[] = ['book', 'dispute', 'book', 'address', 'book', 'online', 'dispute', 'book', 'cancel', 'book', 'dispute', 'book', 'book', 'address', 'book', 'person', 'book', 'dispute', 'cancel', 'stop'];
const dayAndSlot = (day: string, slot: Slot, l: Lang) => `${sayDate(day, l).replace(/^.*\((.+)\)$/, '$1')} ${saySlot(slot, l)}`;
const RETURN_COST = 150; // Rupees, the low end of the client's own figure of ₹150 to ₹200.

export class LiveRun {
  readonly startedAt = Date.now();
  private endedAt: number | null = null;
  private customers: Customer[] = [];
  private faultsOn: boolean;
  private lost = { writes: 0, all: 0 };
  private plain = new FakeTms();
  private sweeping: Promise<unknown> = Promise.resolve();
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private constructor(private db: Db, private tms: FakeTms, private engine: Engine, private tenant: string, faults: boolean, private pack: boolean) { this.faultsOn = faults; }

  static async start(count: number, faults: boolean, speed = 1.25, pack = false, messageBudgetMs = 6_000): Promise<LiveRun> {
    const tms = await new FakeTms().listen(), db = await openDb('', 'memory');
    const engine = new Engine(db, { messageBudgetMs, makeClient: (k) => new TmsClient(tms.url, k, { rpm: 100_000, baseDelayMs: 120, timeoutMs: 1500 }) });
    const run = new LiveRun(db, tms, engine, await engine.tenant('live-run'), faults, pack);
    tms.delay = () => (30 + Math.random() * 120) * speed;
    tms.fault = (method) => {
      const f = run.roll();
      if (f !== 'ok') { run.lost.all++; if (method === 'POST') run.lost.writes++; }
      return f;
    };
    if (pack) for (const { chat, event } of castPack().slice(0, count)) run.addFromPack(chat, event);
    else for (let i = 0; i < count; i++) run.add(i);
    void run.play(speed).catch((e) => log('error', 'live_run_failed', { why: (e as Error).message }));
    return run;
  }
  setFaults(on: boolean) { this.faultsOn = on; }
  private roll(): 'ok' | 'lost' | 'lost500' | 'fail' {
    if (!this.faultsOn) return 'ok';
    const x = Math.random();
    return x < 0.15 ? 'lost' : x < 0.25 ? 'lost500' : x < 0.35 ? 'fail' : 'ok';
  }

  private add(i: number) {
    const goal = MIX[i % MIX.length], [city, pincode, langs] = CITIES[(i * 5) % CITIES.length], [brand, item, amount] = GOODS[i % GOODS.length];
    const reason = goal === 'address' ? 'ADDRESS_ISSUE' : goal === 'online' ? 'COD_NOT_READY' : goal === 'cancel' || (goal === 'dispute' && i % 8 === 2) ? 'CUSTOMER_REFUSED' : goal === 'dispute' || i % 3 ? 'CUSTOMER_NOT_REACHABLE' : 'FUTURE_DELIVERY_REQUESTED';
    const over = { brand, courier_remark: REMARK[reason], cod_amount: amount, items: [{ sku: 'S', name: item, qty: 1 }], customer: { name: NAMES[i % NAMES.length], phone: `sim-${i}`, preferred_language: pickOf(langs) }, address: { line1: `${12 + i}, Main Road`, city, pincode } };
    this.tms.add(reason, over); this.plain.add(reason, over);
    this.customers.push({ i, id: '', name: over.customer.name, city, lang: over.customer.preferred_language, goal, reason, told: false, done: false, turns: null, gold: null, replies: [], right: null });
  }
  /** One of the client's sample chats. The customer says what the pack says, then goes quiet. */
  private addFromPack(chat: PackChat, e: PackEvent) {
    const i = this.customers.length, over = { brand: e.brand, courier_remark: e.courier_remark, attempt_no: e.attempt_no, cod_amount: e.cod_amount, items: e.items, address: e.address, customer: { ...e.customer, phone: `sim-${i}` } }, turns = [...chat.customer_turns], g = chat.gold;
    this.tms.add(e.reason_code, over); this.plain.add(e.reason_code, over);
    let bookedFor: string | undefined;
    if (g.day_offset != null) {
      bookedFor = addDays(istToday(), g.day_offset);
      if (checkSlot(bookedFor, null)) {
        // The pack's day falls on a Sunday this time. The agent has to refuse it, and the customer takes the next open day.
        while (checkSlot(bookedFor, null)) bookedFor = addDays(bookedFor, 1);
        turns.splice(1, 0, dayAndSlot(bookedFor, g.slot as Slot, chat.language));
      }
    }
    this.customers.push({ i, id: '', name: e.customer.name, city: e.address.city, lang: chat.language, goal: 'book', reason: e.reason_code, told: false, done: false, turns, gold: g, bookedFor, replies: [], right: null });
  }

  private async play(speed: number) {
    let busy = false;
    this.timer = setInterval(() => { if (!busy && !this.stopped) { busy = true; this.retryNow().catch(() => {}).finally(() => { busy = false; }); } }, 1000);
    await Promise.all(this.customers.map((c) => this.live(c, speed).catch((e) => { log('warn', 'live_run_customer', { why: (e as Error).message }); }).finally(() => { c.done = true; })));
    if (this.timer) clearInterval(this.timer);
    this.endedAt = Date.now();
  }

  /** Real pauses between retries grow to minutes. A run does not wait for them, or a slow laptop would end it with updates still open. */
  private async retryNow() {
    await this.db.q(`update outbox set next_try_at = $1 where status = 'pending' and next_try_at > $1`, [now()]);
    await this.engine.retryWrites();
  }
  private async live(c: Customer, speed: number) {
    await sleep(c.i * (this.pack ? 170 : 350) * speed);
    if (this.stopped) return;
    c.id = (await this.engine.upsertCase(this.tenant, 'live', this.tms.ndrs[c.i])).id;
    for (let tries = 0; ; tries++) {
      try { await this.engine.start(c.id); break; } catch (e) { if (tries >= 8 || this.stopped) throw e; await sleep(400); }
    }
    if (c.turns) return this.liveFromPack(c, speed);
    const finished = (s: Case) => s.status === 'closed' || s.status === 'opted_out' || s.needs_ops;
    for (let turn = 0; turn < 8 && !this.stopped; turn++) {
      await sleep((1200 + Math.random() * 2600) * speed);
      let s = (await this.engine.get(c.id))!;
      // "Not booked yet": wait for the background retry like a patient customer.
      for (let i = 0; i < 80 && s.state.batch.length && !this.stopped; i++) { await sleep(500); s = (await this.engine.get(c.id))!; }
      if (finished(s) || this.stopped) break;
      await this.engine.receive(c.id, this.answer(c, s));
      if (finished((await this.engine.get(c.id))!)) break;
    }
    await this.compare(c);
  }
  private async liveFromPack(c: Customer, speed: number) {
    for (const text of c.turns!) {
      await sleep((1200 + Math.random() * 2600) * speed);
      await this.settled(c);
      if (this.stopped) return;
      c.replies.push(await this.engine.receive(c.id, text));
    }
    await this.settled(c);
    if (this.stopped) return;
    const s = (await this.engine.get(c.id))!;
    c.right = matches(c.gold!, { ship: this.tms.ships.get(s.awb), status: s.status, needsOps: s.needs_ops, replies: c.replies, bookedFor: c.bookedFor });
    if (s.status === 'active' && !s.needs_ops && !s.outcome) {
      if (c.gold!.action === 'no_reply') c.right = null;
      await sleep(2500 * speed); await this.silence(c);
      if (c.gold!.action === 'no_reply' && !this.stopped) {
        // The answer key says one reminder, then the desk.
        const [{ n }] = await this.db.q(`select count(*)::int as n from messages where case_id=$1 and sender='agent'`, [c.id]);
        c.right = n === 2 && (await this.engine.get(c.id))!.needs_ops;
      }
    }
    await this.compare(c);
  }
  /** Waits until nothing is still on its way to the TMS, as a patient customer would. */
  private async settled(c: Customer) {
    for (let i = 0; i < 160 && !this.stopped; i++) {
      const [{ n }] = await this.db.q(`select count(*)::int as n from outbox where case_id=$1 and status='pending'`, [c.id]);
      if (!n && !(await this.engine.get(c.id))!.state.batch.length) return;
      await sleep(250);
    }
  }
  /** Winds this customer's clock back past the reminder and then past the handover, and lets the real sweep act on it. */
  private silence(c: Customer) {
    this.sweeping = this.sweeping.catch(() => {}).then(async () => {
      if (this.stopped) return;
      await this.db.q(`update cases set contacted_at = contacted_at - interval '1 day', last_customer_at = last_customer_at - interval '1 day' where id=$1`, [c.id]);
      await this.engine.sweepSilent();
      await this.db.q(`update cases set reminded_at = reminded_at - interval '12 hours' where id=$1`, [c.id]);
      await this.engine.sweepSilent();
    });
    return this.sweeping;
  }
  private answer(c: Customer, s: Case): string {
    if (s.state.stage === 'confirm') return YES[c.lang];
    const day = [1, 2, 3].map((d) => addDays(istToday(), d)).filter((d) => !checkSlot(d, null))[c.i % 2];
    const slot: Slot = (['morning', 'afternoon', 'evening'] as const)[c.i % 3];
    const when = dayAndSlot(day, slot, c.lang);
    if (!c.told) { c.told = true; return c.goal === 'book' ? `${SAY.book[c.lang]} ${when}` : c.goal !== 'dispute' ? SAY[c.goal][c.lang] : c.reason === 'CUSTOMER_REFUSED' ? NOT_REFUSED[c.lang] : c.i % 4 !== 2 ? SAY.dispute[c.lang] : NO_CALL[c.lang]; }
    return s.state.pending.date ? saySlot(slot, c.lang) : when;
  }

  /** What a plain integration would have written: same updates, same failure rate, but it simply sends again after an error. */
  private async compare(c: Customer) {
    for (const w of await this.db.q(`select awb, action, payload from outbox where case_id=$1 and status='done' order by id`, [c.id])) {
      for (let i = 0; i < 10; i++) {
        const f = this.roll();
        if (f !== 'fail') this.plain.act(`/v1/shipments/${w.awb}/${w.action}`, w.payload);
        if (f === 'ok') break;
      }
    }
  }

  async view() {
    const rows = await this.db.q(`select c.id, c.awb, c.status, c.outcome, c.needs_ops, c.story, c.state->>'stage' as stage, c.state->'batch' as batch, m.sender, m.text, m.id as mid, (select text from messages where case_id = c.id and sender = 'customer' order by id desc limit 1) as said from cases c
      left join lateral (select id, sender, text from messages where case_id = c.id order by id desc limit 1) m on true`);
    const by = new Map(rows.map((r) => [r.id, r]));
    const parcels = this.customers.map((c) => {
      const r = by.get(c.id);
      const at = !r || !r.sender ? 'failed' : r.status === 'opted_out' ? 'stopped' : r.outcome === 'reattempt' ? 'rescued' : r.outcome === 'rto' ? 'returned' : c.gold && c.done && ['address_updated', 'prepaid'].includes(r.outcome) ? 'fixed' : r.needs_ops ? 'desk' : r.batch?.length ? 'saving' : 'talking';
      return { i: c.i, name: c.name.split(' ')[0], city: c.city, lang: c.lang, reason: c.reason, at, disputed: r?.story === 'disputes', sender: r?.sender ?? null, text: r?.text ?? null, said: r?.said ?? null, confirming: r?.stage === 'confirm', mid: r?.mid ? Number(r.mid) : 0 };
    });
    const count = (at: string) => parcels.filter((p) => p.at === at).length;
    const [w] = await this.db.q(`select count(*) filter (where status='done')::int as done, count(*) filter (where status='done' and attempts > 1)::int as recovered, count(*) filter (where status='pending')::int as pending from outbox`);
    const rescued = count('rescued');
    const actions = [...new Set(this.customers.map((c) => c.gold?.action))];
    const key = this.pack ? actions.map((action) => { const mine = this.customers.filter((c) => c.gold?.action === action); return { action, total: mine.length, judged: mine.filter((c) => c.right != null).length, right: mine.filter((c) => c.right).length }; }).sort((x, y) => y.total - x.total) : null;
    return {
      pack: this.pack, key,
      running: !this.endedAt && !this.stopped, faults: this.faultsOn, seconds: Math.round(((this.endedAt ?? Date.now()) - this.startedAt) / 1000), total: this.customers.length, parcels,
      rescued, fixed: count('fixed'), returned: count('returned'), saved: rescued * RETURN_COST, return_cost: RETURN_COST,
      writes: { ...w, broken: this.lost.writes, repeated: this.tms.repeats(), plain_repeated: this.plain.repeats() },
    };
  }
  sides() { return twoSides(this.db, 'live'); }
  async stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.endedAt ??= Date.now();
    // Let conversations that are mid-step finish before their database goes away.
    for (let i = 0; i < 100 && this.customers.some((c) => !c.done); i++) await sleep(100);
    await this.tms.close(); await this.db.close();
  }
}
