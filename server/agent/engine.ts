import type { Db } from '../db.ts';
import { brandRules } from '../brands.ts';
import { addDays, checkSlot, istToday, now, type Slot } from '../clock.ts';
import { log } from '../log.ts';
import { config } from '../config.ts';
import { digest, newId, open, seal } from '../safety/crypto.ts';
import { TmsClient, TmsRejected, type Action, type Ndr } from '../tms/client.ts';
import { Outbox, type OutboxRow } from '../tms/outbox.ts';
import { readStory, type Claim } from './claims.ts';
import { cityForPin, hasHouseNumber } from './address.ts';
import type { Reader } from './llm.ts';
import { readByRules } from './rules.ts';
import type { AddressParts, Asking, Context, Lang, Understanding } from './types.ts';
import { say, saySlot, sayDate } from './words.ts';

interface Pending { address?: AddressParts; prepaid?: boolean; date?: string; slot?: Slot; rto?: boolean; landmarkAsked?: boolean }
interface State { stage: 'open' | 'confirm'; asking: Asking; pending: Pending; batch: string[]; misses: number }
export interface Case {
  id: string; tenant_id: string; channel: 'live' | 'eval'; ndr_id: string; awb: string; brand: string; reason_code: string; courier_remark: string | null;
  payment_mode: string; cod_amount: number; item: string; customer_name: string | null; phone_hash: string; preferred_language: string | null; address: any;
  status: 'new' | 'active' | 'closed' | 'opted_out' | 'human'; needs_ops: boolean; language: Lang | null; state: State; outcome: string | null;
  contacted_at: Date | null; last_customer_at: Date | null; reminded_at: Date | null; resolved_at: Date | null; attempted_at: Date | null; taken_by: string | null;
  story: 'disputes' | 'agrees' | null; claims: Claim[]; story_text: string | null; story_at: Date | null;
}
const FRESH = (): State => ({ stage: 'open', asking: null, pending: {}, batch: [], misses: 0 });

export interface EngineOptions { reader?: Reader | null; makeClient?: (key: string) => TmsClient; messageBudgetMs?: number }

export class Engine {
  readonly outbox: Outbox;
  private clients = new Map<string, TmsClient>();
  private locks = new Map<string, Promise<unknown>>();
  private pins = new Map<string, boolean>();
  private reader: Reader | null;
  private budget: number;
  onChange: (caseId: string) => void = () => {};

  constructor(public db: Db, private opts: EngineOptions = {}) {
    this.outbox = new Outbox(db, (...a) => this.event(...a));
    this.reader = opts.reader ?? null;
    this.budget = opts.messageBudgetMs ?? 75_000;
  }

