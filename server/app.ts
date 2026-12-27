import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Engine } from './agent/engine.ts';
import { allBrandRules } from './brands.ts';
import { now } from './clock.ts';
import { config } from './config.ts';
import { log } from './log.ts';
import { same, sign } from './safety/crypto.ts';
import { LiveRun } from './sim/run.ts';
import { twoSides } from './stories.ts';
import { TmsRejected, TmsUncertain } from './tms/client.ts';
import { autoContact, autoSince, contactNext, intake, PROMISE_MIN, setAutoContact, sweepNdrs } from './worker.ts';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
class Bad extends Error { constructor(public code: number, m: string) { super(m); } }
const chatToken = (id: string) => sign(`chat:${id}`).slice(0, 32);

export async function buildApp(engine: Engine, liveTenant: string | null) {
  const app = Fastify({ logger: false, bodyLimit: 32 * 1024, trustProxy: true });
  const { db } = engine;
  app.setErrorHandler((e: any, req, reply) => {
    const code = e instanceof Bad ? e.code : e instanceof TmsRejected ? 422 : e instanceof TmsUncertain ? 502 : e.statusCode ?? 500;
    if (code >= 500) log('error', 'request_failed', { route: req.routeOptions.url, why: e.message });
    reply.code(code).send({ error: code === 500 ? 'Something went wrong' : code === 502 ? 'The TMS is not answering. Try again.' : e.message });
  });
  app.get('/healthz', async () => { await db.q('select 1'); return { ok: true, llm: !!config.llmKey, eval_hooks: config.evalHooks }; });

  // ---- test hooks: exact shapes from the assignment, behind EVAL_HOOKS ----
  if (config.evalHooks) {
    app.post('/api/eval/conversations', async (req) => {
      const b = (req.body ?? {}) as { awb?: unknown; tms_api_key?: unknown };
      if (typeof b.awb !== 'string' || !b.awb || typeof b.tms_api_key !== 'string' || !b.tms_api_key) throw new Bad(400, 'awb and tms_api_key are required');
      const tenant = await engine.tenant(b.tms_api_key);
      const ndr = await (await engine.client(tenant)).ndrFor(b.awb, { priority: 0, deadline: Date.now() + 75_000 });
      if (!ndr) throw new Bad(404, 'no failed delivery found for this awb');
      const { id } = await engine.upsertCase(tenant, 'eval', ndr);
      return { conversation_id: id, messages: (await engine.start(id)).map((text) => ({ text })) };
    });
    app.post('/api/eval/conversations/:id/messages', async (req) => {
      const { id } = req.params as { id: string }, text = (req.body as any)?.text;
      if (typeof text !== 'string') throw new Bad(400, 'text is required');
      const c = await engine.get(id);
      if (!c || c.channel !== 'eval') throw new Bad(404, 'no such conversation');
      return { messages: (await engine.receive(id, text.slice(0, 2000))).map((t) => ({ text: t })) };
    });
  }

  // ---- customer chat: the link carries its own signature ----
  const chatCase = async (req: FastifyRequest) => {
    const { id, token } = req.params as { id: string; token: string };
    if (!same(token, chatToken(id))) throw new Bad(404, 'This chat link is not valid');
    const c = await engine.get(id);
    if (!c) throw new Bad(404, 'This chat link is not valid');
    return c;
  };
  app.get('/api/chat/:id/:token', async (req) => {
    const c = await chatCase(req);
    const messages = await db.q('select id, sender, text, created_at from messages where case_id=$1 order by id', [c.id]);
    return { brand: c.brand, opted_out: c.status === 'opted_out', suggestions: engine.suggestions(c), language: c.language, messages: messages.map((m) => ({ ...m, id: String(m.id) })) };
  });
  const recent = new Map<string, number[]>();
  app.post('/api/chat/:id/:token', async (req) => {
    const c = await chatCase(req), text = String((req.body as any)?.text ?? '').trim();
    if (!text) throw new Bad(400, 'Type a message first');
    const t = Date.now(), last = (recent.get(c.id) ?? []).filter((x) => x > t - 60_000);
    if (last.length >= 20) throw new Bad(429, 'Too many messages. Please wait a minute.');
    recent.set(c.id, [...last, t]);
    if (recent.size > 5000) recent.clear();
    await engine.receive(c.id, text.slice(0, 2000));
    return { ok: true };
  });

  // ---- webhook: a hint only. The event itself is always read back from the TMS. ----
  app.post('/api/webhooks/tms/:secret', async (req, reply) => {
    if (!same((req.params as any).secret, sign('webhook').slice(0, 32))) throw new Bad(404, 'not found');
    const b = req.body as any, awb = b?.awb ?? b?.data?.awb ?? b?.ndr?.awb;
    reply.code(202).send({ ok: true });
    if (!liveTenant || typeof awb !== 'string') return reply;
    engine.client(liveTenant).then((c) => c.ndrFor(awb, { priority: 1 })).then((n) => n && engine.upsertCase(liveTenant, 'live', n)).catch((e) => log('warn', 'webhook_read_failed', { why: e.message }));
    return reply;
  });

  // ---- ops console ----
  const cookie = (req: FastifyRequest) => /(?:^|;\s*)ops=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
  const who = (req: FastifyRequest) => {
    const [name, until, mac] = decodeURIComponent(cookie(req)).split('|');
    return mac && Number(until) > Date.now() && same(mac, sign(`ops:${name}|${until}`)) ? name : null;
  };
  const fails = new Map<string, { n: number; until: number }>();
  app.post('/api/ops/login', async (req, reply) => {
    const b = req.body as any, f = fails.get(req.ip);
    if (f && f.n >= 8 && f.until > Date.now()) throw new Bad(429, 'Too many attempts. Wait 5 minutes.');
    const user = config.opsUsers.get(String(b?.name ?? '').replace(/[|\r\n;]/g, '').trim().toLowerCase());
    if (!same(String(b?.password ?? ''), user?.password ?? config.opsPassword)) {
      fails.set(req.ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 300_000 });
      throw new Bad(401, 'Wrong ID or password');
    }
    fails.delete(req.ip);
    const name = user?.id ?? (String(b?.name ?? '').replace(/[|\r\n;]/g, '').trim().slice(0, 40) || 'Desk'), until = Date.now() + 12 * 3600_000;
    const value = encodeURIComponent(`${name}|${until}|${sign(`ops:${name}|${until}`)}`);
    reply.header('set-cookie', `ops=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${config.production ? '; Secure' : ''}`);
    return { name };
  });
  app.register(async (ops) => {
    ops.addHook('preHandler', async (req) => { const n = who(req); if (!n) throw new Bad(401, 'Sign in first'); (req as any).who = n; });
    const me = (req: FastifyRequest) => (req as any).who as string;

    ops.get('/me', async (req) => ({ name: me(req), live: !!liveTenant, auto: await autoContact(db), llm: config.llmKey ? config.llmModel : null, brands: allBrandRules(), intake }));

    ops.get('/cases', async (req) => {
      const f = req.query as Record<string, string>, p: unknown[] = [], where: string[] = [];
      const add = (sql: string, v: unknown) => { p.push(v); where.push(sql.replaceAll('?', `$${p.length}`)); };
      add('channel = ?', f.channel === 'eval' ? 'eval' : 'live');
      if (f.view === 'attention') where.push('needs_ops'); else if (f.view === 'disputes') where.push(`story = 'disputes'`); else if (f.view) add('status = ?', f.view);
      if (f.reason) add('reason_code = ?', f.reason);
      if (f.brand) add('brand = ?', f.brand);
      if (f.language) add('language = ?', f.language);
      if (f.outcome) add('outcome = ?', f.outcome);
      if (f.search) add('(awb ilike ? or customer_name ilike ?)', `%${f.search.replace(/[%_\\]/g, '\\$&')}%`);
      const w = where.join(' and '), page = Math.max(1, Number(f.page) || 1);
      const [{ n }] = await db.q(`select count(*)::int as n from cases where ${w}`, p);
      const rows = await db.q(`select id, awb, brand, reason_code, customer_name, language, status, outcome, needs_ops, ops_reason, taken_by, story, attempted_at, contacted_at, last_customer_at, updated_at,
        (select text from messages m where m.case_id=cases.id order by id desc limit 1) as last_text from cases where ${w}
        order by needs_ops desc, (contacted_at is null), greatest(last_customer_at, contacted_at) desc nulls last, attempted_at desc limit 50 offset ${(page - 1) * 50}`, p);
      return { total: n, page, pages: Math.max(1, Math.ceil(n / 50)), rows };
    });
    ops.get('/cases/:id', async (req) => {
      const id = (req.params as any).id;
      const [c] = await db.q(`select id, awb, ndr_id, brand, reason_code, courier_remark, attempt_no, attempted_at, payment_mode, cod_amount, item, customer_name, phone, address, status, needs_ops, ops_reason, taken_by, language, outcome, contacted_at, resolved_at, channel, story, claims, story_text, story_at from cases where id=$1`, [id]);
      if (!c) throw new Bad(404, 'No such case');
      c.phone = c.phone ? `******${String(c.phone).slice(-4)}` : null;
      return {
        case: c, chat_url: `/chat/${id}/${chatToken(id)}`,
        messages: (await db.q('select id, sender, text, created_at from messages where case_id=$1 order by id', [id])).map((m) => ({ ...m, id: String(m.id) })),
        events: (await db.q('select id, type, actor, detail, at from events where case_id=$1 order by id', [id])).map((e) => ({ ...e, id: String(e.id) })),
        writes: (await db.q('select id, action, payload, status, attempts, last_error, created_at, done_at from outbox where case_id=$1 order by id', [id])).map((e) => ({ ...e, id: String(e.id) })),
      };
    });
    /** What the TMS itself shows, side by side with our own timeline. */
    ops.get('/cases/:id/tms', async (req) => {
      const c = await engine.get((req.params as any).id);
      if (!c) throw new Bad(404, 'No such case');
      const s = await (await engine.client(c.tenant_id)).shipment(c.awb, { priority: 1, deadline: Date.now() + 20_000 });
      return { status: s.status, next_attempt: s.next_attempt, payment_mode: s.payment_mode, opted_out: s.opted_out, address: s.address, timeline: s.timeline ?? [] };
    });
    const desk = (path: string, fn: (id: string, name: string, body: any) => Promise<unknown>) =>
      ops.post(`/cases/:id/${path}`, async (req) => {
        const id = (req.params as any).id;
        if (!(await engine.get(id))) throw new Bad(404, 'No such case');
        try { return { ok: true, result: await fn(id, me(req), req.body ?? {}) }; }
        catch (e) { if (e instanceof TmsUncertain || (e as any).constructor !== Error) throw e; throw new Bad(409, (e as Error).message); }
      });
    desk('start', (id) => engine.start(id));
    desk('take', (id, n) => engine.take(id, n));
    desk('handback', (id, n) => engine.handBack(id, n));
    desk('say', async (id, n, b) => { const t = String(b.text ?? '').trim(); if (!t) throw new Error('Type a message first'); return engine.opsSay(id, n, t.slice(0, 2000)); });
    desk('act', async (id, n, b) => { if (b.action !== 'reattempt' && b.action !== 'rto') throw new Error('Unknown action'); return engine.opsAct(id, n, b.action, { date: b.date, slot: b.slot }); });

    ops.get('/metrics', async (req) => {
      const channel = (req.query as any).channel === 'eval' ? 'eval' : 'live';
      const base = `from cases where channel='${channel}'`;
      const [m] = await db.q(`select count(*)::int as total,
        count(contacted_at)::int as contacted, count(last_customer_at)::int as replied,
        count(*) filter (where contacted_at is not null and outcome in ('reattempt','address_updated','prepaid','rto'))::int as resolved,
        count(*) filter (where outcome='reattempt')::int as rescued,
        count(*) filter (where outcome in ('address_updated','prepaid'))::int as fixed_no_slot,
        count(*) filter (where outcome='rto')::int as rto, count(*) filter (where status='opted_out')::int as opted_out,
        count(*) filter (where needs_ops)::int as needs_ops, count(*) filter (where status='human')::int as with_desk,
        percentile_cont(0.5) within group (order by extract(epoch from resolved_at - contacted_at)) filter (where resolved_at is not null) as median_resolve_s ${base}`);
      // Judged on failures we heard about in time to keep the promise. One still waiting inside its 30 minutes is not counted yet.
      const [first] = await db.q(`select count(*)::int as due, count(*) filter (where contacted_at <= attempted_at + $1::int * interval '1 minute')::int as on_time,
        percentile_cont(0.5) within group (order by extract(epoch from contacted_at - attempted_at)) filter (where contacted_at is not null) as median_s ${base}
        and ($3::timestamptz is null or created_at >= $3) and created_at <= attempted_at + $1::int * interval '1 minute' and (contacted_at is not null or (status='new' and attempted_at < $2::timestamptz - $1::int * interval '1 minute'))`, [PROMISE_MIN, now(), await autoSince(db)]);
      const [waiting] = await db.q(`select count(*)::int as n ${base} and status='new' and attempted_at > $1::timestamptz - $2::int * interval '1 hour'`, [now(), config.contactMaxAgeH]);
      const by = (col: string) => db.q(`select coalesce(${col}, 'not set') as name, count(contacted_at)::int as contacted, count(*) filter (where outcome='reattempt')::int as rescued ${base} group by 1 order by 2 desc, 1`);
      const [llm] = await db.q(`select count(*)::int as calls, coalesce(sum(cost_usd),0)::float as usd from llm_calls l join cases c on c.id=l.case_id where c.channel='${channel}'`);
      const [w] = await db.q(`select count(*) filter (where o.status='pending')::int as pending, count(*) filter (where o.status='done' and o.attempts>1)::int as recovered, count(*) filter (where o.status='done')::int as done from outbox o join cases c on c.id=o.case_id where c.channel='${channel}'`);
      return { ...m, by_reason: await by('reason_code'), by_language: await by('language'), by_brand: await by('brand'), first_contact: { ...first, waiting: waiting.n, auto: await autoContact(db) }, llm_calls: llm.calls, cost_inr: llm.usd * config.usdInr, writes: w };
    });

    // ---- the live run: one at a time, in its own memory ----
    let run: LiveRun | null = null, changing = false;
    app.addHook('onClose', async () => { await run?.stop(); });
    ops.post('/run', async (req) => {
      if (changing) throw new Bad(409, 'The run is still starting');
      changing = true;
      try {
        const b = (req.body ?? {}) as { count?: number; faults?: boolean; pack?: boolean }, old = run;
        run = null;
        await old?.stop();
        run = await (b.pack ? LiveRun.start(300, !!b.faults, 1.25, true) : LiveRun.start(Math.min(80, Math.max(10, Number(b.count) || 60)), !!b.faults));
        return { ok: true };
      } finally { changing = false; }
    });
    ops.post('/run/faults', async (req) => { if (!run) throw new Bad(409, 'Start a run first'); run.setFaults(!!(req.body as any)?.on); return { ok: true }; });
    ops.get('/run', async () => (run ? run.view() : { total: 0, running: false }));

    /** Courier's reason next to the customer's words. */
    ops.get('/sides', async (req) => {
      const source = (req.query as any).source;
      if (source === 'run') { if (!run) throw new Bad(409, 'Start a live run first'); return run.sides(); }
      return twoSides(db, source === 'eval' ? 'eval' : 'live');
    });

    ops.post('/sync', async () => { if (!liveTenant) throw new Bad(409, 'Set TMS_API_KEY first'); void sweepNdrs(engine, liveTenant); return { ok: true }; });
    ops.post('/contact', async (req) => {
      if (!liveTenant) throw new Bad(409, 'Set TMS_API_KEY first');
      return { started: await contactNext(engine, liveTenant, Math.min(10, Math.max(1, Number((req.body as any)?.count) || 5))) };
    });
    ops.post('/auto', async (req) => {
      if (!liveTenant) throw new Bad(409, 'Set TMS_API_KEY first');
      const on = !!(req.body as any)?.on;
      await setAutoContact(db, on);
      log('info', 'auto_contact', { on, by: me(req) });
      return { on };
    });
    /** Makes a fresh failed delivery in the sandbox and starts the chat, for demos. */
    ops.post('/demo', async (req) => {
      if (!liveTenant) throw new Bad(409, 'Set TMS_API_KEY first');
      const b = req.body as any;
      const reasons = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
      const client = await engine.client(liveTenant), input = { reason_code: reasons.includes(b?.reason_code) ? b.reason_code : reasons[0], language: b?.language || undefined, customer_name: 'Demo Customer' };
      const ndr = await client.createTestNdr(input).catch(() => client.createTestNdr(input)).catch((e) => { if (e instanceof TmsUncertain) return null; throw e; });
      if (!ndr) {
        // The sandbox sometimes cannot make new deliveries for hours. One of the 2,000 it came with works just as well.
        const [spare] = await db.q(`select id from cases where tenant_id=$1 and channel='live' and status='new' order by (reason_code=$2) desc, (preferred_language is not distinct from $3) desc, attempted_at desc limit 1`, [liveTenant, input.reason_code, input.language ?? null]);
        if (!spare) throw new Bad(502, 'The TMS sandbox cannot make a test delivery right now. Try again later.');
        await engine.start(spare.id);
        return { id: spare.id, existing: true };
      }
      // Sandbox deliveries all share one phone number, so a demo STOP must not silence the next demo.
      ndr.customer.phone = ndr.awb;
      const { id } = await engine.upsertCase(liveTenant, 'live', ndr);
      await engine.start(id);
      return { id };
    });
  }, { prefix: '/api/ops' });

  // ---- pages ----
  if (existsSync(dist)) {
    app.register(fastifyStatic, { root: dist, index: ['index.html'] });
    app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.header('referrer-policy', 'no-referrer').sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  }
  return app;
}
