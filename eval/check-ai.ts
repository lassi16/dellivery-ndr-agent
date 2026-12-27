// Sends 10 messages straight to the LLM, past the rules, and shows how it read them. Fits inside a free key's limit of 10 a minute.
// These wordings were written for this check and never used to tune anything. Names and addresses are made up.
process.env.LOG_SILENT = '1';
import { config } from '../server/config.ts';
import { addDays, istToday } from '../server/clock.ts';
import { defaultReader } from '../server/agent/llm.ts';
import type { Asking, Context, Intent, Lang, Understanding } from '../server/agent/types.ts';

const reader = defaultReader(90_000);
if (!reader) { console.log('No key found. Add GROQ_API_KEY to .env, save the file and run this again.'); process.exit(1); }
const today = istToday(), day = (n: number) => addDays(today, n);
type Row = [lang: Lang, text: string, want: Intent, more?: (u: Understanding) => boolean, asking?: Asking, stage?: 'confirm'];
const ROWS: Row[] = [
  ['en', 'My shift ends late, so once it gets dark tomorrow would suit me best', 'reattempt', (u) => u.date === day(1) && u.slot === 'evening'],
  ['en', 'My sister placed it as a gift, honestly we have no use for it, take it back', 'cancel'],
  ['hinglish', 'Kal toh shaadi mein hoon, uske agle din lunch ke baad aa sakte ho', 'reattempt', (u) => u.date === day(2) && u.slot === 'afternoon'],
  ['hinglish', 'ATM kharab tha yaar, GPay se de dun chalega?', 'prepaid'],
  ['hi', 'आपके डिलीवरी वाले ने मुझसे बदतमीज़ी की, किसी अधिकारी से बात कराइए', 'human'],
  ['hi', 'कल सुबह सूरज निकलने के बाद कभी भी दे जाइए', 'reattempt', (u) => u.date === day(1) && u.slot === 'morning'],
  ['ta', 'நாளைக்கு வேலை முடிந்து ஆறு மணிக்கு மேல் தான் வீட்டில் இருப்பேன்', 'reattempt', (u) => u.date === day(1) && u.slot === 'evening'],
  ['ta', 'பெட்டி உடைந்திருந்தது, அதனால் தான் வாங்கவில்லை', 'other_issue'],
  ['en', 'We shifted last month, the new place is 7 Lake View Road, beside Sai Bakery, 411021', 'address', (u) => u.address?.pincode === '411021' && /bakery/i.test(u.address?.landmark ?? ''), 'address'],
  ['hinglish', 'haan bas wahi likha hai jo maine bola tha, aage badho', 'yes', undefined, null, 'confirm'],
];
console.log(`Asking ${config.llmModel}. ${ROWS.length} messages.\n`);
let right = 0, failed = 0, usd = 0;
for (const [lang, text, want, more, asking = null, stage = 'open'] of ROWS) {
  const ctx: Context = { reason: want === 'address' ? 'ADDRESS_ISSUE' : 'CUSTOMER_NOT_REACHABLE', remark: '', stage, asking, lang, today, customerName: 'Asha Rao', brand: 'Plum', pendingSummary: stage === 'confirm' ? 'delivery tomorrow evening' : undefined };
  try {
    const r = await reader.read(text, ctx, []), u = r.understanding, ok = u.intents.includes(want) && (more?.(u) ?? true);
    if (ok) right++;
    usd += r.costUsd;
    console.log(`${ok ? 'RIGHT' : 'WRONG'}  ${lang}, ${r.ms} ms, ${r.model}\n   ${text}\n   read as ${u.intents.join(', ')}${u.date ? ` ${u.date}` : ''}${u.slot ? ` ${u.slot}` : ''}${ok ? '' : `, expected ${want}`}`);
  } catch (e) {
    failed++;
    console.log(`FAILED ${lang}: ${(e as Error).message}`);
    if (/key was refused/.test((e as Error).message)) { console.log('\nCheck that the whole key was pasted into .env, with no spaces.'); break; }
  }
}
console.log(`\n${right} of ${ROWS.length} read correctly${failed ? `, ${failed} got no answer` : ''}. At paid prices this would cost ₹${(usd * config.usdInr).toFixed(2)}.`);
process.exit(failed ? 1 : 0);
