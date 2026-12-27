import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { addDays, istToday, weekday } from '../clock.ts';

/** A stand-in for the TMS that copies the behaviour measured on the real sandbox, with faults on demand. Used by the tests and the live run. */
export class FakeTms {
  ships = new Map<string, any>();
  ndrs: any[] = [];
  keys = new Map<string, any>();
  requests: { method: string; path: string; key?: string }[] = [];
  /** Decide per request: 'ok', 'fail' (500, nothing done), 'lost' (done, connection dropped), 'lost500' (done, but a 500 comes back). */
  fault: (method: string, path: string, n: number) => 'ok' | 'fail' | 'lost' | 'lost500' | 'limit' = () => 'ok';
  unserved = new Set(['999999', '560001']);
  url = '';
  private server!: Server;

  add(reason: string, over: any = {}) {
    const n = this.ndrs.length + 1, awb = `DLVT${String(n).padStart(6, '0')}`;
    const ndr = {
      ndr_id: `NDRT${n}`, awb, brand: 'Plum', reason_code: reason, courier_remark: '', attempt_no: 1, attempted_at: new Date().toISOString(), payment_mode: 'COD', cod_amount: 899, status: 'open',
      customer: { name: 'Kavya Sharma', phone: '9876543210', preferred_language: null }, address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, items: [{ sku: 'S', name: 'Kurta', qty: 1 }], ...over,
    };
    this.ndrs.push(ndr);
    this.ships.set(awb, { awb, brand: ndr.brand, status: 'NDR', payment_mode: 'COD', cod_amount: ndr.cod_amount, address: ndr.address, next_attempt: null, opted_out: false, timeline: [] });
    return ndr;
  }
  /** Milliseconds before each answer, so a run looks and queues like a real network. */
  delay: () => number = () => 0;
  /** The same update recorded more than once for a shipment. */
  repeats() {
    let n = 0;
    for (const s of this.ships.values()) { const seen = new Set<string>(); for (const e of s.timeline) { const k = `${e.event} ${e.detail}`; if (seen.has(k)) n++; seen.add(k); } }
    return n;
  }
  events = (awb: string, type: string) => this.ships.get(awb).timeline.filter((e: any) => e.event === type);

  act(path: string, body: any): [number, any] {
    const [, awb, action] = path.match(/^\/v1\/shipments\/([^/]+)\/(.+)$/)!;
    const s = this.ships.get(awb);
    if (!s) return [404, { error: { code: 'NOT_FOUND' } }];
    const bad = (code: string): [number, any] => [422, { error: { code, message: code } }];
    const log = (event: string, detail = '') => s.timeline.push({ at: new Date().toISOString(), event, detail });
    if (s.opted_out && action !== 'opt-out') return [409, { error: { code: 'OPTED_OUT' } }];
    if (action === 'reattempt') {
      const today = istToday();
      if (body.date < today || body.date > addDays(today, 3) || weekday(body.date) === 0) return bad('BAD_DATE');
      if (!['morning', 'afternoon', 'evening'].includes(body.slot)) return bad('BAD_SLOT');
      s.status = 'REATTEMPT_SCHEDULED'; s.next_attempt = { date: body.date, slot: body.slot }; log('REATTEMPT_SCHEDULED', `${body.date} ${body.slot}`);
    } else if (action === 'address') {
      if (!/^[1-9]\d{5}$/.test(body.pincode)) return bad('BAD_PINCODE');
      if (this.unserved.has(body.pincode)) return bad('NOT_SERVICEABLE');
      s.address = { line1: body.line1, landmark: body.landmark || null, city: body.city, pincode: body.pincode }; log('ADDRESS_UPDATED');
    } else if (action === 'payment-mode') { s.payment_mode = 'PREPAID_PENDING'; s.payment_link = `https://pay.example/${awb}`; log('PAYMENT_MODE'); }
    else if (action === 'rto') { s.status = 'RTO_CONFIRMED'; s.next_attempt = null; log('RTO_CONFIRMED'); }
    else if (action === 'opt-out') { s.opted_out = true; log('CUSTOMER_OPTED_OUT'); }
    return [200, { ...s, timeline: undefined }];
  }

  async listen() {
    this.server = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', async () => {
        const wait = this.delay();
        if (wait) await new Promise((r) => setTimeout(r, wait));
        const u = new URL(req.url!, 'http://x'), key = req.headers['idempotency-key'] as string | undefined;
        this.requests.push({ method: req.method!, path: u.pathname, key });
        const reply = (code: number, body: any, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
        const f = this.fault(req.method!, u.pathname, this.requests.length);
        if (f === 'fail') return reply(500, { error: { code: 'INTERNAL' } });
        if (f === 'limit') return reply(429, { error: { code: 'RATE_LIMITED' } }, { 'retry-after': '1' });
        let out: [number, any];
        if (req.method === 'POST') {
          if (key && this.keys.has(key)) out = this.keys.get(key);
          else { out = this.act(u.pathname, raw ? JSON.parse(raw) : {}); if (key && out[0] === 200) this.keys.set(key, JSON.parse(JSON.stringify(out))); }
        } else if (u.pathname.startsWith('/v1/pincodes/')) {
          const pin = u.pathname.split('/').pop()!; const valid = /^[1-9]\d{5}$/.test(pin);
          out = [200, { pincode: pin, valid, serviceable: valid && !this.unserved.has(pin) }];
        } else if (u.pathname === '/v1/ndr') {
          const awb = u.searchParams.get('awb'), page = Number(u.searchParams.get('page') || 1), per = 50;
          const all = this.ndrs.filter((n) => !awb || n.awb === awb);
          out = [200, { data: all.slice((page - 1) * per, page * per), page, per_page: per, total: all.length, next_page: page * per < all.length ? page + 1 : null }];
        } else { const s = this.ships.get(u.pathname.split('/')[3]); out = s ? [200, s] : [404, { error: { code: 'NOT_FOUND' } }]; }
        if (f === 'lost') return void req.socket.destroy();
        if (f === 'lost500') return reply(500, { error: { code: 'INTERNAL' } });
        reply(...out);
      });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  close() { this.server.closeAllConnections(); return new Promise((r) => this.server.close(r)); }
}
