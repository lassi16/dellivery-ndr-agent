import { addDays, weekday, type Slot } from '../clock.ts';

const NEG = '(?:not|nahi|nahin|nhi|mat|नहीं|मत|இல்லை|வேண்டாம்|illa|vendam)';
const LATER = 'day\\s+after\\s+(?:tomorrow|tmrw|tmr)|overmorrow|parso+n?|परसों|परसो|நாளை\\s*மறுநாள்|நாளைக்கு\\s*மறுநாள்|நாளை\\s*மறுதினம்|naalai\\s*marunaal|naalanniku|நாளன்னிக்கு';
const TOMORROW = 'tomorrow|tommorow|tommorrow|tomorow|tmrw|tmr|\\bkal\\b|कल|நாளைக்கு|நாளை|naalaikku|naalaiku|naalai|nalaiku|nalai';
const TODAY = 'today|tonight|\\baaj\\b|आज|இன்று|இன்னைக்கு|innaikku|inniku|indru';
const PAST = 'yesterday|நேற்று|nethu';
const DAYS: [RegExp, number][] = [
  [/\bsunday\b|raviv?aa?r|itv?w?aa?r\b|रविवार|इतवार|ஞாயிறு|ஞாயிற்று/, 0],
  [/\bmonday\b|\bmon\b|somv?w?aa?r|सोमवार|திங்கள்|திங்கட்/, 1],
  [/\btuesday\b|\btue\b|mangalv?w?aa?r|मंगलवार|செவ்வாய்/, 2],
  [/\bwednesday\b|\bwed\b|budhv?w?aa?r|बुधवार|புதன்/, 3],
  [/\bthursday\b|\bthu(rs)?\b|guruv?w?aa?r|गुरुवार|बृहस्पतिवार|வியாழன்|வியாழக்/, 4],
  [/\bfriday\b|\bfri\b|shukrav?w?aa?r|शुक्रवार|வெள்ளி/, 5],
  [/\bsaturday\b|\bsat\b|shaniv?w?aa?r|शनिवार|சனி/, 6],
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DEVA = '०१२३४५६७८९', TAML = '௦௧௨௩௪௫௬௭௮௯';
export const asciiDigits = (s: string) => s.replace(/[०-९]/g, (d) => String(DEVA.indexOf(d))).replace(/[௦-௯]/g, (d) => String(TAML.indexOf(d)));

export interface When { dates: string[]; slots: Slot[]; negated: boolean }

/** Finds delivery days and slots. More than one date or slot means the caller should not trust the result. */
export function findWhen(raw: string, today: string): When {
  let s = asciiDigits(raw.toLowerCase());
  let negated = false;
  const drop = (re: RegExp) => { s = s.replace(re, () => { negated = true; return ' '; }); };
  const anyDay = `(?:${LATER}|${TOMORROW}|${TODAY})`;
  // "not today", "aaj nahi", "kal mat aana": the named day is ruled out.
  drop(new RegExp(`\\bnot\\s+(?:on\\s+|for\\s+)?${anyDay}`, 'g'));
  drop(new RegExp(`${anyDay}\\s*(?:ko\\s+|को\\s+)?${NEG}(?=\\s|$|[,.!।])`, 'g'));
  drop(new RegExp(`(?:don'?t|do not|cannot|can'?t|won'?t)\\s+(?:\\w+\\s+){0,3}?${anyDay}`, 'g'));
  drop(new RegExp(`\\bnot\\s+(?:in\\s+the\\s+)?(?:morning|afternoon|evening)`, 'g'));
  drop(new RegExp(`(?:subah|dopahar|shaam|sham|सुबह|दोपहर|शाम|காலை|மதியம்|மாலை)\\s*(?:ko\\s+|को\\s+|mein\\s+|में\\s+)?${NEG}(?=\\s|$|[,.!।])`, 'g'));
  // Hindi "kal" also means yesterday: "kal ghar pe nahi tha".
  s = s.replace(/(?:\bkal\b|कल)(?=[^,.;।]*(?:\b(?:tha|thi|the|gaya|gayi|aaya|aaye)\b|था|थी|थे|गया|आया|आए))(?![^,.;।]*(?:\b(?:aana|aao|aaiye|bhejo|bhej|deliver|dena)\b|आना|आइए|भेज))/g, ' ');
  s = s.replace(new RegExp(PAST, 'g'), ' ').replace(/good\s+(morning|afternoon|evening|night)/g, ' ');

  // "Away till Wednesday, Thursday is fine": the end of an absence is not the delivery day, if another day is named.
  const dayName = DAYS.map(([re]) => re.source).join('|');
  const rest = s.replace(new RegExp(`\\b(?:till|until|upto|up to)\\s+(?:${dayName}|${anyDay})`, 'g'), ' ');
  if (rest !== s && new RegExp(`${dayName}|${anyDay}`).test(rest)) s = rest;

  const dates = new Set<string>();
  const eat = (re: RegExp, fn: (m: RegExpMatchArray) => string | null) => {
    s = s.replace(re, (...a) => { const d = fn(a as unknown as RegExpMatchArray); if (d) { dates.add(d); return ' '; } return a[0]; });
  };
  eat(new RegExp(LATER, 'g'), () => addDays(today, 2));
  eat(new RegExp(TOMORROW, 'g'), () => addDays(today, 1));
  eat(new RegExp(TODAY, 'g'), () => today);
  eat(/next\s+week|agle\s+haf?te|अगले\s+हफ्ते|अगले\s+सप्ताह|அடுத்த\s+வாரம்/g, () => addDays(today, 7));
  eat(/(?:in|after)\s+(\d+|two|three|four|five)\s+days?|(\d+|do|teen|char)\s+din\s+(?:baad|ke baad|mein)|(\d+|दो|तीन|चार)\s+दिन\s+(?:बाद|के बाद|में)|(\d+|இரண்டு|மூன்று|நான்கு)\s+நாள்?(?:ட்)?(?:கள்|களில்)?\s*(?:கழித்து|பிறகு)?/g, (m) => {
    const w = m[1] || m[2] || m[3] || m[4];
    const n = Number(w) || ({ two: 2, three: 3, four: 4, five: 5, do: 2, teen: 3, char: 4, दो: 2, तीन: 3, चार: 4, இரண்டு: 2, மூன்று: 3, நான்கு: 4 } as Record<string, number>)[w];
    return n ? addDays(today, n) : null;
  });
  const onDay = (day: number, month?: number, year?: number) => {
    if (day < 1 || day > 31) return null;
    const y = year ? (year < 100 ? 2000 + year : year) : Number(today.slice(0, 4));
    const m = month ?? Number(today.slice(5, 7));
    const make = (yy: number, mm: number) => {
      const iso = `${yy}-${String(mm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const t = Date.parse(iso + 'T00:00:00Z');
      return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
    };
    if (m < 1 || m > 12) return null;
    let d = make(y, m);
    if (d && d < today && !year) d = month ? make(y + 1, m) : make(m === 12 ? y + 1 : y, (m % 12) + 1);
    return d;
  };
  const mon = `(${MONTHS.join('|')})[a-z]*`;
  eat(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mon}\\b(?:\\s+(20\\d\\d))?`, 'g'), (m) => onDay(+m[1], MONTHS.indexOf(m[2]) + 1, m[3] ? +m[3] : undefined));
  eat(new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'), (m) => onDay(+m[2], MONTHS.indexOf(m[1]) + 1));
  eat(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/g, (m) => onDay(+m[1], +m[2], m[3] ? +m[3] : undefined));
  eat(/\b(\d{1,2})(?:st|nd|rd|th)\b(?!\s*(?:floor|cross|main|street|block|lane|phase|stage|avenue|road|sector))/g, (m) => onDay(+m[1]));
  eat(/(\d{1,2})\s*(?:tarikh|tareekh|तारीख|தேதி|ஆம் தேதி)/g, (m) => onDay(+m[1]));
  for (const [re, wd] of DAYS) eat(new RegExp(re.source, 'g'), () => addDays(today, (wd - weekday(today) + 7) % 7));

  const slots = new Set<Slot>();
  const has = (re: RegExp) => re.test(s);
  if (has(/\bmorning\b|\bfirst\s+half\b|\bsubah?\b|\bsavere\b|सुबह|सवेरे|காலை|kaalai\b|kalai(?:yil|la)?\b/)) slots.add('morning');
  if (has(/\bafter\s?noon\b|\bsecond\s+half\b|\bnoon\b|\bdopa?ha?r\b|\blunch\b|दोपहर|மதியம்|மதிய|பிற்பகல்|mathiyam|madhiyam/)) slots.add('afternoon');
  if (has(/\bevening\b|\beve\b|\bsh?aa?m\b|\bnight\b|\braat\b|शाम|रात|மாலை|சாயங்கால|சாயந்திரம்|இரவு|maalai\b|malai(?:yil|la)?\b|sa+ya+n+[gk]+a+lam/)) slots.add('evening');
  if (!slots.size) {
    const m = s.match(/\b(\d{1,2})(?:[:.]\d\d)?\s*(am|pm|a\.m|p\.m|baje|बजे|மணி|o'?clock)/) || s.match(/\b(?:after|before|by|around|at)\s+(\d{1,2})(?:[:.]\d\d)?\b(?!\s*(?:days?|din))()/);
    if (m && +m[1] >= 1 && +m[1] <= 23) {
      let h = +m[1];
      if (/^p/.test(m[2] || '') && h < 12) h += 12;
      else if (!/^a/.test(m[2] || '') && h < 9) h += 12;
      slots.add(h < 12 ? 'morning' : h < 16 ? 'afternoon' : 'evening');
    }
  }
  return { dates: [...dates], slots: [...slots], negated };
}
export const ANYTIME = /any\s?time|any slot|whenever|kabhi bhi|koi bhi (?:time|samay|slot)|कभी भी|किसी भी समय|எப்போது வேண்டுமானாலும்|எப்ப வேணும்னாலும்/i;
