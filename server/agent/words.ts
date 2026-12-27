// Every sentence a customer can receive is in this file. The LLM reads messages but never writes them,
// so it cannot promise a refund, and what the customer confirms is exactly what gets written to the TMS.
import { addDays, checkSlot, istToday, openDates, weekday, type DateProblem, type Slot } from '../clock.ts';
import type { AddressParts, Lang } from './types.ts';

type T = Record<Lang, string>;
const DAY: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hinglish: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
};
const MONTH: Record<Lang, string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  hinglish: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
};
const REL: Record<Lang, string[]> = {
  en: ['today', 'tomorrow', 'day after tomorrow'], hinglish: ['aaj', 'kal', 'parso'], hi: ['आज', 'कल', 'परसों'], ta: ['இன்று', 'நாளை', 'நாளை மறுநாள்'],
};
const SLOT: Record<Slot, T> = {
  morning: { en: 'morning', hinglish: 'subah', hi: 'सुबह', ta: 'காலை' },
  afternoon: { en: 'afternoon', hinglish: 'dopahar', hi: 'दोपहर', ta: 'மதியம்' },
  evening: { en: 'evening', hinglish: 'shaam', hi: 'शाम', ta: 'மாலை' },
};
export function sayDate(iso: string, l: Lang): string {
  const d = `${DAY[l][weekday(iso)]}, ${Number(iso.slice(8))} ${MONTH[l][Number(iso.slice(5, 7)) - 1]}`;
  const rel = REL[l][[0, 1, 2].find((n) => addDays(istToday(), n) === iso) ?? 9];
  return rel ? `${d} (${rel})` : d;
}
export const saySlot = (s: Slot, l: Lang) => SLOT[s][l];
const dates = (l: Lang) => openDates().map((d) => sayDate(d, l)).join('\n• ');
const openSlots = (date: string, l: Lang) => (['morning', 'afternoon', 'evening'] as Slot[]).filter((s) => !checkSlot(date, s)).map((s) => SLOT[s][l]).join(' / ');
const pick = (l: Lang, t: T) => t[l];
const pick2 = (l: Lang, t: Record<Lang, string[]>) => t[l];

