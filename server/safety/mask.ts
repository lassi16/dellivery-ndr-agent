// Personal data never leaves for the LLM and never reaches a log line.
// Values are swapped for placeholders; the placeholders the LLM returns are swapped back in our own code.

const PHONE = /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*/g; // also catches UPI ids such as name@bank
const LONG_DIGITS = /(?<!\d)\d(?:[\s-]?\d){7,}(?!\d)/g;

export function maskForLog(s: string): string {
  return s
    .replace(/"(name|customer_name|phone|line1|landmark|address|text|pincode)":\s*"(?:[^"\\]|\\.)*"/g, '"$1":"[masked]"')
    .replace(EMAIL, '[email]')
    .replace(/(?<![\w-])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![\w])/g, '[phone]');
}

// Words that may stay readable inside a message that contains an address. Anything else is treated as part of it.
const SAFE = new Set(`
a about above after again all also am an and any are as at available back be been before behind below beside between but by call came can cancel
cash change come comes contact correct correction could courier date day days delayed deliver delivered delivery did do does done evening
afternoon morning night noon for from full get give go good had has have he hello help here hi his house how i if in incomplete instead is it
its just keep kindly landmark last later let line me missing mistake mode moved my near nearby need new next no not now number number: of off office
ok okay old on one online only opposite opp or order ordered other our out package parcel pay payment pin pincode please pls product return right
same send sent shall she shift shifted should slot so some sorry soon still stop take than thank thanks that the their then there they this time to
today tomorrow tonight under update updated upi us use wait want was we were what when where which will with working would wrong yes yesterday you
your address addr postcode zip code landmark: monday tuesday wednesday thursday friday saturday sunday am pm
aaj abhi aage aap aapka aana aao andar apna aur baad bahar baje band bhai bhej bhejo bhejna bilkul chahiye dena dijiye dopahar dusra ek
galat ghar ha haan hai hain ham hi ho hoga hoon hu hum hun is isko jaldi ji ka kal kar karna karo karke karta ke ki kijiye ko koi kripya kya
lekin likho log main maine mein mera mere meri mujhe nahi nahin naya nazdeek nazdik ne neeche office pa par paas parso pas pata peeche phir raat sab sahi
samne se shaam sham sirf subah tak theek thik to toh tum wala wale wali woh wo wahan yahan ye yeh
illa illai naalai naalaikku kaalai maalai mathiyam vendum venum pakkathil arugil mugavari thavaru sari
`.split(/\s+/).filter(Boolean));

const CUE = /address|\baddr\b|pata\b|pincode|pin code|postcode|landmark|house|flat|plot|\bh\.?\s?no|street|\broad\b|nagar|colony|sector|apartment|near |ke paas|ke pas\b|mugavari|पता|पते|मकान|गली|के पास|पिन|लैंडमार्क|முகவரி|பின்கோடு|அருகில்|வீட்டு|தெரு/i;

export interface Masked { text: string; restore(s: string | null | undefined): string | null; values: Map<string, string> }

export function maskForLlm(text: string, opts: { name?: string | null; addressExpected?: boolean } = {}): Masked {
  const values = new Map<string, string>();
  const counts: Record<string, number> = {};
  const put = (kind: string, value: string) => {
    for (const [k, v] of values) if (v === value && k.startsWith(`[${kind}_`)) return k;
    counts[kind] = (counts[kind] || 0) + 1;
    const token = `[${kind}_${counts[kind]}]`;
    values.set(token, value);
    return token;
  };
  let out = text.replace(EMAIL, (m) => put('EMAIL', m)).replace(PHONE, (m) => put('PHONE', m)).replace(LONG_DIGITS, (m) => put('NUMBER', m));
  out = out.replace(/(?<![\d/.-])\d{3}\s?\d{3}(?![\d/-])/g, (m) => put('PIN', m.replace(/\s/g, '')));
  for (const part of (opts.name || '').split(/\s+/).filter((p) => p.length > 2)) {
    out = out.replace(new RegExp(`\\b${part.replace(/[^\p{L}]/gu, '')}\\b`, 'giu'), (m) => put('NAME', m));
  }
  if (opts.addressExpected || CUE.test(text) || /\[PIN_/.test(out)) {
    out = maskAddressRuns(out, put);
  }
  return {
    text: out,
    values,
    restore: (s) => (s == null ? null : s.replace(/\[[A-Z]+_\d+\]/g, (t) => values.get(t) ?? '').replace(/\s+,/g, ',').trim() || null),
  };
}

function maskAddressRuns(text: string, put: (kind: string, v: string) => string): string {
  const parts = text.split(/(\[[A-Z]+_\d+\]|[,;।\n]|\s+)/).filter((p) => p !== '');
  let out = '', run = '';
  const flush = () => {
    if (!run) return;
    const lead = run.match(/^\s*/)![0], tail = run.match(/\s*$/)![0], core = run.trim();
    out += core ? lead + put('ADDR', core) + tail : run;
    run = '';
  };
  for (const p of parts) {
    if (/^\s+$/.test(p)) { if (run) run += p; else out += p; continue; }
    if (/^(\[[A-Z]+_\d+\]|[,;।\n])$/.test(p)) { flush(); out += p; continue; }
    const word = p.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
    // Indic words carry the grammar of the sentence, except when they follow an address word, so keep only known ones.
    if (!word || SAFE.has(word) || INDIC_SAFE.test(p)) { flush(); out += p; } else run += p;
  }
  flush();
  return out;
}
const INDIC_SAFE = /^(पता|पते|गलत|सही|है|हैं|नहीं|हाँ|हां|मेरा|मेरे|घर|के|का|की|को|में|से|पर|पास|सामने|पीछे|और|नया|पिन|पिनकोड|कोड|लैंडमार्क|नंबर|कल|परसों|आज|सुबह|दोपहर|शाम|रात|तक|आइए|आना|कृपया|माफ़|माफ|कीजिए|लिखिए|यह|वह|भेजिए|भेजें|डिलीवरी|मकान|முகவரி|தவறு|சரி|இல்லை|ஆம்|என்|எனது|வீடு|வீட்டு|எண்|அருகில்|எதிரில்|பின்கோடு|லேண்ட்மார்க்|நாளை|மறுநாள்|இன்று|காலை|மதியம்|மாலை|வாருங்கள்|மன்னிக்கவும்|புதிய|சரியான|இது|அது|தயவுசெய்து)[।.,!?:]*$/u;
