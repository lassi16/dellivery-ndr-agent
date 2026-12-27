# Discovery note: NDR rescue pilot

Sources: the client brief (Ritu Malhotra, Head of Last-Mile Operations), the kick-off call (Ritu, Karan, Fatima), 2,000 failed-delivery events, 300 sample chats, and live calls to the TMS sandbox on 22 December 2026.

## The problem

About 18% of cash-on-delivery orders fail on the first attempt. Each one that turns into a return (RTO) costs the brand ₹150 to ₹200, and brands are leaving over it.

## Users

| User | What they need |
| --- | --- |
| Customer | A short chat in their own language that fixes the delivery without a phone call |
| NDR desk, 40 people led by Fatima | See every chat, step in when the agent cannot help, never repeat its work |
| Ops head, Ritu | Know how many deliveries were rescued and what each one cost |
| TMS engineer, Karan | No double writes, no more than 30 requests a minute |
| Brand | No promise of money made in its name |

## Today

The desk calls customers from a spreadsheet and reaches about 35% of them, usually after the courier has already marked the parcel for return. Outcomes are typed in by hand.

## Success metrics

| Metric | Baseline | Target | How we measure it |
| --- | --- | --- | --- |
| RTO rate, pilot brands | 31% | Below 24% in 4 weeks | TMS final status, against deliveries the desk still calls by hand |
| Re-attempt success | Unknown, ask Karan | Above 70% | Delivered ÷ re-attempts booked by the agent |
| Median time to resolve | Unknown | Under 2 hours | First message to confirmed TMS update |
| First contact | About 35% ever reached | All within 30 minutes | Failed attempt to first message |
| Wrong writes | Unknown | Zero double bookings | Weekly sample of 50 chats against the TMS |
| Cost per rescue | Not measured | Under ₹10 | LLM spend ÷ re-attempts booked. Estimate below. |

**Cost estimate:** the rules read 492 of the pack's 499 messages without the LLM. If it read all 499, at about 1,500 tokens in and 500 out on Groq's gpt-oss-120b ($0.33 and $0.71 per million), that is about ₹0.08 a message and ₹0.21 per delivery fixed. This is a calculation; no key has been used yet.

The console calls a delivery **rescued** when a re-attempt is booked. A true rescue is a delivered parcel, which the sandbox cannot show.

## Scope

**In:** event intake, chat in English, Hinglish, Hindi and Tamil, new slot, corrected address with pincode check, switch to online payment, return, one reminder, opt-out, desk console with takeover, per-brand rules, evaluation harness.

**Out, and why:**

| Left out | Reason |
| --- | --- |
| Real WhatsApp number | Business verification and template approval do not fit in 5 days. The web chat has the same turn-by-turn shape. |
| Voice calls | Ritu wants silent customers to go to her team after one reminder |
| Refunds and discounts | Nobody may promise them. The agent declines and offers delivery or return. |
| Free-form LLM replies | Fixed sentences in four languages cannot make a false promise. The cost is a less chatty agent. |
| Predicting which customers will answer | No delivery results in the data to learn from |

## The part nobody measures

The courier writes the failure reason, and nobody checks it with the customer. When a customer writes "nobody came, I was home", the agent now saves both sides, books the next attempt as usual, and shows the desk where disputes cluster. A dispute is not proof. The 300 samples contain none, so we do not know the real rate; the pilot will measure it. We assumed Ritu can act on it with courier partners, and should ask her.

## What we learned that changed the design

- The TMS returns success with the **old** booking when an idempotency key is reused with new details. Each decision gets its own key and the response is compared with the request.
- The TMS accepts a re-attempt after a confirmed return. Our code refuses and passes the case to the desk.
- An address or payment change does not close the failed delivery, so the agent goes on to ask for a slot.
- The webhook drops events, so polling is the source of truth.
- The 2,000 events cover five days, with at most 21 failures in any 30 minutes. At that rate we calculate a first message in about 8 minutes, 11 at worst. A backlog of 2,000 would take over 5 hours, so failures older than a day wait for the desk.
- 613 of 2,000 customers have no preferred language. The agent opens in two languages, then follows the customer.

## Risks

| Risk | Response |
| --- | --- |
| A lost reply causes a double booking | Saved decision, same key on every retry, read the shipment before repeating |
| Personal data reaches the LLM | Placeholders replace names, phones, pincodes and addresses first. We chose Groq, which keeps no prompts by default; Zero Data Retention must be on, or it may log for 30 days to fix faults. Gemini's free plan lets Google reuse prompts. |
| The agent misreads a customer | It reads the decision back and writes only after a yes |
| 30 requests a minute is too few for 2,000 brands | About 5 requests per chat means roughly 6 chats a minute. Ask Karan for a higher limit before the pilot grows. |
| Unusual addresses are parsed wrongly | The customer sees the exact address before it is saved |
| Tamil and Hindi wording sounds unnatural | A native speaker on Fatima's team reviews `server/agent/words.ts` before launch |

## Open questions for the client

1. What hours do morning, afternoon and evening cover, and when does each close for the day? We assumed 10 am, 2 pm and 6 pm.
2. Do opt-outs apply to one brand or to every Dellivery parcel? We assumed every parcel.
3. May we message customers at night? The pilot has no quiet hours yet.
