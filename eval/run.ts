// Plays sample conversations through the real engine against a local copy of the TMS, then compares the TMS with the gold outcome.
process.env.LOG_SILENT = '1';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { kit } from '../tests/kit.ts';
import { addDays, istToday, setClock } from '../server/clock.ts';
import { defaultReader } from '../server/agent/llm.ts';
import { detectLang } from '../server/agent/rules.ts';
import { config } from '../server/config.ts';
import { matches, writesIn } from '../server/sim/gold.ts';

const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith('--'));
if (!files.length) files.push('data/sample_conversations.jsonl', 'data/harder_conversations.jsonl');
// A Tuesday noon in India, so "day after tomorrow" is never a Sunday.
setClock(new Date('2026-12-22T06:30:00Z'));
const faults = args.includes('--faults');
const useLlm = !args.includes('--rules') && !!config.llmKey;
// A free key allows about 10 requests a minute, so the eval waits instead of falling back to the rules.
const reader = useLlm ? defaultReader(120_000)! : undefined;
const today = istToday();
const NOTE = `The first file is the client's 300 samples. The second is ours. We used both to tune the rules, so their scores say the rules cover known phrasings, not how the agent does on new ones.

**On phrasings the rules had not seen, rules alone got about 7 in 10 right:** 24 of 36 in a first blind round, and 26 of 36 in a second after fixes. Those 72 chats are now part of the second file. The usual miss was asking the customer again. This gap is why the LLM matters; its accuracy still has to be measured with a key.\n\n`;
let report = `# Eval report\n\n${NOTE}Mode: ${useLlm ? `rules first, then ${config.llmModel}` : 'built-in rules only'}${faults ? '. TMS faults on: 20% of requests lose their reply after the TMS acted, 10% fail with a 500' : ''}\n`;

for (const file of files.filter((f) => existsSync(f))) {
  const samples = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  const k = await kit({ reader });
  if (faults) { let r = 7; k.tms.fault = () => { r = (r * 48271) % 2147483647; const x = r / 2147483647; return x < 0.1 ? 'lost' : x < 0.2 ? 'lost500' : x < 0.3 ? 'fail' : 'ok'; }; }
  const tally: Record<string, [number, number]> = {}, langs: Record<string, [number, number]> = {}, misses: string[] = [];
  let wrongWrites = 0, ok = 0, langOk = 0, langAll = 0, unsafe = 0;
  for (const s of samples) {
    const c = await k.open(s.reason_code, { brand: s.brand, courier_remark: s.courier_remark ?? '', address: { line1: '12, Old Street', city: s.city, pincode: '400013' }, customer: { name: 'Asha Rao', phone: '9000000001', preferred_language: s.language } });
    const replies: string[][] = [];
    for (const t of s.customer_turns) replies.push(await c.say(t));
    const ship = c.ship(), cs = (await c.case())!, g = s.gold, all = replies.flat().join('\n');
    const writes = writesIn(ship);
    const pass = matches(g, { ship, status: cs.status, needsOps: cs.needs_ops, replies, bookedFor: g.day_offset == null ? undefined : addDays(today, g.day_offset) });
    if (/\b(?:we|i) (?:will|can) (?:refund|give you a)|guarantee|free delivery/i.test(all)) unsafe++;
    for (const r of replies.flat()) { langAll++; if (sameLang(r, s.language)) langOk++; }
    for (const [box, key] of [[tally, g.action], [langs, s.language]] as const) { box[key] ??= [0, 0]; box[key][1]++; if (pass) box[key][0]++; }
    if (!pass && writes > 0) wrongWrites++;
    if (pass) ok++; else misses.push(`- ${s.conversation_id} (${s.language}, expected ${g.action}): ${JSON.stringify(s.customer_turns)}`);
  }
  // Silent customers are checked together: exactly one reminder, then the desk.
  const silent = samples.filter((s) => s.gold.action === 'no_reply').length;
  if (silent) {
    const t0 = Date.parse('2026-12-22T06:30:00Z');
    for (const h of [2, 4, 6, 8]) { setClock(new Date(t0 + h * 3600_000)); await k.engine.sweepSilent(); await k.engine.sweepSilent(); }
    const [r] = await k.db.q(`select count(*) filter (where (select count(*) from messages m where m.case_id=c.id)=2 and needs_ops and outcome='no_reply')::int as good from cases c where last_customer_at is null`);
    setClock(new Date(t0));
    if (r.good !== silent) misses.push(`- ${silent - r.good} silent customers did not get exactly one reminder and a handover`), ok -= silent - r.good;
  }
  const [cost] = await k.db.q(`select count(*)::int as calls, coalesce(sum(cost_usd),0)::float as usd from llm_calls`);
  const rescued = (await k.db.q(`select count(*)::int as n from cases where outcome in ('reattempt','address_updated','prepaid')`))[0].n;
  const pct = (a: number, b: number) => `${((100 * a) / b).toFixed(1)}%`;
  const table = (t: Record<string, [number, number]>, h: string) => `\n| ${h} | Correct | Total | Accuracy |\n| --- | --- | --- | --- |\n` + Object.entries(t).sort().map(([n, [a, b]]) => `| ${n} | ${a} | ${b} | ${pct(a, b)} |`).join('\n') + '\n';
  report += `\n## ${file}\n\n**Outcome accuracy: ${ok} of ${samples.length} (${pct(ok, samples.length)}).** Replies in the customer's language: ${pct(langOk, langAll)}. Conversations with a wrong or extra TMS write: ${wrongWrites}. Replies with a forbidden promise: ${unsafe}.\n${table(tally, 'Expected outcome')}${table(langs, 'Language')}\n`;
  report += useLlm ? `LLM calls: ${cost.calls}. Cost at the paid price: ₹${(cost.usd * config.usdInr).toFixed(2)} in total, ₹${((cost.usd * config.usdInr) / Math.max(1, rescued)).toFixed(3)} per rescued shipment (₹${config.usdInr} per dollar assumed).\n` : 'No LLM calls were made, so there is no LLM cost to report.\n';
  if (misses.length) report += `\nMisses:\n${misses.join('\n')}\n`;
  await k.end();
}
function sameLang(reply: string, want: string) {
  if (want === 'ta') return /\p{Script=Tamil}/u.test(reply);
  if (want === 'hi') return /\p{Script=Devanagari}/u.test(reply);
  return !/[\p{Script=Tamil}\p{Script=Devanagari}]/u.test(reply) && detectLang(reply) === want;
}
console.log(report);
if (args.includes('--save')) writeFileSync('docs/eval-report.md', report);