export const say = {
  opener(l: Lang, o: { name: string; brand: string; item: string; amount: string; reason: string; remark: string; warm: boolean }): string {
    const hello = pick(l, {
      en: `Hello ${o.name}, this is Dellivery about your ${o.brand} order (${o.item}).`,
      hinglish: `Namaste ${o.name} ji, main Dellivery se, aapke ${o.brand} order (${o.item}) ke baare mein.`,
      hi: `नमस्ते ${o.name} जी, मैं Dellivery से, आपके ${o.brand} ऑर्डर (${o.item}) के बारे में।`,
      ta: `வணக்கம் ${o.name}, உங்கள் ${o.brand} ஆர்டர் (${o.item}) பற்றி Dellivery-லிருந்து பேசுகிறோம்.`,
    }).replace(' ,', ',').replace('  ', ' ');
    const stop = pick(l, { en: 'Reply STOP to get no more messages.', hinglish: 'Messages band karne ke liye STOP likhein.', hi: 'मैसेज बंद करने के लिए STOP लिखें।', ta: 'செய்திகளை நிறுத்த STOP என அனுப்புங்கள்.' });
    return `${hello}\n${this.ask(l, o)}\n\n${stop}`;
  },
  /** The question that fits the failure reason. Also used to steer back after an off-topic message. */
  ask(l: Lang, o: { reason: string; remark: string; amount?: string }): string {
    const r = o.remark.toLowerCase();
    if (o.reason === 'ADDRESS_ISSUE') {
      if (r.includes('house')) return pick(l, { en: 'Our courier could not find you because the house number is missing. Please send your full address: house number, area, a landmark and the 6-digit pincode.', hinglish: 'House number na hone ki wajah se courier aap tak nahi pahunch paya. Poora address bhejein: house number, area, landmark aur 6 digit ka pincode.', hi: 'मकान नंबर न होने से कूरियर आप तक नहीं पहुँच पाया। कृपया पूरा पता भेजें: मकान नंबर, इलाका, लैंडमार्क और 6 अंकों का पिनकोड।', ta: 'வீட்டு எண் இல்லாததால் கூரியரால் உங்களை அடைய முடியவில்லை. முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், பகுதி, லேண்ட்மார்க், 6 இலக்க பின்கோடு.' });
      if (r.includes('landmark')) return pick(l, { en: 'Our courier could not locate your address. Please send a nearby landmark, or your full address with the 6-digit pincode if it has changed.', hinglish: 'Courier ko aapka address nahi mila. Paas ka koi landmark bhejein. Address badal gaya ho toh 6 digit pincode ke saath poora address bhejein.', hi: 'कूरियर को आपका पता नहीं मिला। कृपया पास का कोई लैंडमार्क भेजें। पता बदल गया हो तो 6 अंकों के पिनकोड के साथ पूरा पता भेजें।', ta: 'கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. அருகிலுள்ள லேண்ட்மார்க்கை அனுப்புங்கள். முகவரி மாறியிருந்தால் 6 இலக்க பின்கோடுடன் முழு முகவரியை அனுப்புங்கள்.' });
      return pick(l, { en: 'We could not deliver because the pincode does not match the address. Please send your full address: house number, area, a landmark and the 6-digit pincode.', hinglish: 'Pincode address se match nahi hua, isliye delivery nahi ho payi. Poora address bhejein: house number, area, landmark aur 6 digit ka pincode.', hi: 'पिनकोड पते से मेल नहीं खाया, इसलिए डिलीवरी नहीं हो पाई। कृपया पूरा पता भेजें: मकान नंबर, इलाका, लैंडमार्क और 6 अंकों का पिनकोड।', ta: 'பின்கோடு முகவரியுடன் பொருந்தாததால் டெலிவரி செய்ய முடியவில்லை. முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், பகுதி, லேண்ட்மார்க், 6 இலக்க பின்கோடு.' });
    }
    if (o.reason === 'CUSTOMER_REFUSED') {
      if (r.includes('not ordered')) return pick(l, { en: 'Our courier was told this was not ordered. Someone at home may have ordered it. Would you like it delivered, or should we return it?', hinglish: 'Courier ko bataya gaya ki yeh order nahi kiya gaya. Ho sakta hai ghar mein kisi ne kiya ho. Delivery chahiye ya return kar dein?', hi: 'कूरियर को बताया गया कि यह ऑर्डर नहीं किया गया था। हो सकता है घर में किसी ने किया हो। डिलीवरी चाहिए या वापस कर दें?', ta: 'இது ஆர்டர் செய்யப்படவில்லை என்று கூரியரிடம் சொல்லப்பட்டது. வீட்டில் வேறு யாராவது ஆர்டர் செய்திருக்கலாம். டெலிவரி வேண்டுமா, அல்லது திருப்பி அனுப்பவா?' });
      return pick(l, { en: 'The parcel was refused at the door. Would you like us to deliver it again, or should we return it?', hinglish: 'Parcel darwaze par lene se mana kiya gaya tha. Dobara deliver karein ya return kar dein?', hi: 'पार्सल दरवाज़े पर लेने से मना किया गया था। दोबारा डिलीवर करें या वापस कर दें?', ta: 'பார்சல் வாசலில் மறுக்கப்பட்டது. மீண்டும் டெலிவரி செய்யவா, அல்லது திருப்பி அனுப்பவா?' });
    }
    if (o.reason === 'COD_NOT_READY') {
      const amt = o.amount ? ` (${o.amount})` : '';
      return pick(l, { en: `The cash${amt} was not ready when our courier came. Would you like to pay online, or keep cash and choose a new delivery day?`, hinglish: `Courier aaya tab cash${amt} ready nahi tha. Online pay karna chahenge, ya cash rakhkar delivery ka naya din chunenge?`, hi: `कूरियर के आने पर नकद${amt} तैयार नहीं था। ऑनलाइन भुगतान करना चाहेंगे, या नकद रखकर डिलीवरी का नया दिन चुनेंगे?`, ta: `கூரியர் வந்தபோது பணம்${amt} தயாராக இல்லை. ஆன்லைனில் செலுத்துகிறீர்களா, அல்லது பணமாகவே வைத்து புதிய டெலிவரி நாளைத் தேர்ந்தெடுக்கிறீர்களா?` });
    }
    if (o.reason === 'FUTURE_DELIVERY_REQUESTED') return pick(l, { en: 'You asked us to come later. Which day and time suits you: morning, afternoon or evening?', hinglish: 'Aapne baad mein aane ko kaha tha. Kaun sa din aur time theek rahega: subah, dopahar ya shaam?', hi: 'आपने बाद में आने को कहा था। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?', ta: 'பிறகு வரச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?' });
    return pick(l, { en: 'We tried to deliver but could not reach you. When should we come again? Tell me the day, and morning, afternoon or evening.', hinglish: 'Humne delivery ki koshish ki par aapse baat nahi ho payi. Dobara kab aayein? Din batayein, aur subah, dopahar ya shaam.', hi: 'हमने डिलीवरी की कोशिश की पर आपसे संपर्क नहीं हो पाया। दोबारा कब आएँ? दिन बताएँ, और सुबह, दोपहर या शाम।', ta: 'டெலிவரி செய்ய முயன்றோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எப்போது வரலாம்? எந்த நாள், எந்த நேரம் (காலை, மதியம் அல்லது மாலை) என்று சொல்லுங்கள்.' });
  },
  askWhen: (l: Lang) => pick(l, {
    en: `Which day should we deliver?\n• ${dates(l)}\nPlease also say morning, afternoon or evening.`, hinglish: `Delivery kis din karein?\n• ${dates(l)}\nSaath mein subah, dopahar ya shaam bhi batayein.`,
    hi: `डिलीवरी किस दिन करें?\n• ${dates(l)}\nसाथ में सुबह, दोपहर या शाम भी बताएँ।`, ta: `எந்த நாளில் டெலிவரி செய்யலாம்?\n• ${dates(l)}\nகாலை, மதியம் அல்லது மாலை என்பதையும் சொல்லுங்கள்.` }),
  askSlot: (l: Lang, d: string) => pick(l, {
    en: `${sayDate(d, l)} works. Which time: ${openSlots(d, l)}?`, hinglish: `${sayDate(d, l)} theek hai. Kaun sa time: ${openSlots(d, l)}?`,
    hi: `${sayDate(d, l)} ठीक है। कौन सा समय: ${openSlots(d, l)}?`, ta: `${sayDate(d, l)} சரி. எந்த நேரம்: ${openSlots(d, l)}?` }),
  badDate(l: Lang, why: DateProblem): string {
    const lead = {
      sunday: pick(l, { en: 'We do not deliver on Sundays.', hinglish: 'Sunday ko delivery nahi hoti.', hi: 'रविवार को डिलीवरी नहीं होती।', ta: 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.' }),
      too_far: pick(l, { en: 'We can only book up to 3 days ahead.', hinglish: 'Hum sirf agle 3 din tak book kar sakte hain.', hi: 'हम सिर्फ़ अगले 3 दिन तक बुक कर सकते हैं।', ta: 'அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும்.' }),
      past: pick(l, { en: 'That date has already passed.', hinglish: 'Woh date nikal chuki hai.', hi: 'वह तारीख निकल चुकी है।', ta: 'அந்தத் தேதி கடந்துவிட்டது.' }),
      slot_passed: pick(l, { en: 'It is too late for that time today.', hinglish: 'Aaj us time ke liye ab der ho chuki hai.', hi: 'आज उस समय के लिए अब देर हो चुकी है।', ta: 'இன்று அந்த நேரத்திற்குத் தாமதமாகிவிட்டது.' }),
    }[why];
    return `${lead} ${this.askWhen(l)}`;
  },
  askAddress: (l: Lang) => pick(l, { en: 'Please send the full address: house number, area, a landmark and the 6-digit pincode.', hinglish: 'Poora address bhejein: house number, area, landmark aur 6 digit ka pincode.', hi: 'कृपया पूरा पता भेजें: मकान नंबर, इलाका, लैंडमार्क और 6 अंकों का पिनकोड।', ta: 'முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், பகுதி, லேண்ட்மார்க், 6 இலக்க பின்கோடு.' }),
  askHouse: (l: Lang) => pick(l, { en: 'Thank you. Please also send the house or flat number.', hinglish: 'Dhanyavaad. House ya flat number bhi bhejein.', hi: 'धन्यवाद। कृपया मकान या फ्लैट नंबर भी भेजें।', ta: 'நன்றி. வீட்டு அல்லது பிளாட் எண்ணையும் அனுப்புங்கள்.' }),
  askLandmark: (l: Lang) => pick(l, { en: 'Thank you. What is a landmark nearby, such as a shop, school or temple? Reply NO if there is none.', hinglish: 'Dhanyavaad. Paas ka landmark kya hai, jaise dukaan, school ya mandir? Koi na ho toh NAHI likhein.', hi: 'धन्यवाद। पास का लैंडमार्क क्या है, जैसे दुकान, स्कूल या मंदिर? कोई न हो तो नहीं लिखें।', ta: 'நன்றி. அருகில் கடை, பள்ளி, கோயில் போன்ற லேண்ட்மார்க் என்ன? எதுவும் இல்லை என்றால் இல்லை என அனுப்புங்கள்.' }),
  askPin: (l: Lang) => pick(l, { en: 'Thank you. What is the 6-digit pincode for this address?', hinglish: 'Dhanyavaad. Is address ka 6 digit pincode kya hai?', hi: 'धन्यवाद। इस पते का 6 अंकों का पिनकोड क्या है?', ta: 'நன்றி. இந்த முகவரியின் 6 இலக்க பின்கோடு என்ன?' }),
  badPin: (l: Lang, pin: string) => pick(l, { en: `${pin} is not a valid pincode. A pincode has 6 digits. Please send the correct one.`, hinglish: `${pin} sahi pincode nahi hai. Pincode 6 digit ka hota hai. Sahi pincode bhejein.`, hi: `${pin} सही पिनकोड नहीं है। पिनकोड 6 अंकों का होता है। कृपया सही पिनकोड भेजें।`, ta: `${pin} சரியான பின்கோடு அல்ல. பின்கோடு 6 இலக்கங்கள் கொண்டது. சரியானதை அனுப்புங்கள்.` }),
  noService: (l: Lang, pin: string) => pick(l, { en: `Sorry, we do not deliver to ${pin}. Please check the pincode, or send an address in another area. If you prefer, we can return the order.`, hinglish: `Maaf kijiye, ${pin} par hum deliver nahi karte. Pincode check karein ya kisi aur area ka address bhejein. Chahein toh order return kar sakte hain.`, hi: `माफ़ कीजिए, ${pin} पर हम डिलीवरी नहीं करते। पिनकोड जाँचें या किसी और इलाके का पता भेजें। चाहें तो ऑर्डर वापस कर सकते हैं।`, ta: `மன்னிக்கவும், ${pin} பகுதிக்கு நாங்கள் டெலிவரி செய்வதில்லை. பின்கோடைச் சரிபார்க்கவும் அல்லது வேறு பகுதி முகவரியை அனுப்பவும். விரும்பினால் ஆர்டரைத் திருப்பி அனுப்பலாம்.` }),
  confirm(l: Lang, p: { address?: AddressParts; prepaid?: boolean; amount?: string; date?: string; slot?: Slot; rto?: boolean; landmarkAsked?: boolean }): string {
    if (p.rto) return pick(l, { en: 'Just to confirm: we will cancel the delivery and return this order to the seller. Is that correct? Reply YES to confirm.', hinglish: 'Confirm kar lein: delivery cancel karke order seller ko return kar dein? Sahi hai toh HAAN likhein.', hi: 'कृपया पुष्टि करें: डिलीवरी रद्द करके ऑर्डर विक्रेता को वापस भेज दें? सही है तो हाँ लिखें।', ta: 'உறுதிப்படுத்துங்கள்: டெலிவரியை ரத்து செய்து ஆர்டரை விற்பனையாளருக்குத் திருப்பி அனுப்பவா? சரி என்றால் ஆம் என அனுப்புங்கள்.' });
    const lines: string[] = [];
    if (p.address) {
      const a = p.address;
      const near = a.landmark ? `, ${pick(l, { en: 'landmark', hinglish: 'landmark', hi: 'लैंडमार्क', ta: 'லேண்ட்மார்க்' })}: ${a.landmark}` : '';
      lines.push(`📍 ${pick(l, { en: 'Address', hinglish: 'Address', hi: 'पता', ta: 'முகவரி' })}: ${a.line1}${near}, ${a.city} ${a.pincode}`);
    }
    if (p.prepaid) lines.push(`💳 ${pick(l, { en: 'Payment: online instead of cash', hinglish: 'Payment: cash ki jagah online', hi: 'भुगतान: नकद की जगह ऑनलाइन', ta: 'கட்டணம்: பணத்திற்குப் பதில் ஆன்லைன்' })}${p.amount ? ` (${p.amount})` : ''}`);
    if (p.date && p.slot) lines.push(`🚚 ${pick(l, { en: 'Delivery', hinglish: 'Delivery', hi: 'डिलीवरी', ta: 'டெலிவரி' })}: ${sayDate(p.date, l)}, ${saySlot(p.slot, l)}`);
    const noMark = p.address && !p.address.landmark && !p.landmarkAsked;
    const end = pick(l, { en: 'Is this correct? Reply YES to confirm, or tell me what to change.', hinglish: 'Kya yeh sahi hai? Confirm karne ke liye HAAN likhein, ya batayein kya badalna hai.', hi: 'क्या यह सही है? पुष्टि के लिए हाँ लिखें, या बताएँ क्या बदलना है।', ta: 'இது சரியா? உறுதிப்படுத்த ஆம் என அனுப்புங்கள், அல்லது எதை மாற்ற வேண்டும் எனச் சொல்லுங்கள்.' });
    const extra = noMark ? pick(l, { en: 'You can also add a nearby landmark.', hinglish: 'Paas ka landmark bhi bata sakte hain.', hi: 'आप पास का लैंडमार्क भी बता सकते हैं।', ta: 'அருகிலுள்ள லேண்ட்மார்க்கையும் சேர்க்கலாம்.' }) : '';
    return `${lines.join('\n')}\n\n${end}${extra ? ' ' + extra : ''}`;
  },
  booked: (l: Lang, d: string, s: Slot) => pick(l, { en: `Done. Your delivery is booked for ${sayDate(d, l)}, ${saySlot(s, l)}. Please keep your phone on. Thank you!`, hinglish: `Ho gaya. Aapki delivery ${sayDate(d, l)}, ${saySlot(s, l)} ke liye book hai. Phone on rakhein. Dhanyavaad!`, hi: `हो गया। आपकी डिलीवरी ${sayDate(d, l)}, ${saySlot(s, l)} के लिए बुक है। कृपया फ़ोन चालू रखें। धन्यवाद!`, ta: `முடிந்தது. உங்கள் டெலிவரி ${sayDate(d, l)}, ${saySlot(s, l)} நேரத்திற்குப் பதிவு செய்யப்பட்டது. போனை ஆன் செய்து வைத்திருங்கள். நன்றி!` }),
  addressSaved: (l: Lang) => pick(l, { en: 'Your new address is saved.', hinglish: 'Aapka naya address save ho gaya.', hi: 'आपका नया पता सेव हो गया है।', ta: 'உங்கள் புதிய முகவரி சேமிக்கப்பட்டது.' }),
  prepaidSet: (l: Lang, link: string | null) => pick(l, { en: `Your order is switched to online payment.${link ? ` Pay here: ${link}` : ' The payment link will reach you shortly.'}`, hinglish: `Aapka order online payment par switch ho gaya.${link ? ` Yahan pay karein: ${link}` : ' Payment link jaldi mil jayega.'}`, hi: `आपका ऑर्डर ऑनलाइन भुगतान पर बदल दिया गया है।${link ? ` यहाँ भुगतान करें: ${link}` : ' भुगतान लिंक जल्द मिलेगा।'}`, ta: `உங்கள் ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது.${link ? ` இங்கே செலுத்துங்கள்: ${link}` : ' கட்டண இணைப்பு விரைவில் வரும்.'}` }),
  returned: (l: Lang) => pick(l, { en: 'Done. The delivery is cancelled and the order is going back to the seller. Sorry for the trouble.', hinglish: 'Ho gaya. Delivery cancel kar di hai aur order seller ko wapas ja raha hai. Pareshani ke liye maaf kijiye.', hi: 'हो गया। डिलीवरी रद्द कर दी गई है और ऑर्डर विक्रेता को वापस जा रहा है। असुविधा के लिए खेद है।', ta: 'முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டு, ஆர்டர் விற்பனையாளருக்குத் திரும்புகிறது. சிரமத்திற்கு வருந்துகிறோம்.' }),
  saving: (l: Lang) => pick(l, { en: 'I have noted your request. Our system is slow right now, so it is not booked yet. I will confirm here as soon as it is.', hinglish: 'Aapki request note kar li hai. System abhi slow hai, isliye abhi book nahi hua. Hote hi yahin confirm karunga.', hi: 'आपका अनुरोध नोट कर लिया है। सिस्टम अभी धीमा है, इसलिए अभी बुक नहीं हुआ। होते ही यहीं पुष्टि मिलेगी।', ta: 'உங்கள் கோரிக்கையைக் குறித்துக்கொண்டோம். கணினி இப்போது மெதுவாக உள்ளதால் இன்னும் பதிவாகவில்லை. ஆனவுடன் இங்கே உறுதிப்படுத்துகிறோம்.' }),
  failed: (l: Lang) => pick(l, { en: 'I could not complete this. I have passed it to our team and they will reply here.', hinglish: 'Yeh main poora nahi kar paya. Maine team ko de diya hai, woh yahin reply karenge.', hi: 'यह पूरा नहीं हो पाया। मैंने इसे हमारी टीम को दे दिया है, वे यहीं जवाब देंगे।', ta: 'இதை முடிக்க இயலவில்லை. எங்கள் குழுவிடம் ஒப்படைத்துள்ளோம், அவர்கள் இங்கே பதிலளிப்பார்கள்.' }),
  heard: (l: Lang) => pick(l, { en: 'I am sorry. I have noted your side of what happened and our team can see it.', hinglish: 'Maaf kijiye. Aapki baat maine note kar li hai aur hamari team ise dekh sakti hai.', hi: 'माफ़ कीजिए। आपकी बात मैंने नोट कर ली है और हमारी टीम इसे देख सकती है।', ta: 'மன்னிக்கவும். நடந்ததைப் பற்றி நீங்கள் சொன்னதைக் குறித்துக்கொண்டேன், எங்கள் குழு அதைப் பார்க்க முடியும்.' }),
  yesNo: (l: Lang) => pick2(l, { en: ['Yes', 'No'], hinglish: ['Haan', 'Nahi'], hi: ['हाँ', 'नहीं'], ta: ['ஆம்', 'இல்லை'] }),
  cancelIt: (l: Lang) => pick(l, { en: 'Cancel the order', hinglish: 'Order cancel kar do', hi: 'ऑर्डर रद्द कर दो', ta: 'ஆர்டர் ரத்து செய்யுங்கள்' }),
  payOnline: (l: Lang) => pick(l, { en: 'Pay online', hinglish: 'Online payment karna hai', hi: 'ऑनलाइन भुगतान', ta: 'ஆன்லைன் கட்டணம்' }),
  noPromise: (l: Lang) => pick(l, { en: 'I am not able to offer a discount or a refund. I can deliver the order again on a day you choose, or return it to the seller. Which would you like?', hinglish: 'Discount ya refund dena mere liye possible nahi hai. Main aapke chune hue din par dobara delivery kara sakta hoon, ya order return kar sakta hoon. Kya karein?', hi: 'छूट या रिफंड देना मेरे लिए संभव नहीं है। मैं आपके चुने दिन पर दोबारा डिलीवरी करा सकता हूँ, या ऑर्डर वापस भेज सकता हूँ। क्या करें?', ta: 'தள்ளுபடியோ பணத்தைத் திருப்பித் தரவோ என்னால் இயலாது. நீங்கள் விரும்பும் நாளில் மீண்டும் டெலிவரி செய்யலாம், அல்லது ஆர்டரைத் திருப்பி அனுப்பலாம். எது வேண்டும்?' }),
  redirect: (l: Lang) => pick(l, { en: 'I can only help with this delivery.', hinglish: 'Main sirf is delivery mein madad kar sakta hoon.', hi: 'मैं सिर्फ़ इस डिलीवरी में मदद कर सकता हूँ।', ta: 'இந்த டெலிவரி தொடர்பாக மட்டுமே என்னால் உதவ முடியும்.' }),
  unclear: (l: Lang) => pick(l, { en: 'Sorry, I did not understand that.', hinglish: 'Maaf kijiye, main samajh nahi paya.', hi: 'माफ़ कीजिए, मैं समझ नहीं पाया।', ta: 'மன்னிக்கவும், எனக்குப் புரியவில்லை.' }),
  goodbye: (l: Lang) => pick(l, { en: 'I am sorry for the trouble. I will not take more of your time. If you want help with this delivery, reply here and our team will assist you.', hinglish: 'Pareshani ke liye maaf kijiye. Main aapka aur samay nahi lunga. Is delivery mein madad chahiye ho toh yahin reply karein, hamari team madad karegi.', hi: 'परेशानी के लिए क्षमा करें। मैं आपका और समय नहीं लूँगा। इस डिलीवरी में मदद चाहिए तो यहीं जवाब दें, हमारी टीम मदद करेगी।', ta: 'சிரமத்திற்கு வருந்துகிறோம். உங்கள் நேரத்தை மேலும் எடுத்துக்கொள்ள மாட்டோம். இந்த டெலிவரிக்கு உதவி வேண்டுமென்றால் இங்கே பதிலளியுங்கள், எங்கள் குழு உதவும்.' }),
  optedOut: (l: Lang) => pick(l, { en: 'You have been opted out. We will not message you again.', hinglish: 'Aapko opt out kar diya gaya hai. Ab hum aapko message nahi karenge.', hi: 'आपको सूची से हटा दिया गया है। अब हम आपको मैसेज नहीं करेंगे।', ta: 'உங்கள் கோரிக்கை ஏற்கப்பட்டது. இனி உங்களுக்குச் செய்தி அனுப்ப மாட்டோம்.' }),
  human: (l: Lang) => pick(l, { en: 'I have asked our team to help you. Someone will reply here.', hinglish: 'Maine hamari team ko bata diya hai. Koi yahin reply karega.', hi: 'मैंने हमारी टीम को बता दिया है। कोई यहीं जवाब देगा।', ta: 'எங்கள் குழுவிடம் தெரிவித்துவிட்டேன். ஒருவர் இங்கே பதிலளிப்பார்.' }),
  afterReturn: (l: Lang) => pick(l, { en: 'The return is already confirmed, so I cannot change it here. I have asked our team to check and reply.', hinglish: 'Return confirm ho chuka hai, isliye main yahan badal nahi sakta. Maine team ko check karke reply karne ko kaha hai.', hi: 'वापसी की पुष्टि हो चुकी है, इसलिए मैं यहाँ बदल नहीं सकता। मैंने टीम से जाँच कर जवाब देने को कहा है।', ta: 'திருப்பி அனுப்புவது ஏற்கனவே உறுதியாகிவிட்டது, எனவே இங்கே மாற்ற முடியாது. சரிபார்த்துப் பதிலளிக்க எங்கள் குழுவிடம் கேட்டுள்ளேன்.' }),
  change: (l: Lang) => pick(l, { en: 'No problem. What should I change?', hinglish: 'Koi baat nahi. Kya badalna hai?', hi: 'कोई बात नहीं। क्या बदलना है?', ta: 'பரவாயில்லை. எதை மாற்ற வேண்டும்?' }),
  allSet: (l: Lang) => pick(l, { en: 'You are all set. Nothing more is needed.', hinglish: 'Sab ho gaya hai. Aur kuch karne ki zaroorat nahi.', hi: 'सब हो गया है। और कुछ करने की ज़रूरत नहीं।', ta: 'எல்லாம் முடிந்தது. வேறு எதுவும் தேவையில்லை.' }),
  thanks: (l: Lang) => pick(l, { en: 'You are welcome.', hinglish: 'Aapka swagat hai.', hi: 'आपका स्वागत है।', ta: 'நன்றி.' }),
  order: (l: Lang, o: { brand: string; item: string; amount: string; awb: string }) => pick(l, { en: `This is Dellivery, the courier for your ${o.brand} order: ${o.item}, ${o.amount}. Tracking number ${o.awb}.`, hinglish: `Hum Dellivery hain, aapke ${o.brand} order ke courier: ${o.item}, ${o.amount}. Tracking number ${o.awb}.`, hi: `हम Dellivery हैं, आपके ${o.brand} ऑर्डर के कूरियर: ${o.item}, ${o.amount}। ट्रैकिंग नंबर ${o.awb}।`, ta: `நாங்கள் Dellivery, உங்கள் ${o.brand} ஆர்டரின் கூரியர்: ${o.item}, ${o.amount}. டிராக்கிங் எண் ${o.awb}.` }),
  amount: (l: Lang, amt: string) => pick(l, { en: `The amount to pay is ${amt}.`, hinglish: `${amt} dena hai.`, hi: `${amt} देना है।`, ta: `செலுத்த வேண்டிய தொகை ${amt}.` }),
  noOnline: (l: Lang) => pick(l, { en: 'Online payment is not available for this order. We can deliver again with cash on delivery.', hinglish: 'Is order ke liye online payment available nahi hai. Cash on delivery ke saath dobara deliver kar sakte hain.', hi: 'इस ऑर्डर के लिए ऑनलाइन भुगतान उपलब्ध नहीं है। कैश ऑन डिलीवरी के साथ दोबारा डिलीवर कर सकते हैं।', ta: 'இந்த ஆர்டருக்கு ஆன்லைன் கட்டணம் இல்லை. பணம் கொடுத்துப் பெறும் முறையில் மீண்டும் டெலிவரி செய்யலாம்.' }),
  reminder: (l: Lang, brand: string) => pick(l, { en: `A quick reminder about your ${brand} order. Without your reply we cannot deliver it.`, hinglish: `Aapke ${brand} order ke baare mein ek reminder. Aapke reply ke bina hum deliver nahi kar payenge.`, hi: `आपके ${brand} ऑर्डर के बारे में एक रिमाइंडर। आपके जवाब के बिना हम डिलीवरी नहीं कर पाएँगे।`, ta: `உங்கள் ${brand} ஆர்டர் பற்றிய நினைவூட்டல். உங்கள் பதில் இல்லாமல் டெலிவரி செய்ய முடியாது.` }),
};
