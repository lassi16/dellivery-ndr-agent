process.env.LOG_SILENT = '1';
import { openDb } from '../server/db.ts';
import { Engine } from '../server/agent/engine.ts';
import { TmsClient } from '../server/tms/client.ts';
import { FakeTms } from '../server/sim/fake-tms.ts';
import type { Reader } from '../server/agent/llm.ts';

export async function kit(o: { reader?: Reader; budget?: number; rpm?: number } = {}) {
  const tms = await new FakeTms().listen(), db = await openDb('', 'memory');
  const engine = new Engine(db, { reader: o.reader, messageBudgetMs: o.budget ?? 20_000, makeClient: (k) => new TmsClient(tms.url, k, { rpm: o.rpm ?? 100_000, baseDelayMs: 5, timeoutMs: 1000 }) });
  const tenant = await engine.tenant('test-key');
  const open = async (reason: string, over: any = {}, channel: 'live' | 'eval' = 'eval') => {
    const ndr = tms.add(reason, over);
    const { id } = await engine.upsertCase(tenant, channel, ndr);
    const first = await engine.start(id);
    return { id, awb: ndr.awb as string, first, say: (t: string) => engine.receive(id, t), ship: () => tms.ships.get(ndr.awb), case: () => engine.get(id) };
  };
  return { tms, db, engine, tenant, open, end: async () => { await tms.close(); await db.close(); } };
}
