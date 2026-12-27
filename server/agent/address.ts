import type { AddressParts } from './types.ts';
import { asciiDigits, findWhen } from './when.ts';

const CITY_BY_PREFIX: Record<string, string> = {
  '110': 'Delhi', '400': 'Mumbai', '411': 'Pune', '560': 'Bengaluru', '600': 'Chennai', '641': 'Coimbatore',
  '500': 'Hyderabad', '226': 'Lucknow', '302': 'Jaipur', '800': 'Patna',
};
export const cityForPin = (pin: string): string | null => CITY_BY_PREFIX[pin.slice(0, 3)] ?? null;
const CITY = /^(?:new\s+)?(delhi|mumbai|pune|bengaluru|bangalore|chennai|coimbatore|hyderabad|lucknow|jaipur|patna)$/i;

export const ADDRESS_CUE = /\baddress\b|\baddr\b|\bpata\b|\bpin\s?code\b|\blandmark\b|\bhouse\s+(?:no|number)|\bflat\s+(?:no|number|\d)|\bplot\s+(?:no|\d)|पता|पते|पिनकोड|पिन कोड|लैंडमार्क|मकान|முகவரி|பின்கோடு|லேண்ட்மார்க்|வீட்டு எண்|\bmugavari\b/i;

const PIN_LABEL = /(?:pin\s?code|pin|postcode|zip(?:\s?code)?|पिन\s?कोड|पिन|பின்\s?கோடு|பின்)\s*(?:is|no\.?|number|hai|है|:|-|=)?\s*(\d(?:[\d ]{1,8}\d)?)/i;
const INTRO = /^(?:(?:sorry|actually|hi|hello|ok(?:ay)?|no|yes|haan|please|kripya)[\s,]+)*(?:(?:the|my|our|mera|meri|mere|मेरा|मेरे|என்|எனது)\s+)?(?:(?:full|complete|correct|right|new|updated?|sahi|naya|poora|pura|सही|नया|पूरा|சரியான|புதிய|முழு)\s+)*(?:delivery\s+)?(?:address|pata|पता|முகவரி|mugavari)?\s*(?:is|hai|है|:|-|yeh?\s+hai|यह\s+है)?\s*[:\-]?\s*/i;
const COMPLAINT = /(?:address|pata|पता|पते|முகவரி|mugavari|house\s*(?:no|number)|(?:ghar|flat|makaa?n)\s+(?:ka\s+)?(?:no|number)|landmark|pin\s?code|पिनकोड|பின்கோடு|मकान नंबर|வீட்டு எண்).{0,30}(?:wrong|incorrect|missing|incomplete|not\s+(?:right|correct)|change|galat|gayab|adhoora|adhura|chhoot|गलत|ग़लत|अधूरा|छूट|தவறு|இல்லை|மாற)[^,:]*?(?=[.।:]|$)[.।:]?/i;
const FILLER = /^(?:sorry|it|is|its|it's|that|this|the|a|my|to|and|aur|hai|hain|ji|please|pls|thanks?|thank you|ok(?:ay)?|yes|no|haan|nahi|actually|correct|right|sahi|galat|wrong|deliver(?:y)?|send|here|there|at|on|by|update|change|address|pata|pin|code|pincode|number|no|ab|new|naya|maaf|kijiye|kare(?:in|n)?|karo|karna|do|mera|meri|माफ़|माफ|कीजिए|है|हाँ|जी|और|सही|गलत|पता|नया|மன்னிக்கவும்|ஆம்|சரி|இது|முகவரி|புதிய|[.!?।:-]+|\s+)+$/i;
const BEFORE = /^(?:(?:the\s+)?landmark(?:\s+is|\s+hai)?|लैंडमार्क|லேண்ட்மார்க்|near(?:\s?by)?(?:\s+to)?|close\s+to|next\s+to|beside|adjacent\s+to)(?=[\s:\-])\s*[:\-]?\s*(.+)$/i;
const FACING = /^((?:just\s+)?(?:opposite|opp\.?|behind|in front of)(?:\s+to)?\s+.+)$/i;
const AFTER = /^(.+?)\s+(?:ke\s+(?:paas|pass|pas|nazdeek|nazdik|bagal)|के\s+(?:पास|नज़दीक|नजदीक|बगल)|அருகில்|பக்கத்தில்|pakkathil|arugil|அருகே)(?:\s+(?:hai|है|mein|में|உள்ளது))?$/i;
const FACING_AFTER = /^(.+?\s+(?:ke\s+(?:samne|saamne|peeche|piche)|के\s+(?:सामने|पीछे)|எதிரில்|பின்னால்))(?:\s+(?:hai|है))?$/i;

const tidy = (s: string) => s.replace(/^[\s,.:;।-]+|[\s,.:;।!?-]+$/g, '').replace(/\s+/g, ' ');

export interface ParsedAddress { parts: AddressParts; badPin?: string; clean: boolean }

/** Reads an address on our own server, so most customers' addresses are never sent anywhere. */
export function parseAddress(raw: string, today: string): ParsedAddress {
  let s = asciiDigits(raw).replace(/\s+/g, ' ').trim();
  const parts: AddressParts = {};
  let badPin: string | undefined;
  const setPin = (d: string) => { const p = d.replace(/\s/g, ''); if (/^[1-9]\d{5}$/.test(p)) parts.pincode = p; else badPin = p; };

  // "400021, not 400013": the pincode the customer rules out is dropped first.
  s = s.replace(/\b(?:not|instead of)\s+(?:\d{3} ?\d{3})(?!\d)/gi, ' ').replace(/(?<!\d)\d{3} ?\d{3}\s+(?:nahi|nahin|नहीं|இல்லை)/gi, ' ');
  // A corrected pincode often names the old one first: "not 560001, it is 560038".
  const six = [...s.matchAll(/(?<!\d)\d{3} ?\d{3}(?!\d)/g)].map((m) => m[0]);
  const label = s.match(PIN_LABEL);
  if (six.length > 1 && /\bnot\b|nahi|नहीं|இல்லை|galat|गलत|wrong/i.test(s)) { setPin(six[six.length - 1]); s = s.replace(/(?<!\d)\d{3} ?\d{3}(?!\d)/g, ' '); }
  else if (label) { setPin(label[1]); s = s.replace(label[0], ' '); }
  else if (six.length) { setPin(six[0]); s = s.replace(six[0], ' '); }
  else {
    const odd = s.match(/(?<![\d-])\d{5}(?!\d)|(?<![\d-])\d{7}(?!\d)/);
    if (odd) { setPin(odd[0]); s = s.replace(odd[0], ' '); }
  }
  s = s.replace(/(?:pin\s?code|पिन\s?कोड|பின்\s?கோடு)\s*(?:is|hai|है)?/gi, ' ').replace(COMPLAINT, ' ');
  // Break before "near ..." and after "... ke paas" even when the customer left out the comma.
  s = s.replace(/\s+(near(?:\s?by)?|opposite|opp\.?|behind|landmark|next to|in front of)\s+/gi, ', $1 ')
    .replace(/(ke\s+(?:paas|pas|samne|peeche)|के\s+(?:पास|सामने|पीछे)|அருகில்|எதிரில்|pakkathil)\s+/gi, '$1, ');
  const lines: string[] = [];
  let clean = true;
  for (let seg of s.split(/[,;\n]|[.।](?=\s+\S{3,})(?<!\b(?:no|st|dr|opp|h|rd|mr)\.)/i)) {
    seg = tidy(tidy(seg).replace(INTRO, '').replace(/^(?:it is|it's|its|yeh hai|यह है|(?:please\s+)?(?:deliver|send|ship|bring)\s+(?:it\s+)?(?:to|at))\s+/i, ''));
    seg = seg.replace(/\s+(?:hai|है)$/i, '');
    if (!seg || FILLER.test(seg)) continue;
    let m: RegExpMatchArray | null;
    const w = findWhen(seg, today);
    if ((w.dates.length || w.slots.length) && !/\b(?:flat|house|plot|door|shop|block|tower|floor|wing|makaa?n|h\.?\s?no)\b|मकान|फ्लैट|வீடு|\b(?:road|street|nagar|colony|lane|marg|gali|sector|cross)\b/i.test(seg)) { continue; }
    if ((m = seg.match(BEFORE))) parts.landmark = tidy(m[1]);
    else if ((m = seg.match(FACING)) || (m = seg.match(FACING_AFTER))) parts.landmark = tidy(m[1]);
    else if ((m = seg.match(AFTER))) parts.landmark = tidy(m[1]);
    else if ((m = seg.match(CITY))) parts.city = /bangalore/i.test(m[1]) ? 'Bengaluru' : m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    else {
      if (seg.split(' ').length > 7 || /\b(?:i|you|we|because|moved|shifted|please|can|courier|boy|deliver|hoon|karo|bhai|kya|kyun)\b/i.test(seg)) {
        clean = false;
        if (!/\d/.test(seg)) continue; // a sentence, not a place
      }
      lines.push(seg);
    }
  }
  const line1 = lines.join(', ');
  if (line1.length >= 4) parts.line1 = line1;
  return { parts, badPin, clean };
}
export const hasHouseNumber = (line1: string) => /\d/.test(line1);