  // ---- plumbing ----
  async event(caseId: string, awb: string, type: string, actor: string, detail: object = {}) {
    await this.db.q('insert into events (case_id, awb, type, actor, detail, at) values ($1,$2,$3,$4,$5,$6)', [caseId, awb, type, actor, JSON.stringify(detail), now()]);
    this.onChange(caseId);
  }
  /** One thing at a time per customer: two quick messages, or a message and a background retry, never overlap. */
  lock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    const tail = run.catch(() => {}).finally(() => { if (this.locks.get(id) === tail) this.locks.delete(id); });
    this.locks.set(id, tail);
    return run;
  }
  async tenant(key: string): Promise<string> {
    const id = digest(key);
    await this.db.q('insert into tenants (id, key_cipher) values ($1,$2) on conflict (id) do update set key_cipher = excluded.key_cipher', [id, seal(key)]);
    if (!this.clients.has(id)) this.clients.set(id, this.make(key));
    return id;
  }
  private make(key: string) { return this.opts.makeClient ? this.opts.makeClient(key) : new TmsClient(config.tmsBaseUrl, key, { rpm: config.tmsRpm }); }
  async client(tenantId: string): Promise<TmsClient> {
    let c = this.clients.get(tenantId);
    if (!c) {
      const [t] = await this.db.q('select key_cipher from tenants where id = $1', [tenantId]);
      c = this.make(open(t.key_cipher));
      this.clients.set(tenantId, c);
    }
    return c;
  }
  async get(id: string): Promise<Case | null> {
    const [c] = await this.db.q<Case>('select * from cases where id = $1', [id]);
    if (c) c.state = { ...FRESH(), ...c.state };
    return c ?? null;
  }
  private async save(c: Case) {
    await this.db.q(`update cases set status=$2, needs_ops=$3, language=$4, state=$5, outcome=$6, contacted_at=$7, last_customer_at=$8, reminded_at=$9, resolved_at=$10, payment_mode=$11, address=$12, updated_at=now() where id=$1`,
      [c.id, c.status, c.needs_ops, c.language, JSON.stringify(c.state), c.outcome, c.contacted_at, c.last_customer_at, c.reminded_at, c.resolved_at, c.payment_mode, JSON.stringify(c.address)]);
    this.onChange(c.id);
  }
  private async send(c: Case, texts: string[], sender: 'agent' | 'ops' = 'agent') {
    for (const text of texts) {
      await this.db.q('insert into messages (case_id, sender, text, created_at) values ($1,$2,$3,$4)', [c.id, sender, text, now()]);
      await this.event(c.id, c.awb, 'message_out', sender);
    }
    return texts;
  }
  private async toOps(c: Case, reason: string) {
    c.needs_ops = true;
    await this.db.q('update cases set ops_reason = $2 where id = $1', [c.id, reason]);
    await this.event(c.id, c.awb, 'needs_ops', 'agent', { reason });
  }

  // ---- intake ----
  async upsertCase(tenantId: string, channel: 'live' | 'eval', n: Ndr): Promise<{ id: string; created: boolean }> {
    const item = (n.items ?? []).map((i) => (i.qty > 1 ? `${i.name} x${i.qty}` : i.name)).join(', ') || 'parcel';
    const [row] = await this.db.q(`insert into cases (id, tenant_id, channel, ndr_id, awb, brand, reason_code, courier_remark, attempt_no, attempted_at, payment_mode, cod_amount, item, customer_name, phone, phone_hash, preferred_language, address, state)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) on conflict (tenant_id, channel, ndr_id) do nothing returning id`,
      [newId(), tenantId, channel, n.ndr_id, n.awb, n.brand, n.reason_code, n.courier_remark ?? null, n.attempt_no ?? null, n.attempted_at ?? null, n.payment_mode ?? 'COD', n.cod_amount ?? 0, item,
        n.customer?.name ?? null, n.customer?.phone ?? null, digest(n.customer?.phone || n.awb), n.customer?.preferred_language ?? null, JSON.stringify(n.address), JSON.stringify(FRESH())]);
    if (row) {
      await this.event(row.id, n.awb, 'ndr_received', 'tms', { reason: n.reason_code, remark: n.courier_remark, attempt: n.attempt_no });
      return { id: row.id, created: true };
    }
    const [old] = await this.db.q('select id from cases where tenant_id=$1 and channel=$2 and ndr_id=$3', [tenantId, channel, n.ndr_id]);
    return { id: old.id, created: false };
  }

  private openingLang(c: Case): Lang[] {
    const allowed = brandRules(c.brand).languages;
    const p = (c.preferred_language ?? '').toLowerCase();
    const south = ['chennai', 'coimbatore'].includes(String(c.address?.city ?? '').toLowerCase());
    const want: Lang[] = ['en', 'hinglish', 'hi', 'ta'].includes(p) ? [p as Lang] : south ? ['en', 'ta'] : ['en', 'hinglish'];
    const ok = want.filter((l) => allowed.includes(l));
    return ok.length ? ok : [allowed[0] ?? 'en'];
  }
  private amount = (c: Case) => `₹${Number(c.cod_amount).toLocaleString('en-IN')}`;
  private question(c: Case, l: Lang) {
    if (c.state.stage === 'confirm') return say.confirm(l, this.confirmView(c));
    if (c.state.asking === 'slot') return say.askWhen(l);
    if (c.state.asking === 'pincode') return say.askPin(l);
    if (c.state.asking === 'house') return say.askHouse(l);
    if (c.state.asking === 'landmark' && c.state.pending.landmarkAsked) return say.askLandmark(l);
    return say.ask(l, { reason: c.reason_code, remark: c.courier_remark ?? '', amount: this.amount(c) });
  }
  private confirmView(c: Case) { const p = c.state.pending; return { ...p, amount: this.amount(c) }; }
  private firstAsk(c: Case): Asking {
    if (c.reason_code === 'ADDRESS_ISSUE') return /landmark/i.test(c.courier_remark ?? '') ? 'landmark' : 'address';
    if (c.reason_code === 'CUSTOMER_REFUSED') return 'want';
    return c.reason_code === 'COD_NOT_READY' ? 'pay' : null;
  }

  async start(id: string): Promise<string[]> {
    return this.lock(id, async () => {
      const c = (await this.get(id))!;
      if (c.status === 'opted_out') return [];
      if (c.status === 'active' || c.status === 'human') {
        const last = await this.db.q('select text from messages where case_id=$1 and sender=$2 order by id desc limit 1', [id, 'agent']);
        return last.map((m) => m.text);
      }
      // Shared test phone numbers: in the test hooks an opt-out belongs to the shipment, in live use to the person.
      const subject = c.channel === 'live' ? c.phone_hash : c.awb;
      const [blocked] = await this.db.q('select 1 from opt_outs where scope=$1 and subject=$2', [`${c.tenant_id}:${c.channel}`, subject]);
      const client = await this.client(c.tenant_id);
      const ship = await client.shipment(c.awb, { priority: c.channel === 'eval' ? 0 : 2, deadline: Date.now() + this.budget });
      if (blocked || ship.opted_out) {
        c.status = 'opted_out'; c.outcome = 'opted_out';
        await this.save(c);
        await this.event(c.id, c.awb, 'not_contacted', 'system', { why: 'opted out earlier' });
        return [];
      }
      if (c.channel === 'live' && (ship.status !== 'NDR' || ship.next_attempt)) {
        c.status = 'closed'; c.outcome = 'handled_elsewhere';
        await this.save(c);
        await this.event(c.id, c.awb, 'not_contacted', 'system', { why: 'already handled in the TMS', status: ship.status });
        return [];
      }
      c.payment_mode = ship.payment_mode || c.payment_mode;
      if (ship.address) c.address = ship.address;
      const langs = this.openingLang(c);
      c.state = { ...FRESH(), asking: this.firstAsk(c) };
      c.status = 'active'; c.outcome = null; c.needs_ops = false; c.language = langs[0]; c.resolved_at = null;
      c.contacted_at = c.contacted_at ?? now(); c.last_customer_at = null; c.reminded_at = null;
      const name = brandRules(c.brand).tone === 'warm' ? (c.customer_name ?? '').split(' ')[0] : c.customer_name ?? '';
      const text = langs.map((l) => say.opener(l, { name, brand: c.brand, item: c.item, amount: this.amount(c), reason: c.reason_code, remark: c.courier_remark ?? '', warm: true })).join('\n\n— — —\n\n');
      await this.event(c.id, c.awb, 'conversation_started', 'agent', { reason: c.reason_code, languages: langs });
      const sent = await this.send(c, [text]);
      await this.save(c);
      return sent;
    });
  }

  // ---- one customer message ----
  async receive(id: string, text: string): Promise<string[]> {
    const deadline = Date.now() + this.budget;
    return this.lock(id, async () => {
      const c = await this.get(id);
      if (!c) throw new Error('no such conversation');
      await this.db.q('insert into messages (case_id, sender, text, created_at) values ($1,$2,$3,$4)', [id, 'customer', text, now()]);
      await this.event(id, c.awb, 'message_in', 'customer');
      c.last_customer_at = now();
      if (c.status === 'opted_out') { await this.save(c); return []; }
      const newStory = await this.hear(c, text);
      let u = await this.understand(c, text);
      // "Nobody came, I was home" asks for the parcel even though it names no day. An answer to a yes or no question is left alone.
      const only = (...i: Understanding['intents']) => u.intents.every((x) => i.includes(x));
      if (newStory && c.state.stage === 'open' && c.status === 'active' && only('unclear', 'no', 'yes', 'reattempt', 'abuse', 'other_issue', 'ask_status', 'address') && !u.date && !u.slot && !Object.values(u.address ?? {}).some(Boolean)) u = { ...u, intents: ['reattempt'] };
      if (c.status === 'human' && !u.intents.includes('opt_out')) { await this.save(c); return []; }
      if (u.lang && u.lang !== c.language) {
        const allowed = brandRules(c.brand).languages;
        const next = allowed.includes(u.lang) ? u.lang : allowed[0];
        if (next !== c.language) { c.language = next; await this.event(id, c.awb, 'language_set', 'agent', { language: next }); }
      }
      const replies = await this.decide(c, u, deadline);
      if (newStory && replies.length && (c.status === 'active' || c.status === 'closed')) replies[0] = `${say.heard(c.language ?? 'en')}\n${replies[0]}`;
      await this.send(c, replies);
      await this.save(c);
      return replies;
    });
  }

  /** Keeps the customer's side when it contradicts the courier. True the first time only, so the agent says it once. */
  private async hear(c: Case, text: string): Promise<boolean> {
    const s = readStory(text, c.reason_code);
    if (!s || (c.story === 'disputes' && s.claims.every((x) => c.claims.includes(x)))) return false;
    // An admission after a dispute is kept in the chat, but the desk should see that the story changed.
    const first = c.story !== 'disputes' && s.side === 'disputes';
    c.claims = s.side === 'disputes' ? [...new Set([...c.claims, ...s.claims])] : [];
    c.story = s.side; c.story_text = text.slice(0, 300); c.story_at = now();
    await this.db.q('update cases set story=$2, claims=$3, story_text=$4, story_at=$5 where id=$1', [c.id, c.story, JSON.stringify(c.claims), c.story_text, c.story_at]);
    await this.event(c.id, c.awb, s.side === 'disputes' ? 'story_disputes' : 'story_agrees', 'customer', { claims: s.claims, courier: c.reason_code });
    return first;
  }

  /** Answers the customer can tap instead of typing. Each one is plain text that goes through the same reading as a typed message. */
  suggestions(c: Case): string[] {
    if (c.status !== 'active') return [];
    const l = c.language ?? 'en', s = c.state;
    if (s.stage === 'confirm') return say.yesNo(l);
    if (s.asking === 'landmark' && s.pending.landmarkAsked) return say.yesNo(l).slice(1);
    if (['address', 'landmark', 'house', 'pincode'].includes(s.asking ?? '')) return [];
    const open = [1, 2, 3].map((d) => addDays(istToday(), d)).filter((d) => !checkSlot(d, null));
    if (s.pending.date) return (['morning', 'afternoon', 'evening'] as Slot[]).filter((x) => !checkSlot(s.pending.date!, x)).map((x) => saySlot(x, l));
    const slots = [[open[0], 'morning'], [open[0], 'evening'], [open[1], 'morning']].filter(([d]) => d).map(([d, x]) => `${sayDate(d, l).replace(/^.*\((.+)\)$/, '$1')} ${saySlot(x as Slot, l)}`);
    return s.asking === 'want' || s.asking === 'pay' ? [...slots.slice(0, 2), s.asking === 'pay' ? say.payOnline(l) : say.cancelIt(l)] : slots;
  }

  private async understand(c: Case, text: string): Promise<Understanding> {
    const ctx: Context = {
      reason: c.reason_code, remark: c.courier_remark ?? '', stage: c.state.stage, asking: c.state.asking, lang: c.language, today: istToday(), customerName: c.customer_name, brand: c.brand,
      pending: c.state.pending,
      pendingSummary: c.state.stage === 'confirm' ? describe(c.state.pending) : undefined,
    };
    const byRules = readByRules(text, ctx);
    if (byRules.sure || !this.reader) return byRules;
    try {
      const r = await this.reader.read(text, ctx, []);
      await this.db.q('insert into llm_calls (case_id, model, input_tokens, output_tokens, cost_usd, ms, ok) values ($1,$2,$3,$4,$5,$6,true)', [c.id, r.model, r.inputTokens, r.outputTokens, r.costUsd, r.ms]);
      return { ...r.understanding, lang: r.understanding.lang ?? byRules.lang };
    } catch (e) {
      log('warn', 'llm_failed', { case: c.id, why: (e as Error).message.slice(0, 200) });
      await this.event(c.id, c.awb, 'llm_failed', 'system', {});
      return byRules;
    }
  }

  private async decide(c: Case, u: Understanding, deadline: number): Promise<string[]> {
    const l = c.language ?? 'en', s = c.state, has = (i: Understanding['intents'][number]) => u.intents.includes(i);
    const rules = brandRules(c.brand);
    const filled = !!(u.date || u.slot || u.address?.line1 || u.address?.landmark || u.address?.pincode);

    if (has('opt_out')) return this.optOut(c, l, deadline);
    if (c.status === 'closed' && c.outcome === 'abuse' && !has('abuse')) { c.status = 'active'; c.outcome = null; }
    if (c.outcome === 'rto') {
      if (filled || has('reattempt') || has('prepaid') || has('address') || has('human') || has('other_issue') || has('discount')) { await this.toOps(c, 'Customer wrote again after the return was confirmed'); return [say.afterReturn(l)]; }
      if (has('abuse')) return [];
      return [has('thanks') ? say.thanks(l) : say.allSet(l)];
    }
    if (has('human') || has('other_issue')) { await this.toOps(c, has('human') ? 'Customer asked for a person' : 'Customer reported another problem'); s.misses = 0; return [say.human(l)]; }
    if (has('discount') && !filled) { s.misses = 0; await this.event(c.id, c.awb, 'discount_declined', 'agent'); s.stage = 'open'; s.asking = 'want'; s.pending = {}; return [say.noPromise(l)]; }
    if (has('abuse') && !filled && !has('cancel') && !has('prepaid') && !has('address')) {
      s.pending = {}; s.stage = 'open';
      if (c.status === 'closed') return [];
      c.status = 'closed';
      if (!c.outcome) { c.outcome = 'abuse'; await this.toOps(c, 'Closed politely after abuse; delivery not resolved'); }
      await this.event(c.id, c.awb, 'closed_politely', 'agent');
      return [say.goodbye(l)];
    }
    if (has('cancel') && !filled) {
      if (!rules.allowed_actions.includes('rto')) { await this.toOps(c, 'Return requested; this brand handles returns itself'); return [say.human(l)]; }
      s.misses = 0;
      return this.askToConfirm(c, l, { rto: true });
    }
    // The landmark is asked for once. Without one, the customer still gets the address read back.
    if (s.asking === 'landmark' && s.pending.landmarkAsked && !filled && (has('no') || has('yes') || has('thanks'))) { s.misses = 0; return this.advance(c, l, false, deadline); }
    const lead: string[] = has('discount') ? [say.noPromise(l).split(/(?<=[.।])\s/)[0]] : [];

    if (filled || has('prepaid') || has('address') || has('reattempt')) {
      s.misses = 0;
      if (s.pending.rto) s.pending = {};
      if (has('prepaid')) {
        if (!rules.allowed_actions.includes('prepaid')) { if (!filled) { s.asking = 'slot'; return [`${say.noOnline(l)} ${say.askWhen(l)}`]; } lead.push(say.noOnline(l)); }
        else if (c.payment_mode.toUpperCase().startsWith('PREPAID')) lead.push(say.prepaidSet(l, await this.paymentLink(c)));
        else s.pending.prepaid = true;
      }
      if (u.address && Object.values(u.address).some(Boolean)) s.pending.address = { ...s.pending.address, ...Object.fromEntries(Object.entries(u.address).filter(([, v]) => v)) };
      if (u.date) s.pending.date = u.date;
      if (u.slot) s.pending.slot = u.slot;
      const next = await this.advance(c, l, has('address') && !filled, deadline);
      return [...lead, ...next];
    }
    if (has('yes')) {
      s.misses = 0;
      if (s.stage === 'confirm') return this.execute(c, l, deadline);
      if (c.status === 'closed') return [say.allSet(l)];
      if (s.asking === 'address' || s.asking === 'landmark' || s.asking === 'house' || s.asking === 'pincode') return [this.question(c, l)];
      s.asking = 'slot';
      return [say.askWhen(l)];
    }
    if (has('no')) {
      s.misses = 0;
      if (s.stage === 'confirm') { const wasReturn = s.pending.rto; s.pending = {}; s.stage = 'open'; s.asking = wasReturn ? 'slot' : null; return [wasReturn ? say.askWhen(l) : say.change(l)]; }
      if (s.asking === 'want') return this.askToConfirm(c, l, { rto: true });
      if (c.status === 'closed') return [say.allSet(l)];
      if (s.asking === 'slot') return [say.askWhen(l)];
      return [this.question(c, l)];
    }
    if (has('thanks')) return [c.status === 'closed' ? say.thanks(l) : `${say.thanks(l)} ${this.question(c, l)}`];
    const info = has('ask_amount') ? say.amount(l, this.amount(c)) : has('ask_order') || has('greeting') ? say.order(l, { brand: c.brand, item: c.item, amount: this.amount(c), awb: c.awb }) : null;
    if (info) return [c.status === 'closed' ? info : `${info}\n${this.question(c, l)}`];
    if (has('ask_status')) {
      if (c.status === 'closed') { const [b] = await this.lastBooking(c); return [b ? say.booked(l, b.payload.date, b.payload.slot) : say.allSet(l)]; }
      if (!s.asking && s.stage === 'open') { s.asking = 'slot'; return [say.askWhen(l)]; }
      return [this.question(c, l)];
    }
    if (c.status === 'closed') return [say.allSet(l)];
    s.misses++;
    if (s.misses === 3) { await this.toOps(c, 'Agent did not understand three messages in a row'); return [`${say.unclear(l)} ${say.human(l)}`]; }
    return [`${has('off_topic') || !has('unclear') || !this.reader ? say.redirect(l) : say.unclear(l)} ${this.question(c, l)}`];
  }

  private lastBooking(c: Case) { return this.db.q<OutboxRow>(`select * from outbox where case_id=$1 and action='reattempt' and status='done' order by id desc limit 1`, [c.id]); }
  private async paymentLink(c: Case) {
    const [r] = await this.db.q<OutboxRow>(`select * from outbox where case_id=$1 and action='payment-mode' and status='done' order by id desc limit 1`, [c.id]);
    return r?.result?.payment_link ?? null;
  }

  private async askToConfirm(c: Case, l: Lang, p: Pending): Promise<string[]> {
    c.state.pending = p; c.state.stage = 'confirm'; c.state.asking = null;
    await this.event(c.id, c.awb, 'read_back', 'agent', { what: describe(p) });
    return [say.confirm(l, this.confirmView(c))];
  }

  /** Finds the next missing or invalid field, or reads everything back once it is complete. */
  private async advance(c: Case, l: Lang, wantsAddressChange: boolean, deadline: number): Promise<string[]> {
    const s = c.state, p = s.pending;
    s.stage = 'open';
    if (wantsAddressChange && !p.address?.line1) { s.asking = 'address'; p.address = p.address ?? {}; return [say.askAddress(l)]; }
    let addressReady = false;
    if (p.address) {
      const a = p.address, file = c.address;
      if (a.pincode && !/^[1-9]\d{5}$/.test(a.pincode)) { const bad = a.pincode; delete a.pincode; s.asking = 'pincode'; await this.event(c.id, c.awb, 'pincode_rejected', 'agent', { why: 'not 6 digits' }); return [say.badPin(l, bad)]; }
      const houseMissing = /house/i.test(c.courier_remark ?? '') && c.reason_code === 'ADDRESS_ISSUE';
      if (!a.line1 && houseMissing) { s.asking = 'house'; return [say.askHouse(l)]; }
      if (a.line1 && !hasHouseNumber(a.line1) && s.asking !== 'house') { s.asking = 'house'; return [say.askHouse(l)]; }
      if (a.line1 && !a.pincode) { s.asking = 'pincode'; return [say.askPin(l)]; }
      const full: AddressParts = { line1: a.line1 ?? file.line1, landmark: a.landmark ?? (a.line1 ? undefined : file.landmark ?? undefined), pincode: a.pincode ?? file.pincode };
      full.city = cityForPin(full.pincode!) ?? a.city ?? file.city;
      if (a.pincode && !(await this.served(c, full.pincode!, deadline))) {
        delete a.pincode; s.asking = 'pincode';
        await this.event(c.id, c.awb, 'pincode_rejected', 'agent', { why: 'not served' });
        return [say.noService(l, full.pincode!)];
      }
      // The desk needs a house number, a landmark and a pincode for a new address.
      if (a.line1 && !a.landmark && !p.landmarkAsked) { p.landmarkAsked = true; s.asking = 'landmark'; return [say.askLandmark(l)]; }
      p.address = full; addressReady = true;
    }
    if (p.date) {
      const why = checkSlot(p.date, p.slot ?? null);
      if (why) {
        delete p.date; if (why === 'slot_passed') delete p.slot;
        s.asking = 'slot';
        await this.event(c.id, c.awb, 'date_rejected', 'agent', { why });
        return [say.badDate(l, why)];
      }
    }
    if (p.date && p.slot) return this.askToConfirm(c, l, p);
    // An address or payment change is worth saving now; the missing part of the slot is asked for afterwards.
    if (addressReady || p.prepaid) return this.askToConfirm(c, l, p);
    s.asking = 'slot';
    return [p.date ? say.askSlot(l, p.date) : say.askWhen(l)];
  }

  private async served(c: Case, pin: string, deadline: number): Promise<boolean> {
    if (this.pins.has(pin)) return this.pins.get(pin)!;
    try {
      const r = await (await this.client(c.tenant_id)).pincode(pin, { priority: 0, deadline: Math.min(deadline, Date.now() + 65_000) });
      this.pins.set(pin, r.valid && r.serviceable);
      return r.valid && r.serviceable;
    } catch (e) {
      if (e instanceof TmsRejected) return false;
      return true; // The write itself is refused by the TMS if the area is not served.
    }
  }

  // ---- acting on a confirmed decision ----
  private async execute(c: Case, l: Lang, deadline: number): Promise<string[]> {
    const p = c.state.pending, steps: [Action, object][] = [];
    if (p.rto) steps.push(['rto', { reason: c.reason_code === 'CUSTOMER_REFUSED' ? 'Customer refused' : 'Customer cancelled' }]);
    else {
      if (p.address) steps.push(['address', { line1: p.address.line1, landmark: p.address.landmark ?? '', city: p.address.city, pincode: p.address.pincode }]);
      if (p.prepaid) steps.push(['payment-mode', { mode: 'prepaid' }]);
      if (p.date && p.slot) {
        const why = checkSlot(p.date, p.slot);
        if (why) { delete p.date; c.state.stage = 'open'; c.state.asking = 'slot'; return [say.badDate(l, why)]; }
        const [last] = await this.lastBooking(c);
        if (!last || last.payload.date !== p.date || last.payload.slot !== p.slot) steps.push(['reattempt', { date: p.date, slot: p.slot }]);
      }
    }
    await this.event(c.id, c.awb, 'customer_confirmed', 'customer', { what: describe(p) });
    // Keep half of a slot ("tomorrow", no time yet) for the next question.
    c.state.pending = p.date && !p.slot ? { date: p.date } : !p.date && p.slot ? { slot: p.slot } : {};
    c.state.stage = 'open'; c.state.asking = null;
    if (!steps.length) return [say.allSet(l)];
    const rows: OutboxRow[] = [];
    for (const [action, payload] of steps) rows.push(await this.outbox.add(c, action, payload));
    c.state.batch = rows.map((r) => r.id);
    await this.save(c);
    return this.runBatch(c, l, deadline, true);
  }

  private batchRows = (c: Case) => this.db.q<OutboxRow>('select * from outbox where id = any($1) order by id', [c.state.batch]);

  private async runBatch(c: Case, l: Lang, deadline: number, live: boolean): Promise<string[]> {
    const client = await this.client(c.tenant_id);
    const rows = await this.batchRows(c);
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].status === 'pending') rows[i] = await this.outbox.run(client, rows[i], deadline);
      if (rows[i].status === 'rejected') { await this.outbox.skip(rows.slice(i + 1).map((r) => r.id)); break; }
      if (rows[i].status === 'pending') return live ? [say.saving(l)] : [];
    }
    return this.settle(c, l, await this.batchRows(c));
  }

  /** Tells the customer only what the TMS has confirmed. */
  private async settle(c: Case, l: Lang, rows: OutboxRow[]): Promise<string[]> {
    c.state.batch = [];
    const out: string[] = [];
    const done = (a: Action) => rows.find((r) => r.action === a && r.status === 'done');
    const resolve = (outcome: string, close: boolean) => { c.outcome = outcome; c.resolved_at = c.resolved_at ?? now(); if (close) { c.status = 'closed'; c.needs_ops = false; } };
    const addr = done('address'), paid = done('payment-mode'), slot = done('reattempt');
    if (addr) { c.address = addr.payload; out.push(say.addressSaved(l)); if (!slot && c.outcome !== 'reattempt') resolve('address_updated', false); }
    if (paid) { c.payment_mode = paid.result?.payment_mode ?? 'PREPAID_PENDING'; out.push(say.prepaidSet(l, paid.result?.payment_link ?? null)); if (!slot && c.outcome !== 'reattempt') resolve('prepaid', false); }
    if (slot) { resolve('reattempt', true); out.push(say.booked(l, slot.payload.date, slot.payload.slot)); }
    if (done('rto')) { resolve('rto', true); return [say.returned(l)]; }
    const bad = rows.find((r) => r.status === 'rejected');
    if (bad) {
      if (bad.last_error === 'OPTED_OUT') { c.status = 'opted_out'; c.outcome = 'opted_out'; return []; }
      if (bad.last_error === 'NOT_SERVICEABLE') { this.pins.set(bad.payload.pincode, false); const { pincode, ...rest } = bad.payload; c.state.pending = { address: rest }; c.state.asking = 'pincode'; return [...out, say.noService(l, pincode)]; }
      if (bad.action === 'reattempt' && /DATE|SLOT/.test(bad.last_error ?? '')) { c.state.asking = 'slot'; return [...out, say.askWhen(l)]; }
      await this.toOps(c, `The TMS refused a ${bad.action} update: ${bad.last_error}`);
      return [...out, say.failed(l)];
    }
    if ((addr || paid) && !slot) {
      const [b] = await this.lastBooking(c);
      if (b && !checkSlot(b.payload.date, null)) { c.status = 'closed'; out.push(say.booked(l, b.payload.date, b.payload.slot)); }
      else { c.state.asking = 'slot'; out.push(c.state.pending.date ? say.askSlot(l, c.state.pending.date) : say.askWhen(l)); }
    }
    return [out.join('\n')];
  }

  private async optOut(c: Case, l: Lang, deadline: number): Promise<string[]> {
    // Our own block comes first, so nothing more is sent even if the TMS is down.
    await this.db.q('insert into opt_outs (scope, subject) values ($1,$2) on conflict do nothing', [`${c.tenant_id}:${c.channel}`, c.channel === 'live' ? c.phone_hash : c.awb]);
    c.status = 'opted_out'; c.outcome = 'opted_out'; c.state = FRESH(); c.needs_ops = false; c.taken_by = null;
    await this.event(c.id, c.awb, 'opted_out', 'customer');
    await this.save(c);
    if (c.channel === 'live') await this.db.q(`update cases set status='opted_out', outcome='opted_out', needs_ops=false where tenant_id=$1 and channel='live' and phone_hash=$2 and id<>$3 and status in ('new','active')`, [c.tenant_id, c.phone_hash, c.id]);
    const row = await this.outbox.add(c, 'opt-out', {});
    await this.outbox.run(await this.client(c.tenant_id), row, deadline);
    return [say.optedOut(l)];
  }

  // ---- background work ----
  /** Finishes writes that were still uncertain when the customer got the "not booked yet" message. */
  async retryWrites(): Promise<number> {
    const due = await this.db.q<{ case_id: string }>(`select distinct case_id from outbox where status='pending' and next_try_at <= $1 limit 20`, [now()]);
    await Promise.all(due.map(({ case_id }) => this.lock(case_id, async () => {
      const c = (await this.get(case_id))!;
      const deadline = Date.now() + 45_000;
      const inBatch = new Set(c.state.batch.map(String));
      const client = await this.client(c.tenant_id);
      const loose = (await this.db.q<OutboxRow>(`select * from outbox where case_id=$1 and status='pending' order by id`, [case_id])).filter((r) => !inBatch.has(String(r.id)));
      for (const r of loose) await this.outbox.run(client, r, deadline);
      if (!c.state.batch.length) return;
      const replies = await this.runBatch(c, c.language ?? 'en', deadline, false);
      if (c.status !== 'opted_out') await this.send(c, replies);
      await this.save(c);
    }).catch((e) => log('error', 'retry_failed', { why: (e as Error).message }))));
    return due.length;
  }

  /** One reminder, then the desk. Never a second reminder. */
  async sweepSilent(): Promise<void> {
    const ago = (min: number) => new Date(now().getTime() - min * 60_000);
    const silent = await this.db.q(`select id from cases where status='active' and not needs_ops and reminded_at is null and state->'batch' = '[]'::jsonb and greatest(contacted_at, last_customer_at) < $1 limit 50`, [ago(config.reminderAfterMin)]);
    for (const { id } of silent) await this.lock(id, async () => {
      const c = (await this.get(id))!;
      if (c.status !== 'active' || c.reminded_at || c.needs_ops) return;
      const langs = c.last_customer_at ? [c.language ?? 'en'] : this.openingLang(c);
      c.reminded_at = now();
      await this.event(c.id, c.awb, 'reminder_sent', 'agent');
      await this.send(c, [langs.map((l) => `${say.reminder(l, c.brand)} ${this.question(c, l)}`).join('\n\n— — —\n\n')]);
      await this.save(c);
    });
    const lost = await this.db.q(`select id from cases where status='active' and not needs_ops and reminded_at < $1 and (last_customer_at is null or last_customer_at < reminded_at) limit 50`, [ago(config.handoffAfterMin)]);
    for (const { id } of lost) await this.lock(id, async () => {
      const c = (await this.get(id))!;
      c.outcome = c.outcome ?? 'no_reply';
      await this.toOps(c, 'No reply after one reminder');
      await this.save(c);
    });
  }

  // ---- people on the desk ----
  async take(id: string, who: string) {
    return this.lock(id, async () => {
      const c = (await this.get(id))!;
      if (c.status === 'opted_out') throw new Error('This customer opted out and cannot be messaged');
      c.status = 'human'; c.state.pending = {}; c.state.stage = 'open';
      await this.db.q('update cases set taken_by=$2 where id=$1', [id, who]);
      await this.event(id, c.awb, 'taken_over', who); await this.save(c);
    });
  }
  async handBack(id: string, who: string) {
    return this.lock(id, async () => {
      const c = (await this.get(id))!;
      if (c.status !== 'human') return;
      c.status = c.outcome === 'reattempt' || c.outcome === 'rto' ? 'closed' : 'active';
      c.needs_ops = false;
      await this.db.q('update cases set taken_by=null, ops_reason=null where id=$1', [id]);
      await this.event(id, c.awb, 'handed_back', who); await this.save(c);
    });
  }
  async opsSay(id: string, who: string, text: string) {
    return this.lock(id, async () => {
      const c = (await this.get(id))!;
      if (c.status !== 'human') throw new Error('Take over the conversation before replying');
      c.contacted_at = c.contacted_at ?? now();
      await this.send(c, [text], 'ops'); await this.save(c);
    });
  }
  /** A desk member books, fixes or returns by hand. It uses the same outbox, so it is just as safe to repeat. */
  async opsAct(id: string, who: string, action: 'reattempt' | 'rto', payload: { date?: string; slot?: Slot }) {
    return this.lock(id, async () => {
      const c = (await this.get(id))!;
      if (c.status !== 'human') throw new Error('Take over the conversation first');
      if (action === 'reattempt') {
        const why = !payload.date || !payload.slot ? 'missing' : checkSlot(payload.date, payload.slot);
        if (why) throw new Error(`That slot cannot be booked: ${why.replace('_', ' ')}`);
        const [last] = await this.lastBooking(c);
        if (last && last.payload.date === payload.date && last.payload.slot === payload.slot) return 'done';
      }
      const row = await this.outbox.add(c, action, action === 'rto' ? { reason: 'Confirmed by the desk' } : { date: payload.date, slot: payload.slot });
      await this.event(id, c.awb, 'desk_action', who, { action, ...payload });
      const r = await this.outbox.run(await this.client(c.tenant_id), row, Date.now() + 30_000);
      if (r.status === 'done') { c.outcome = action; c.resolved_at = c.resolved_at ?? now(); await this.save(c); }
      if (r.status === 'rejected') throw new Error(`The TMS refused this: ${r.last_error}`);
      return r.status;
    });
  }
}

/** For the timeline: which fields, not their personal content. */
function describe(p: Pending): string {
  if (p.rto) return 'return to seller';
  return [p.address && 'address', p.prepaid && 'online payment', p.date && p.slot && `delivery ${p.date} ${p.slot}`].filter(Boolean).join(', ');
}
