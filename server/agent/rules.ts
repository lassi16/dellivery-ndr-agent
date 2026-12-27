import type { Context, Intent, Lang, Understanding } from './types.ts';
import { ANYTIME, findWhen } from './when.ts';
import { ADDRESS_CUE, parseAddress } from './address.ts';

const HINGLISH = /\b(?:hai|hain|nahi|nahin|nhi|haan|hoon|kar|karo|karna|karta|karti|kya|kyun|kaun|mera|meri|mere|mujhe|mein|aap|tum|log|kal|aaj|parso|subah|shaam|sham|dopahar|raat|bhej|bhejo|bhejna|bhai|chahiye|galat|sahi|theek|thik|wapas|paas|ghar|pata|toh|tha|thi|aana|aao|dena|lunga|lungi|phir|pehle|abhi|kab|kitna|kitne|kripya|ji|achha|accha|ek|batao|band|mat|ke|ki|ka|ko|se|wala|baje|namaste|pagal|bekaar|bekar|chhoot|paise)\b/i;
const TANGLISH = /\b(?:vendum|venum|vendam|venam|naalai|naalaikku|nalaiku|kaalai|maalai|mathiyam|illa|illai|aamaam|aama|seri|sari|enna|epdi|yaaru|panna|pannunga|anuppunga|mugavari|pakkathil|vanga|vaanga)\b/i;

/** Null means the message carries no language signal ("STOP", "560038", "ok"), so the current language stays. */
export function detectLang(text: string): Lang | null {
  if (/\p{Script=Tamil}/u.test(text)) return 'ta';
  if (/\p{Script=Devanagari}/u.test(text)) return 'hi';
  if (TANGLISH.test(text)) return 'ta';
  if (HINGLISH.test(text)) return 'hinglish';
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.length === 0 || /^\W*(?:stop|ok(?:ay)?|k|cancel|unsubscribe|upi|online|discount|refund|hi|hello)\W*$/i.test(text)) return null;
  return 'en';
}

