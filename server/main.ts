import { buildApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { log } from './log.ts';
import { Engine } from './agent/engine.ts';
import { defaultReader } from './agent/llm.ts';
import { sign } from './safety/crypto.ts';
import { startWorker } from './worker.ts';

async function main() {
  const db = await openDb();
  const engine = new Engine(db, { reader: defaultReader() });
  const tenant = config.tmsApiKey ? await engine.tenant(config.tmsApiKey) : null;
  if (!tenant) log('warn', 'no_tms_key', { note: 'TMS_API_KEY is not set; only the test hooks can start conversations' });
  const app = await buildApp(engine, tenant);
  await app.listen({ port: config.port, host: config.host });
  if (config.opsUsersSkipped.length) log('warn', 'weak_ops_users_skipped', { count: config.opsUsersSkipped.length, note: 'Passwords in OPS_USERS need 10 characters or more on a deployment' });
  const stop = startWorker(engine, tenant);
  log('info', 'started', { port: config.port, llm: config.llmKey ? config.llmModel : 'off', eval_hooks: config.evalHooks });
  if (tenant && config.publicUrl) {
    engine.client(tenant).then((c) => c.registerWebhook(`${config.publicUrl}/api/webhooks/tms/${sign('webhook').slice(0, 32)}`)).then(() => log('info', 'webhook_registered'), (e) => log('warn', 'webhook_not_registered', { why: e.message }));
  }
  const awake = config.keepAwake && config.publicUrl
    ? setInterval(() => { fetch(`${config.publicUrl}/healthz`, { signal: AbortSignal.timeout(20_000) }).catch((e) => log('warn', 'keep_awake_failed', { why: e.message })); }, 10 * 60_000)
    : undefined;
  const quit = async () => { stop(); clearInterval(awake); await app.close(); await db.close(); process.exit(0); };
  process.on('SIGTERM', quit); process.on('SIGINT', quit);
}
main().catch((e) => { log('error', 'start_failed', { why: e.message }); process.exit(1); });
