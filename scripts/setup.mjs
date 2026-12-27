// First run on a laptop: writes .env with a new TMS sandbox key and a console password. Leaves an existing .env alone.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

if (Number(process.versions.node.split('.')[0]) < 20) { console.error(`Node 20 or newer is needed. This is ${process.version}. Get it from https://nodejs.org`); process.exit(1); }
if (existsSync('.env')) { console.log('.env already exists, keeping it.'); process.exit(0); }
let text = readFileSync('.env.example', 'utf8');
const put = (k, v) => { text = text.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`); };
const base = text.match(/^TMS_BASE_URL=(.*)$/m)[1].trim();
let key = '';
for (let i = 0; i < 5 && !key; i++) {
  try {
    const r = await fetch(`${base}/v1/sandbox/tenants`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"local"}', signal: AbortSignal.timeout(10000) });
    if (r.ok) key = (await r.json()).api_key;
  } catch { /* the sandbox is flaky, try again */ }
  if (!key) await new Promise((s) => setTimeout(s, 1000 * (i + 1)));
}
const password = randomBytes(5).toString('hex');
put('TMS_API_KEY', key); put('OPS_PASSWORD', password); put('APP_SECRET', randomBytes(32).toString('hex'));
writeFileSync('.env', text);
console.log(key ? 'Created a TMS sandbox key.' : 'Could not reach the TMS sandbox. Add TMS_API_KEY to .env later.');
console.log(`Console password: ${password}  (also in .env as OPS_PASSWORD)`);