const politeStop = /\b(?:please|pls|plz|now|it|this|all|ji|karo|kar do|immediately|okay|ok|sir|madam|just)\b/gi;
const OPT_OUT = [
  /\bunsubscribe\b|\bopt[\s-]?(?:me\s+)?out\b/i,
  /\b(?:stop|quit|no more|don'?t|do not|never)\b(?:\s+\w+){0,3}?\s+(?:messag\w*|msgs?|texts?|texting|sms|whats\s?app\w*|contact\w*|spam\w*)\b/i,
  /\b(?:remove|delete)\s+(?:me|my\s+(?:phone\s+)?number)\b/i,
  /\bstop\s+(?:bhejna|karo|kar\s?do|bhejo|sending)\b/i,
  /\b(?:messages?|msgs?|sms|message bhejna)\b(?:\s+\w+){0,2}?\s+(?:band|bandh|mat|stop)\b/i,
  /\b(?:band|bandh)\s+(?:karo|kar\s?do|kijiye)\s+(?:ye\s+|yeh\s+)?(?:messages?|msgs?|sms)\b|\bmat\s+bhej(?:o|na|iye)?\s*(?:messages?|msgs?)?\W*$/i,
  /\b(?:messages?|msgs?|sms)\s+(?:nahi|nahin|nhi)\s+(?:chahiye|bhejna|karna|bhejo)\b|\b(?:contact|sampark)\s+(?:mat|na|nahi)\s+kar\w*/i,
  /संपर्क\s+(?:न|ना|मत|नहीं)\s+कर|தொடர்பு\s+கொள்ள\s*(?:வேண்டாம்|ாதீர்)|தொடர்பு\s+கொள்ளாதீர்/,
  /(?:मैसेज|मेसेज|संदेश|मैसेज़)[^,।]{0,20}(?:बंद|मत|न भेज)|(?:बंद|मत)[^,।]{0,12}(?:मैसेज|संदेश)|^\W*(?:स्टॉप|रोको|बंद करो|बंद करें)\W*$/,
  /(?:மெசேஜ்|மெசேஜ|செய்தி|குறுஞ்செய்தி)[^,.]{0,25}(?:நிறுத்த|வேண்டாம்|அனுப்பாதீர்|அனுப்பாதே)|^\s*(?:நிறுத்து|நிறுத்துங்கள்|ஸ்டாப்)[\s.!]*$/,
];
/** Decided in code and before any LLM call. "Stop wasting my time" is anger, not an opt-out. */
export function isOptOut(text: string): boolean {
  if (/^\W*stop\W*$/i.test(text.replace(politeStop, ' ')) || /^\W*(?:stop\W+)+$/i.test(text + ' ')) return true;
  if (/^\s*STOP\b(?!\s+(?:wasting|the|delivery|order|my|calling))/.test(text) && text.trim().split(/\s+/).length <= 4) return true;
  return OPT_OUT.some((re) => re.test(text));
}

const RE: Partial<Record<Intent, RegExp>> = {
  discount: /\b(?:reduce|lower|less)\s+(?:the\s+)?(?:price|amount|cost)\b|(?:दाम|कीमत|रुपये|रुपए)\s+कम|விலையை?\s*(?:குறை|கம்மி)|\b(?:rupaye|rupees|rs\.?|rate)\s+(?:kam|less|off)\b|\bdis?count\b|\brefund\b|\bcoupon\b|\bcash\s?back\b|\boffer\b|\d+\s*%|\bpercent\b|\bfree\s+(?:delivery|shipping)\b|\bcompensat\w*|\bchh?oot\b|\bpaise?\s+(?:wapas|kam)\b|\bkam\s+(?:karo|kar do|price)\b|डिस्काउंट|छूट|रिफंड|रिफ़ंड|पैसे\s+(?:वापस|कम)|मुआवज़ा|मुआवजा|தள்ளுபடி|ரீஃபண்ட்|பணத்தை(?:த்)?\s+திருப்பி|பணம்\s+திரும்ப|குறைத்து|டிஸ்கவுண்ட்/i,
  cancel: /मेरा\s+ऑर्डर\s+नहीं|ले\s+जाओ|ले\s+जाइए|ज़रूरत\s+नहीं|जरूरत\s+नहीं|விரும்பவில்லை|திரும்ப\s+எடுத்து|\bbought\s+(?:it\s+)?(?:elsewhere|another)|\bnot\s+my\s+order\b|\bzaroorat\s+nahi\b|\bcancel\b|\b(?:never|not|didn'?t|did not|haven'?t|don'?t)\s+(?:\w+\s+)?order(?:ed)?\b|\bnot\s+mine\b|\bdon'?t\s+(?:want|need)\b|\bno\s+longer\s+(?:want|need)|\bnot\s+(?:interested|needed|required)\b|\breturn\s+(?:it|this|the|my|karo|kar)\b|\bsend\s+(?:it\s+)?back\b|\btake\s+it\s+back\b|\bstop\s+(?:the\s+|this\s+)?(?:delivery|order)\b|\border\s+(?:hi\s+)?nahi\s+(?:kiya|ki|diya)\b|\bnahi\s+(?:chahiye|mangwaya|lena)\b|\bwapas\s+(?:le|kar|bhej)\w*|\bvapas\s+(?:le|kar|bhej)\w*|नहीं\s+(?:चाहिए|मंगवाया|लेना)|ऑर्डर\s+(?:ही\s+)?नहीं\s+(?:किया|दिया)|रद्द|कैंसल|कैंसिल|वापस\s+(?:ले|कर|भेज)|வேண்டாம்|தேவையில்லை|தேவை\s+இல்லை|ரத்து|கேன்சல்|ஆர்டர்\s+(?:செய்யவில்லை|பண்ணல)|செய்யவில்லை|திருப்பி\s+(?:அனுப்பு|எடுத்து)|\bvendam\b|\bvenam\b/i,
  prepaid: /\b(?:send|share|give)\s+(?:me\s+)?(?:the\s+|a\s+)?(?:\w+\s+)?link\b|फ़ोनपे|फोनपे|फोन\s+पे|गूगल\s*पे|जीपे|पेटीएम|கூகுள்\s*பே|போன்\s*பே|பேடிஎம்|\bonline\b|\bupi\b|\bpre\s?paid\b|\bpayment\s+link\b|\bg\s?pay\b|\bgoogle\s+pay\b|\bphone\s?pe\b|\bpaytm\b|\b(?:credit|debit)?\s*card\b|\bnet\s?banking\b|\bpay\s+(?:now|digitally|by|via|through)\b|\blink\s+(?:bhej|send|do)\w*|\bqr\b|ऑनलाइन|यूपीआई|यूपीआइ|लिंक|कार्ड|ஆன்லைன|ஆன்லைனில்|யுபிஐ|லிங்க்|ஜிபே/i,
  abuse: /\bfools?\b|\bharass\w*|\brubbish\b|\bpathetic\b|\bscam\w*|\bfraud\w*|\bcheat(?:er|ers|ing)\b|घटिया|धोखेबाज|மோசடி|\bidiots?\b|\buseless\b|\bstupid\b|\bdumb\b|\bmorons?\b|\bgo to hell\b|\bworst\b|\bf+u+c*k\w*|\bshit\b|\bbloody\b|\bbastards?\b|\bnonsense\b|\bshut up\b|\bwasting my time\b|\bbekaa?r\b|\bbakwaa?s\b|\bpagal\b|\bdimaa?g\s+(?:mat|kharab)|\bharami\w*|\bkutt[ae]\b|\bkamin[ae]\b|\bsaal[ae]\b|\bchor\b|\bbewakoo?f\s+(?:ho|log|hai)|\bmc\b|\bbc\b|\bchutiy\w*|बेकार|बकवास|पागल|मूर्ख|बेवकूफ|कमीन|हरामी|कुत्त|साल[ेा]\s|चोर|परेशान\s+मत|दिमाग\s+मत|பயனற்ற|முட்டாள்|தொல்லை|மோசமான|திருடர்|நாய/i,
  human: /\b(?:human|agent|representative|real person|customer\s+care|supervisor|manager)\b|\b(?:call|phone|ring)\s+me\b|\b(?:talk|speak)\s+(?:to|with)\b|\bcall\s+(?:karo|kar\s?do|kijiye|karein)\b|\bbaat\s+kar(?:ni|na|ao|wao)|इंसान|कॉल\s+(?:कर|की)|बात\s+कर(?:नी|ना|ाइए|वा)|கால்\s+பண்ண|அழையுங்கள்|பேச\s+வேண்டும்|மனிதர்/i,
  ask_amount: /\bhow\s+much\b|\bamount\b|\bprice\b|\bkitn[aei]\s+(?:paisa|paise|rupay\w*|ka|amount|dena)|\bkitna\b|कितन[ाे]|कितनी\s+रकम|எவ்வளவு/i,
  ask_order: /\bwh(?:o|at)\s+(?:is|are)\s+(?:this|you)\b|\bwh(?:ich|at)\s+(?:order|product|item|parcel|package)\b|\bwhat\s+did\s+i\s+order\b|\bkaun\s*sa\s+(?:order|product|parcel|saman)\b|\bkaun\s+(?:ho|hai|bol)\b|\bkya\s+order\b|कौन\s*सा\s+(?:ऑर्डर|सामान|पार्सल)|कौन\s+(?:हो|हैं|है|बोल)|क्या\s+ऑर्डर|எந்த\s+(?:ஆர்டர்|பொருள்|பார்சல்)|யார்\s+நீங்கள்|நீங்கள்\s+யார்/i,
  ask_status: /\bwhere\s+is\b|\bwhen\s+(?:will|is|are|can)\b|\bkab\s+(?:aa|mil|tak|deliver)\w*|\bkahan\s+hai\b|कब\s+(?:आ|मिल|तक)|कहाँ\s+है|कहां\s+है|எப்போது\s+(?:வரும்|கிடைக்கும்)|எங்கே/i,
};
const YES = new Set('yes yep yeah yup y ok okay okey k correct confirm confirmed sure right perfect fine good great haan haa ha han hanji haanji ji sahi theek thik bilkul done agreed absolutely exactly works chalega 👍 ✅ हाँ हां हा जी सही ठीक बिल्कुल ओके ஆம் ஆமாம் ஆமா சரி ஓகே aam aama aamaam seri sari'.split(' '));
const NO = new Set('no nope nah n wrong incorrect nahi nahin nhi na galat नहीं नही ना गलत ग़लत இல்லை தவறு illai illa wait'.split(' '));
const SOFT = new Set('is it that thats its s this the please pls go ahead book do kar karo kijiye dijiye dena hai hain ho thanks thank you sir madam bhai i want haan chahiye है हैं कर दो दीजिए कीजिए चाहिए धन्यवाद भाई सर वही वो செய்யுங்கள் வேண்டும் நன்றி தான் all looks this save submit proceed deliver bro'.split(' '));
const THANKS = /^\W*(?:ok(?:ay)?\W+)?(?:thanks?(?:\s+(?:you|a lot|so much))?|thank\s*u|thx|ty|dhanyav?w?aa?d|shukriya|धन्यवाद|शुक्रिया|நன்றி|nandri)\b[\s\S]{0,20}$/i;
const GREETING = /^\W*(?:hi+|hello+|hey+|namaste|namaskar|vanakkam|नमस्ते|नमस्कार|வணக்கம்|good\s+(?:morning|afternoon|evening))(?:\s+(?:ji|sir|madam|there|bhai))?\W*$/i;

const OTHER_ISSUE = /\balready\s+(?:paid|received|got|delivered|made\s+(?:the\s+)?payment)\b|\bpaid\s+already\b|\b(?:pay(?:ment)?|paise)\s+(?:kar|de|ho)\s+(?:diya|diye|gaya|chuk\w*)\b|\b(?:parcel|order|package)\s+(?:mil|aa)\s+(?:gaya|chuka)\b|\bdamaged\b|भुगतान\s+(?:कर\s+दिया|हो\s+गया)|(?:पार्सल|ऑर्डर)\s+मिल\s+(?:गया|चुका)|ஏற்கனவே\s+(?:பணம்|செலுத்தி|கிடைத்த|வந்த)/i;
const sureLength = (words: string[]) => words.length <= 12;
const tokens = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Extended_Pictographic}\s]/gu, ' ').split(/\s+/).filter(Boolean);

