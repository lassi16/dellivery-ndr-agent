import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

if (existsSync('.env')) process.loadEnvFile('.env');

const env = process.env;
const num = (name: string, fallback: number) => {
  const n = Number(env[name]);
  return env[name] && Number.isFinite(n) ? n : fallback;
};

const production = env.NODE_ENV === 'production';
for (const name of ['APP_SECRET', 'OPS_PASSWORD']) {
  if (production && !env[name]) throw new Error(`${name} must be set in production`);
}

// On a laptop, keep one generated secret so chat links survive a restart.
function localSecret() {
  const file = '.data/secret';
  if (!existsSync(file)) { mkdirSync('.data', { recursive: true }); writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 }); }
  return readFileSync(file, 'utf8');
}

// OPS_USERS=asha:secret1,ravi:secret2. A deployment skips anyone whose password is easy to guess.
export function parseUsers(text: string, strict: boolean) {
  const users = new Map<string, { id: string; password: string }>(), skipped: string[] = [];
  for (const part of text.split(',')) {
    const at = part.indexOf(':'), id = part.slice(0, at).trim(), password = part.slice(at + 1).trim();
    if (at < 1 || !id || !password) continue;
    if (strict && password.length < 10) skipped.push(id); else users.set(id.toLowerCase(), { id, password });
  }
  return { users, skipped };
}
const ops = parseUsers(env.OPS_USERS || '', production);

// Groq is the free choice, so it comes first when both keys are set. LLM_MODEL only counts if it fits the provider in use.
export function pickLlm(e: Record<string, string | undefined>) {
  const model = (e.LLM_MODEL || '').trim(), claude = model.startsWith('claude-');
  const groq = (e.GROQ_API_KEY || '').trim(), anthropic = (e.ANTHROPIC_API_KEY || '').trim();
  if (groq) return { provider: 'groq' as const, key: groq, model: model && !claude ? model : 'openai/gpt-oss-120b' };
  if (anthropic) return { provider: 'anthropic' as const, key: anthropic, model: claude ? model : 'claude-opus-5-6' };
  return { provider: null, key: '', model: '' };
}
const llm = pickLlm(env);

export const config = {
  production,
  port: num('PORT', 3000),
  // On a laptop, answer only that laptop. Some Windows machines resolve localhost to IPv6 alone, so open http://localhost and not 127.0.0.1. A deployment has to answer the network.
  host: env.HOST || (production ? '0.0.0.0' : 'localhost'),
  tmsBaseUrl: (env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
  tmsApiKey: env.TMS_API_KEY || '',
  tmsRpm: num('TMS_RPM', 28),
  llmProvider: llm.provider,
  llmKey: llm.key,
  llmModel: llm.model,
  databaseUrl: env.DATABASE_URL || '',
  appSecret: env.APP_SECRET || localSecret(),
  opsPassword: env.OPS_PASSWORD || 'ops',
  opsUsers: ops.users,
  opsUsersSkipped: ops.skipped,
  evalHooks: env.EVAL_HOOKS === '1' || env.EVAL_HOOKS === 'true',
  autoContact: env.AUTO_CONTACT === '1',
  contactsPerMinute: num('CONTACTS_PER_MINUTE', 6),
  // Automatic messages skip failures older than this. The desk can still start those by hand.
  contactMaxAgeH: num('CONTACT_MAX_AGE_H', 24),
  pilotBrands: (env.PILOT_BRANDS || '').split(',').map((s) => s.trim()).filter(Boolean),
  reminderAfterMin: num('REMINDER_AFTER_MIN', 60),
  handoffAfterMin: num('HANDOFF_AFTER_MIN', 60),
  publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''),
  keepAwake: env.KEEP_AWAKE === '1',
  usdInr: num('USD_INR', 90),
};
