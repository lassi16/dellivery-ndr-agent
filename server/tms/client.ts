import { log } from '../log.ts';
import type { Slot } from '../clock.ts';

export interface Address { line1: string; landmark?: string | null; city: string; pincode: string }
export interface Ndr {
  ndr_id: string; awb: string; brand: string; reason_code: string; courier_remark?: string; attempt_no?: number;
  attempted_at?: string; payment_mode?: string; cod_amount?: number; status?: string;
  customer: { name?: string; phone?: string; preferred_language?: string | null }; address: Address;
  items?: { name: string; qty: number }[];
}
export interface Shipment {
  awb: string; status: string; payment_mode: string; next_attempt: { date: string; slot: Slot } | null; opted_out: boolean;
  address: Address; payment_link?: string | null; timeline?: { at: string; event: string; detail: string }[];
}
export type Action = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';

/** The TMS answered and said no. Sending the same thing again will not help. */
export class TmsRejected extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
/** We do not know whether the TMS acted: a dropped connection, a timeout, a 5xx, or no request budget left. */
export class TmsUncertain extends Error {}

/** 0 = a customer is waiting, 1 = finishing a write, 2 = background polling. */
export type Priority = 0 | 1 | 2;
export interface CallOptions { priority?: Priority; deadline?: number }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sliding one-minute window. Lower priority numbers go first; polling always leaves room for customers. */
export class RateLimiter {
  private sent: number[] = [];
  private pausedUntil = 0;
  private queue: { priority: Priority; go: (ok: boolean) => void; deadline: number }[] = [];
  private timer: NodeJS.Timeout | null = null;
  constructor(private perMinute: number, private windowMs = 60_000) {}

  pause(ms: number) { this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms); }

  take(priority: Priority, deadline: number): Promise<boolean> {
    return new Promise((go) => {
      const at = this.queue.findIndex((w) => w.priority > priority);
      this.queue.splice(at < 0 ? this.queue.length : at, 0, { priority, go, deadline });
      this.pump();
    });
  }
  private pump() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const t = Date.now();
    this.sent = this.sent.filter((s) => s > t - this.windowMs);
    this.queue = this.queue.filter((w) => { if (w.deadline <= t) { w.go(false); return false; } return true; });
    while (this.queue.length && t >= this.pausedUntil) {
      const head = this.queue[0];
      const reserve = head.priority === 2 ? Math.ceil(this.perMinute * 0.4) : 0;
      if (this.sent.length >= this.perMinute - reserve) break;
      this.queue.shift(); this.sent.push(t); head.go(true);
    }
    if (this.queue.length) {
      const next = Math.min(...this.queue.map((w) => w.deadline), Math.max(this.pausedUntil, (this.sent[0] ?? t) + this.windowMs));
      this.timer = setTimeout(() => this.pump(), Math.min(Math.max(20, next - t + 5), 1000));
    }
  }
}

export interface TmsOptions { rpm?: number; timeoutMs?: number; baseDelayMs?: number; windowMs?: number }

export class TmsClient {
  readonly limiter: RateLimiter;
  private timeoutMs: number;
  private baseDelayMs: number;
  constructor(private baseUrl: string, private key: string, opts: TmsOptions = {}) {
    this.limiter = new RateLimiter(opts.rpm ?? 28, opts.windowMs);
    this.timeoutMs = opts.timeoutMs ?? 8000;
    this.baseDelayMs = opts.baseDelayMs ?? 300;
  }

  /** One HTTP attempt. Throws TmsUncertain, TmsRejected, or returns the body. */
  private async once<T>(method: string, path: string, body: unknown, headers: Record<string, string>, priority: Priority, deadline: number): Promise<T> {
    if (!(await this.limiter.take(priority, deadline))) throw new TmsUncertain('no request budget before the deadline');
    let res: Response, text: string;
    try {
      res = await fetch(this.baseUrl + path, {
        method,
        headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(Math.max(500, Math.min(this.timeoutMs, deadline - Date.now()))),
      });
      text = await res.text();
    } catch (e) {
      throw new TmsUncertain(`no response: ${(e as Error).name}`);
    }
    if (res.status === 429) {
      const wait = (Number(res.headers.get('retry-after')) || 5) * 1000;
      this.limiter.pause(wait);
      throw new TmsUncertain('rate limited');
    }
    if (res.status >= 500) throw new TmsUncertain(`TMS returned ${res.status}`);
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { throw new TmsUncertain('unreadable response'); }
    if (!res.ok) throw new TmsRejected(res.status, json?.error?.code || `HTTP_${res.status}`, json?.error?.message || 'rejected');
    return json as T;
  }

  /** Reads are safe to repeat, so they retry with backoff until the deadline. */
  async read<T>(path: string, opts: CallOptions = {}): Promise<T> {
    const deadline = opts.deadline ?? Date.now() + 30_000;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>('GET', path, undefined, {}, opts.priority ?? 0, deadline);
      } catch (e) {
        if (!(e instanceof TmsUncertain)) throw e;
        const wait = this.backoff(attempt);
        if (attempt >= 7 || Date.now() + wait >= deadline) throw e;
        log('warn', 'tms_read_retry', { path: path.split('?')[0], attempt, why: e.message });
        await sleep(wait);
      }
    }
  }
  backoff(attempt: number) { return Math.random() * 0.5 * this.baseDelayMs * 2 ** attempt + 0.5 * this.baseDelayMs * 2 ** attempt; }

  /** One write attempt. Repeating is the outbox's job, because it must look before it repeats. */
  writeOnce(awb: string, action: Action, payload: unknown, idemKey: string, opts: CallOptions = {}): Promise<Shipment> {
    return this.once('POST', `/v1/shipments/${encodeURIComponent(awb)}/${action}`, payload, { 'idempotency-key': idemKey }, opts.priority ?? 1, opts.deadline ?? Date.now() + 30_000);
  }

  shipment(awb: string, opts?: CallOptions) { return this.read<Shipment>(`/v1/shipments/${encodeURIComponent(awb)}`, opts); }
  async ndrFor(awb: string, opts?: CallOptions): Promise<Ndr | null> {
    const page = await this.read<{ data: Ndr[] }>(`/v1/ndr?awb=${encodeURIComponent(awb)}`, opts);
    const mine = page.data.filter((n) => n.awb === awb);
    return mine.find((n) => n.status !== 'closed') ?? mine[0] ?? null;
  }
  pincode(pin: string, opts?: CallOptions) {
    return this.read<{ pincode: string; valid: boolean; serviceable: boolean }>(`/v1/pincodes/${encodeURIComponent(pin)}`, opts);
  }
  /** Walks every page. Events can move between pages while we read, so callers must de-duplicate by ndr_id. */
  async *openNdrs(opts: CallOptions = {}): AsyncGenerator<Ndr[]> {
    let page: number | null = 1;
    while (page) {
      const body: { data: Ndr[]; next_page: number | null } = await this.read(`/v1/ndr?status=open&page=${page}&per_page=50`, {
        priority: 2, deadline: Date.now() + 180_000, ...opts,
      });
      yield body.data;
      page = body.next_page;
    }
  }
  async registerWebhook(url: string) { return this.once('POST', '/v1/webhooks', { url }, {}, 2, Date.now() + 60_000); }
  async createTestNdr(input: { reason_code: string; language?: string; customer_name?: string }): Promise<Ndr> {
    return this.once('POST', '/v1/sandbox/ndr', input, {}, 0, Date.now() + 30_000);
  }
}