/** "No landmark" in the ways people say it. "No, near SBI ATM" is not one of them. */
const NO_LANDMARK = /^(?:(?:there\s+is|sorry|i|we)\s+)*(?:no|none|nothing|nil|(?:do\s?n[o']?t\s+(?:know|have)))(?:\s+(?:any|a|landmark|nearby|near|here|such|one|idea|there|like|that))*[\s.!]*$|^(?:landmark\s+|yahan\s+|paas\s+(?:mein\s+)?)*(?:koi|kuch|pata)?\s*(?:landmark\s+)?(?:bhi\s+)?(?:nahi|nahin|nhi)(?:\s+(?:hai|h|pata))?[\s.!]*$|^(?:लैंडमार्क\s+)?(?:यहाँ\s+|पास\s+(?:में\s+)?)?(?:कोई|कुछ|पता)\s+(?:लैंडमार्क\s+)?(?:भी\s+)?नहीं(?:\s+(?:है|पता))?[\s।.!]*$|^(?:லேண்ட்மார்க்\s+)?(?:எதுவும்|ஒன்றும்)?\s*(?:இல்லை|தெரியாது|தெரியவில்லை)[\s.!]*$/i;
export function readByRules(text: string, ctx: Context): Understanding {
  const lang = detectLang(text) ?? undefined;
  const done = (intents: Intent[], sure: boolean, extra: Partial<Understanding> = {}): Understanding => ({ intents, sure, by: 'rules', lang, ...extra });
  const t = text.trim();
  if (isOptOut(t)) return done(['opt_out'], true);

  const words = tokens(t);
  if (!words.length) return done(['unclear'], true);
  const strongYes = words.some((w) => YES.has(w)), strongNo = words.some((w) => NO.has(w));
  if (THANKS.test(t)) return done(['thanks'], true);
  if (GREETING.test(t)) return done(['greeting'], true);
  if (strongYes && !strongNo && words.every((w) => YES.has(w) || SOFT.has(w))) return done(['yes'], true);
  if (strongNo && words.every((w) => NO.has(w) || SOFT.has(w) || (YES.has(w) && /^(sahi|correct|right|सही|சரி|ji|जी|good|ok)$/.test(w)))) return done(['no'], true);

  // While we wait for a yes: "yes, cancel it" or "haan kal subah hi" agrees, as long as it repeats what was read back.
  if (ctx.stage === 'confirm' && strongYes && !strongNo && words.length <= 9 && YES.has(words[0]) && !/\b(?:but|instead|par|lekin|magar)\b|लेकिन|मगर|ஆனால்|\?/i.test(t)) {
    const w = findWhen(t, ctx.today), p = ctx.pending ?? {};
    const agrees = w.dates.every((d) => d === p.date) && w.slots.every((x) => x === p.slot) && !/\d{5,}/.test(t)
      && (!RE.cancel!.test(t) || !!p.rto) && (!RE.prepaid!.test(t) || !!p.prepaid) && !RE.discount!.test(t) && !RE.human!.test(t) && !(p.rto && /\bdeliver|\bbhej|भेज|டெலிவரி/i.test(t));
    if (agrees) return done(['yes'], true);
  }

  const brand = new RegExp(ctx.brand.replace(/[^\w ]/g, '.'), 'gi');
  const body = t.replace(brand, ' ');
  const hit = (k: Intent) => RE[k]!.test(body);
  const abuse = hit('abuse'), discount = hit('discount'), cancel = hit('cancel'), prepaid = hit('prepaid'), human = hit('human');
  if (OTHER_ISSUE.test(t)) return done(['other_issue'], sureLength(words));
  const when = findWhen(t, ctx.today);
  if (ANYTIME.test(t) && !when.slots.length) when.slots.push('morning');
  let sure = words.length <= 30 && when.dates.length <= 1 && when.slots.length <= 1;
  if (/\b(?:but|instead|rather|unless|except|if|lekin|magar|agar|because)\b|लेकिन|मगर|अगर|ஆனால்/i.test(t)) sure = false;

  if (ctx.asking === 'landmark' && NO_LANDMARK.test(t)) return done(['no'], true);

  // Address: either we asked for one, or the message talks about one.
  const expected = ctx.asking === 'address' || ctx.asking === 'pincode' || ctx.asking === 'house' || ctx.asking === 'landmark';
  const digitsOnly = /^\D{0,40}\d{3} ?\d{2,3}\D{0,20}$/.test(t);
  let address: Understanding['address'];
  if (ADDRESS_CUE.test(t) || (expected && (/\d/.test(t) || /\bnear\b|ke pa+s|के पास|அருகில்|\bopp|\bbehind/i.test(t))) || (ctx.reason === 'ADDRESS_ISSUE' && digitsOnly)
    || (expected && ctx.asking === 'landmark' && words.length <= 6 && !cancel && !abuse && !discount && !prepaid && !human)) {
    const p = parseAddress(t, ctx.today);
    if (ctx.asking === 'landmark' && !p.parts.landmark && p.parts.line1 && !/\d/.test(p.parts.line1)) { p.parts.landmark = p.parts.line1; delete p.parts.line1; }
    if (ctx.asking === 'pincode' && p.parts.line1 && !/\d/.test(p.parts.line1)) delete p.parts.line1;
    address = { ...p.parts, ...(p.badPin ? { pincode: p.badPin } : {}) };
    if (!p.clean) sure = false;
    if (address.line1 || address.landmark || address.pincode) {
      // "Cancel" can be part of a street name, but a complaint and an address together need a closer look.
      if (cancel && !/வேண்டாம்|cancel|nahi chahiye|नहीं चाहिए/i.test(t)) return done(['address', ...(when.dates.length || when.slots.length ? ['reattempt' as Intent] : [])], sure, { address, date: when.dates[0] ?? null, slot: when.slots[0] ?? null });
      if (cancel || discount || human) sure = false;
      const more: Intent[] = when.dates.length || when.slots.length ? ['reattempt'] : [];
      return done(['address', ...more], sure, { address, date: when.dates[0] ?? null, slot: when.slots[0] ?? null });
    }
    if (!when.dates.length && !cancel && !prepaid && !abuse) return done(['address'], sure && words.length <= 12, { address: {} });
  }

  const hasWhen = when.dates.length > 0 || when.slots.length > 0;
  const extra = { date: when.dates[0] ?? null, slot: when.slots[0] ?? null };
  const negatedCancel = /(?:don'?t|do not|not)\s+(?:\w+\s+)?cancel|cancel\s+(?:mat|nahi)|don'?t\s+return|रद्द\s+(?:मत|नहीं)|ரத்து\s+செய்ய\s+வேண்டாம்/i.test(t);
  if (discount) return done(['discount', ...(hasWhen ? ['reattempt' as Intent] : [])], sure && !hasWhen && !human && !cancel, hasWhen ? extra : {});
  if (cancel && !negatedCancel) {
    if (hasWhen || prepaid) return done(when.dates.length ? ['reattempt'] : ['cancel'], false, extra);
    return done(['cancel'], sure && !abuse && !human);
  }
  if (human) return done(['human'], sure && !hasWhen);
  if (hasWhen || prepaid) {
    const intents: Intent[] = [];
    if (prepaid) intents.push('prepaid');
    if (hasWhen) intents.push('reattempt');
    const refusesPrepaid = prepaid && /(?:don'?t|not|nahi|नहीं|வேண்டாம்|முடியாது)\s*(?:\w+\s+){0,2}(?:online|upi|link|ऑनलाइन)|(?:online|upi|ऑनलाइन)\s+(?:nahi|नहीं|not)/i.test(t);
    const isQuestionOnly = RE.ask_status!.test(t) && !when.dates.length;
    return done(intents, sure && !refusesPrepaid && !(when.negated && !when.dates.length) && !isQuestionOnly && !(strongNo && ctx.stage === 'confirm' && words.length > 12), extra);
  }
  if (abuse) return done(['abuse'], sure);
  if (hit('ask_amount')) return done(['ask_amount'], true);
  if (hit('ask_order')) return done(['ask_order'], true);
  if (hit('ask_status')) return done(['ask_status'], true);
  if (negatedCancel) return done(['yes'], false);
  if (/\b(?:deliver|send|bring|bhej|bhejo|re-?attempt|try again)\b|चाहिए|भेज|வேண்டும்|அனுப்பு/i.test(t)) return done(['reattempt'], sure && words.length <= 10, { date: null, slot: null });
  if (strongYes && words.length <= 4) return done(['yes'], false);
  if (strongNo && words.length <= 4) return done(['no'], false);
  return done(['unclear'], false);
}
