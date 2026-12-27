process.env.LOG_SILENT = '1';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pickLlm } from '../server/config.ts';
import { GroqReader } from '../server/agent/llm.ts';

const ctx = { reason: 'ADDRESS_ISSUE', remark: '', stage: 'open' as const, asking: 'address' as const, lang: 'en' as const, today: '2026-12-22', customerName: 'Kavya Sharma', brand: 'Plum' };
const answer = (over = {}) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ language: 'en', intents: ['address'], date: null, slot: null, line1: null, landmark: null, city: null, pincode: '[PIN_1]', ...over }) } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });

async function groq(handle: (body: any, n: number) => [number, any, Record<string, string>?]) {
  const seen: any[] = [];
  const server = createServer((req, res) => { let raw = ''; req.on('data', (d) => (raw += d)); req.on('end', () => { const body = JSON.parse(raw); seen.push(body); const [code, out, headers] = handle(body, seen.length); res.writeHead(code, headers); res.end(JSON.stringify(out)); }); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => { server.closeAllConnections(); server.close(); } };
}

test('Groq gets masked text and a strict schema, and its answer is restored', async () => {
  const g = await groq(() => [200, answer()]);
  const r = await new GroqReader('k', 'openai/gpt-oss-120b', { url: g.url }).read('Kavya here, flat 9 Rose Villa, 411021, call 98765 43210', ctx);
  assert.equal(r.understanding.address?.pincode, '411021');
  assert.equal(r.costUsd, (1000 * 0.33 + 100 * 0.71) / 1e6);
  assert.doesNotMatch(JSON.stringify(g.seen), /Kavya|Rose|411021|98765/);
  assert.equal(g.seen[0].response_format.json_schema.strict, true);
  g.close();
});

test('over the free limit, the spare model answers and the first one is left to rest', async () => {
  const g = await groq((b) => (b.model.endsWith('120b') ? [429, {}, { 'retry-after': '60' }] : [200, answer()]));
  const reader = new GroqReader('k', 'openai/gpt-oss-120b', { url: g.url });
  assert.equal((await reader.read('411021', ctx)).model, 'openai/gpt-oss-20b');
  await reader.read('411021', ctx);
  assert.deepEqual(g.seen.map((b) => b.model.slice(-4)), ['120b', '-20b', '-20b']);
  g.close();
});

test('with every model used up it fails at once, so the rules answer; a test run waits', async () => {
  const g = await groq((_b, n) => (n <= 2 ? [429, {}, { 'retry-after': '1' }] : [200, answer()]));
  const t = Date.now();
  await assert.rejects(new GroqReader('k', undefined, { url: g.url }).read('411021', ctx), /limit/);
  assert.ok(Date.now() - t < 900);
  g.close();
  const h = await groq((_b, n) => (n <= 2 ? [429, {}, { 'retry-after': '1' }] : [200, answer()]));
  assert.ok(await new GroqReader('k', undefined, { url: h.url, patientMs: 5000 }).read('411021', ctx));
  h.close();
});

test('a refused key stops at once', async () => {
  const g = await groq(() => [401, {}]);
  await assert.rejects(new GroqReader('k', 'openai/gpt-oss-120b', { url: g.url }).read('411021', ctx), /key was refused/);
  assert.equal(g.seen.length, 1);
  g.close();
});

test('the key decides the provider, and a model of the other provider is ignored', () => {
  assert.deepEqual(pickLlm({ GROQ_API_KEY: ' g ', ANTHROPIC_API_KEY: 'a', LLM_MODEL: 'claude-opus-5-6' }), { provider: 'groq', key: 'g', model: 'openai/gpt-oss-120b' });
  assert.deepEqual(pickLlm({ ANTHROPIC_API_KEY: 'a', LLM_MODEL: 'openai/gpt-oss-120b' }), { provider: 'anthropic', key: 'a', model: 'claude-opus-5-6' });
  assert.equal(pickLlm({ LLM_MODEL: 'claude-opus-5-6' }).provider, null);
});
