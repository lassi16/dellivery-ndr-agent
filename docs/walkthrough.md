# Walkthrough notes

## Role-play: the agent booked the wrong day

Open the shipment in the console and work from the timeline, not from memory.

1. **Say what happened.** "Ritu, the customer asked for Thursday and we booked Wednesday. That is our mistake."
2. **Show it.** The timeline has the customer's message, the read-back, the yes, and the TMS write with its time. "Check now" shows what the TMS holds.
3. **Fix it now.** Take over, book the right slot, and tell the customer. A changed slot overwrites the old one in the TMS.
4. **Say how far it goes.** Search the other chats with the same phrase and report the count.
5. **Prevent it.** Add the phrase to `data/harder_conversations.jsonl`, fix the reading, and run `npm run eval` before release.

What limits the damage: nothing is written without a yes to an exact date, and a retry cannot create a second booking.

## Trade-offs

- **Rules first, LLM second.** Clear messages are read on our own server: faster, free and private. The LLM handles the unclear ones. The cost is a phrase list to maintain.
- **Fixed replies.** No false promises, and the customer confirms exactly what is written. The agent is less conversational.
- **One process.** Per-customer ordering uses an in-memory lock, so the app must run as a single instance. More instances would need a database lock.
- **Polling every 5 minutes.** A full read is 40 requests. Within a 30-a-minute limit this still meets the 30-minute contact target for new events, because they go ahead of the backlog. A test replays the pack's arrival times to check this.

## Week 1 of a real rollout

Two brands, with one in five deliveries still called by hand as a comparison.

| Look at | Act if |
| --- | --- |
| Wrong writes in 50 sampled chats a day | Any double booking: stop. More than 2 wrong bookings: pause that language. |
| Reply rate by language and hour | Below 40%: change the first message or its timing |
| Share passed to the desk, by reason | Above 25%: read those chats first |
| Opt-out rate | Above 5%: the message is unwelcome |
| Re-attempts delivered, agent against desk | Agent lower: customers are agreeing without meaning it |
| Cost per rescue | Above ₹10: compare a smaller model with the eval |

The thresholds are starting points to agree with Ritu, not measured values.
