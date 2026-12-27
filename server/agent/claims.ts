// The courier gave one reason for the failure. This file notices when the customer tells a different story.
// It only records what was said. It never calls an attempt fake, and it never asks the customer to accuse anyone.
export type Claim = 'was_home' | 'no_call' | 'no_visit' | 'not_refused' | 'did_not_postpone' | 'had_cash' | 'address_right';
export interface Story { side: 'disputes' | 'agrees'; claims: Claim[] }

// "I was home" and "I was not home" differ by one word, so the admissions are read first and win.
const ADMITS: RegExp[] = [
  /\b(?:i|we)\s+(?:was|were|am|are)(?:\s+not|n'?t)\s+(?:at\s+)?(?:home|there|available|in)\b/i,
  /\b(?:i|we)\s+(?:was|were)\s+(?:out|away|busy|travell?ing|sleeping|at\s+(?:work|office|the\s+office))\b/i,
  /\bmissed\s+(?:the|your|his|a)\s+(?:call|delivery)\b|\b(?:my\s+)?phone\s+was\s+(?:off|switched\s+off|dead|on\s+silent)\b/i,
  /\bghar\s+(?:pe|par|mein|me)?\s*(?:nahi|nahin|nhi)\s+(?:tha|thi|the)\b|\b(?:bahar|office\s+(?:mein|me))\s+(?:tha|thi|the)\b|\bphone\s+(?:band|off)\s+tha\b/i,
  /घर\s*(?:पर|में|पे)?\s*नहीं\s+(?:था|थी|थे)|बाहर\s+(?:था|थी|थे)|फ़?ोन\s+बंद\s+था/,
  /வீட்டில்\s+இல்லை|வெளியே\s+(?:இருந்தேன்|சென்றிருந்தேன்|போயிருந்தேன்)|போன்\s+(?:ஆஃப்|அணைந்)/,
];
const SAYS: [Claim, RegExp][] = [
  ['no_visit', /\b(?:no\s?(?:body|one)|courier\s+never|(?:he|they|you|delivery\s+(?:boy|guy|man|person))\s+(?:never|did\s?n[o']?t))\s+(?:even\s+)?(?:came|come|showed\s+up|show\s+up|visited|visit|rang|reached)\b|\b(?:never|did\s?n[o']?t)\s+(?:came|come)\b/i],
  ['no_visit', /\b(?:koi|courier|delivery\s+(?:boy|wala|bhai))\s+(?:toh?\s+|bhi\s+|yahan\s+|ghar\s+)*(?:nahi|nahin|nhi)\s+(?:aaya|aya|aye|aaye|aayi)\b|\b(?:koi\s+)?aaya\s+hi\s+(?:nahi|nahin|nhi)\b/i],
  ['no_visit', /(?:कोई|कूरियर|डिलीवरी\s+\S+)\s+(?:भी\s+|तो\s+|यहाँ\s+|घर\s+)*नहीं\s+आ(?:या|ए|ये)|आया\s+ही\s+नहीं/],
  ['no_visit', /(?:யாரும்|யாருமே|கூரியர்)\s+(?:\S+\s+)?வர(?:வே\s*இல்லை|வில்லை|வேயில்லை|ல)/],
  ['no_call', /\b(?:no\s?(?:body|one)|(?:he|they|you|courier))\s+(?:never\s+|did\s?n[o']?t\s+)?(?:even\s+)?call(?:ed)?\b|\b(?:never|did\s?n[o']?t)\s+(?:get|got|receive|received)\s+(?:any|a|the)\s+(?:phone\s+)?call\b|\bno\s+(?:missed\s+)?calls?\b(?:\s+(?:came|on\s+my\s+phone|at\s+all))?/i],
  ['no_call', /\b(?:koi\s+)?(?:call|phone)\s+(?:bhi\s+|hi\s+|toh?\s+)*(?:nahi|nahin|nhi)\s+(?:aaya|aya|kiya|ki|mila)\b|\bkisi\s+ne\s+(?:call|phone)\s+(?:nahi|nahin|nhi)\s+kiya\b/i],
  ['no_call', /(?:कॉल|फ़?ोन)\s+(?:भी\s+|तो\s+|ही\s+)*नहीं\s+(?:आया|किया|की|मिला)/],
  ['no_call', /(?:கால்|போன்|அழைப்பு)\s*(?:கூட\s+)?(?:வரவில்லை|வரவே\s*இல்லை|பண்ணவில்லை|செய்யவில்லை|வரல)|அழைக்கவில்லை|அழைக்கவே\s*இல்லை/],
  ['was_home', /\b(?:i|we)\s+(?:was|were)\s+(?:very\s+much\s+|right\s+)?(?:at\s+)?(?:home|here|waiting|available)\b|\b(?:i|we)\s+(?:was|were)\s+(?:\w+\s+)?(?:home|waiting)\b|\bat\s+home\s+(?:all|the\s+whole|whole)\s+day\b|\bmy\s+phone\s+was\s+(?:on|working)\b/i],
  ['was_home', /\bghar\s+(?:pe|par|mein|me)?\s*(?:hi\s+)?(?:tha|thi|the)\b|\b(?:poore|pura|poora|saara|sara)\s+din\s+ghar\b|\bphone\s+(?:on|chalu)\s+tha\b/i],
  ['was_home', /घर\s*(?:पर|में|पे)?\s*(?:ही\s+)?(?:था|थी|थे)|(?:पूरे|पूरा|सारा)\s+दिन\s+घर|फ़?ोन\s+(?:चालू|ऑन)\s+था/],
  ['was_home', /வீட்டில்\s*(?:தான்\s+|தானே\s+)?(?:இருந்தேன்|இருந்தோம்)|வீட்டிலேயே\s+(?:இருந்தேன்|இருந்தோம்)/],
  ['not_refused', /\b(?:i|we)\s+(?:never|did\s?n[o']?t)\s+(?:refuse|refused|reject|rejected|decline|declined|say\s+no)\b|\b(?:maine|hamne|humne)\s+(?:toh?\s+|kab\s+|kabhi\s+)*(?:mana|refuse)\s+(?:nahi|nahin|nhi)?\s*(?:kiya|ki)\b|(?:मैंने|हमने)\s+(?:तो\s+|कभी\s+)?(?:मना|इनकार)\s+नहीं\s+किया|(?:நான்\s+)?(?:மறுக்கவில்லை|மறுக்கவே\s*இல்லை|வேண்டாம்\s+என்று\s+சொல்லவில்லை)/i],
  ['did_not_postpone', /\b(?:i|we)\s+(?:never|did\s?n[o']?t)\s+(?:ask|asked|tell|told|say|said)\s+(?:\w+\s+){0,3}?(?:later|postpone|another\s+day|reschedule|delay)\b|\b(?:i|we)\s+(?:never|did\s?n[o']?t)\s+(?:postpone|reschedule)d?\b|\b(?:maine|hamne|humne)\s+(?:\w+\s+){0,3}?baad\s+(?:mein|me)\s+(?:\w+\s+){0,3}?(?:nahi|nahin|nhi)\s+(?:bola|kaha)\b|(?:मैंने|हमने)\s+(?:\S+\s+){0,2}बाद\s+में\s+(?:\S+\s+){0,3}नहीं\s+(?:कहा|बोला)|பிறகு\s+வர(?:ச்|\s*)\s*சொல்லவில்லை/i],
  ['had_cash', /\b(?:i|we)\s+(?:had|have|was\s+ready\s+with)\s+(?:the\s+|my\s+)?(?:exact\s+)?(?:cash|money|change)\b(?!\s+problem)|\bcash\s+was\s+ready\b|\b(?:cash|paise|paisa)\s+(?:toh?\s+|bilkul\s+)*(?:ready|taiyar|taiyaar|rakhe?)\s+(?:the|tha|thi)\b|(?:पैसे|कैश)\s+(?:तो\s+)?(?:तैयार|रखे)\s+(?:थे|था)|பணம்\s+(?:தயாராக|ரெடியாக)\s+இருந்தது/i],
  ['address_right', /\b(?:my\s+)?address\s+(?:is|was)\s+(?:already\s+|absolutely\s+|completely\s+|perfectly\s+)?(?:correct|right|fine|complete)\b|\b(?:address|pata)\s+(?:toh?\s+|bilkul\s+|ekdum\s+)*(?:sahi|theek|thik|correct)\s+(?:hai|tha)\b|पता\s+(?:तो\s+|बिल्कुल\s+|एकदम\s+)*(?:सही|ठीक)\s+(?:है|था)|முகவரி\s+(?:சரியாக|சரியானது|சரிதான்|சரி)/i],
];
// Which claims contradict which courier reason. "I had cash" says nothing about "nobody answered".
const AGAINST: Record<string, Claim[]> = {
  CUSTOMER_NOT_REACHABLE: ['was_home', 'no_call', 'no_visit'],
  FUTURE_DELIVERY_REQUESTED: ['did_not_postpone', 'no_call', 'no_visit'],
  CUSTOMER_REFUSED: ['not_refused', 'no_call', 'no_visit'],
  COD_NOT_READY: ['had_cash', 'no_visit'],
  ADDRESS_ISSUE: ['address_right', 'no_call', 'no_visit'],
};

export function readStory(text: string, reason: string): Story | null {
  if (reason === 'CUSTOMER_NOT_REACHABLE' && ADMITS.some((re) => re.test(text))) return { side: 'agrees', claims: [] };
  const claims = [...new Set(SAYS.filter(([, re]) => re.test(text)).map(([c]) => c))].filter((c) => AGAINST[reason]?.includes(c));
  return claims.length ? { side: 'disputes', claims } : null;
}

/** The lowest share that fits the data with 95% confidence (Wilson), so 2 of 2 does not outrank 30 of 40. */
export function atLeast(hits: number, n: number): number {
  if (!n) return 0;
  const z = 1.96, p = hits / n, d = 1 + (z * z) / n;
  return Math.max(0, (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d);
}
