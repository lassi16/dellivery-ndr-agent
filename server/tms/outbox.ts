import type { Db } from '../db.ts';
import { now } from '../clock.ts';
import { log } from '../log.ts';
import { digest } from '../safety/crypto.ts';
import { TmsClient, TmsRejected, TmsUncertain, type Action, type Address, type Shipment } from './client.ts';

export interface OutboxRow {
  id: string; case_id: string; tenant_id: string; awb: string; action: Action; payload: any; idem_key: string;
  status: 'pending' | 'done' | 'rejected' | 'skipped'; attempts: number; last_error: string | null; result: any;
}
export type RecordEvent = (caseId: string, awb: string, type: string, actor: string, detail?: object) => Promise<void>;

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Does the TMS already show what we asked for? */
export function reflects(action: Action, p: any, s: Shipment): boolean {
  switch (action) {
    case 'reattempt': return s.next_attempt?.date === p.date && s.next_attempt?.slot === p.slot && !s.status.startsWith('RTO');
    case 'address': return (['line1', 'landmark', 'city', 'pincode'] as (keyof Address)[]).every((k) => norm(s.address?.[k]) === norm(p[k]));
    case 'payment-mode': return s.payment_mode.toUpperCase().startsWith('PREPAID');
    case 'rto': return s.status.startsWith('RTO');
    case 'opt-out': return s.opted_out === true;
  }
}

const running = new Map<string, Promise<OutboxRow>>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Outbox {
  constructor(private db: Db, private record: RecordEvent) {}

  /** Saves the decision before anything is sent, so a crash cannot lose it or repeat it under a new key. */
  async add(c: { id: string; tenant_id: string; awb: string; ndr_id: string }, action: Action, payload: object): Promise<OutboxRow> {
    const [{ write_seq }] = await this.db.q('update cases set write_seq = write_seq + 1 where id = $1 returning write_seq', [c.id]);
    // The number makes A, then B, then A again three separate decisions. The digest protects against a lost database.
    const key = `${c.ndr_id}:${action}:${write_seq}:${digest(JSON.stringify(payload)).slice(0, 10)}`;
    // A newer decision replaces an unsent older one, so a late retry cannot undo it.
    const replaces = action === 'rto' ? ['reattempt', 'address', 'payment-mode'] : [action];
    await this.db.q(`update outbox set status = 'skipped', last_error = 'replaced by a newer decision'
      where case_id = $1 and status = 'pending' and action = any($2)`, [c.id, replaces]);
    const [row] = await this.db.q<OutboxRow>(
      'insert into outbox (case_id, tenant_id, awb, action, payload, idem_key) values ($1,$2,$3,$4,$5,$6) returning *',
      [c.id, c.tenant_id, c.awb, action, JSON.stringify(payload), key]);
    return row;
  }

  run(client: TmsClient, row: OutboxRow, deadline: number): Promise<OutboxRow> {
    const active = running.get(row.id);
    if (active) return active;
    const job = this.attemptUntil(client, row, deadline).finally(() => running.delete(row.id));
    running.set(row.id, job);
    return job;
  }

  private async attemptUntil(client: TmsClient, start: OutboxRow, deadline: number): Promise<OutboxRow> {
    let row = start;
    let key = row.idem_key;
    for (let i = 0; ; i++) {
      if (row.attempts > 0) {
        // The last attempt may have worked with only its reply lost. Look before sending again.
        try {
          const seen = await client.shipment(row.awb, { priority: 1, deadline: Math.min(deadline, Date.now() + 15_000) });
          if (reflects(row.action, row.payload, seen)) return this.finish(row, 'done', seen, 'read_back');
        } catch (e) {
          if (e instanceof TmsRejected) return this.reject(row, e);
          // Still unknown. Sending again with the same key is safe because the TMS de-duplicates on it.
        }
      }
      try {
        const res = await client.writeOnce(row.awb, row.action, row.payload, key, { deadline });
        if (reflects(row.action, row.payload, res)) return this.finish(row, 'done', res, 'response');
        // A 200 that shows something else means the key was used before for another decision.
        key = `${row.idem_key}:r${i + 1}`;
        await this.record(row.case_id, row.awb, 'write_mismatch', 'system', { action: row.action });
        row = await this.bump(row, 'the TMS answered with an older booking', key);
        if (i >= 5) return row;
      } catch (e) {
        if (e instanceof TmsRejected) return this.reject(row, e);
        if (!(e instanceof TmsUncertain)) throw e;
        row = await this.bump(row, e.message, key);
        await this.record(row.case_id, row.awb, 'write_uncertain', 'system', { action: row.action, attempt: row.attempts, why: e.message });
        const wait = client.backoff(Math.min(i, 5));
        if (Date.now() + wait >= deadline) return row;
        await sleep(wait);
      }
    }
  }

  private async bump(row: OutboxRow, error: string, key: string): Promise<OutboxRow> {
    const delay = Math.min(300, 5 * 2 ** Math.min(row.attempts, 6));
    const [r] = await this.db.q<OutboxRow>(
      `update outbox set attempts = attempts + 1, last_error = $2, idem_key = $3, next_try_at = $4 where id = $1 returning *`,
      [row.id, error, key, new Date(now().getTime() + delay * 1000)]);
    return r;
  }
  private async finish(row: OutboxRow, status: 'done', s: Shipment, how: string): Promise<OutboxRow> {
    const result = { status: s.status, next_attempt: s.next_attempt, payment_mode: s.payment_mode, payment_link: s.payment_link ?? null };
    const [r] = await this.db.q<OutboxRow>(
      `update outbox set status = $2, result = $3, attempts = attempts + 1, done_at = now() where id = $1 returning *`, [row.id, status, JSON.stringify(result)]);
    await this.record(row.case_id, row.awb, 'write_done', 'system', { action: row.action, confirmed_by: how, attempts: r.attempts, ...(row.action === 'reattempt' ? row.payload : {}) });
    log('info', 'write_done', { awb: row.awb, action: row.action, attempts: r.attempts, confirmed_by: how });
    return r;
  }
  private async reject(row: OutboxRow, e: TmsRejected): Promise<OutboxRow> {
    const [r] = await this.db.q<OutboxRow>(`update outbox set status = 'rejected', last_error = $2, attempts = attempts + 1 where id = $1 returning *`, [row.id, e.code]);
    await this.record(row.case_id, row.awb, 'write_rejected', 'system', { action: row.action, code: e.code });
    return r;
  }
  async skip(ids: string[]) {
    if (ids.length) await this.db.q(`update outbox set status = 'skipped', last_error = 'an earlier step was rejected' where id = any($1) and status = 'pending'`, [ids]);
  }
}
