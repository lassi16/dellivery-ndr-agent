# Architecture

An agent that resolves failed cash-on-delivery deliveries (NDRs) by chat and writes the result back to the TMS.

## Flow

```
TMS (webhook + poll every 5 min) -> cases -> engine -> customer chat
                                              |
                       rules first, LLM only if unsure
                                              |
                            outbox -> TMS write -> read back -> "booked"
                                              |
                                         ops console
```

1. **Intake.** The webhook is only a hint. Every event is read back from the TMS, and a poll catches missed ones.
2. **Understanding.** Built-in rules read clear messages in English, Hinglish, Hindi and Tamil. An LLM (Groq, gpt-oss-120b, with gpt-oss-20b as spare) classifies unclear ones into a strict JSON schema. It never writes to a customer and never calls the TMS.
3. **Conversation.** The engine picks the next step and replies with fixed sentences. Every change needs a customer's yes.
4. **Write-back.** Decisions go to an outbox first, then to the TMS.
5. **Ops console.** Live chats, timeline, takeover, metrics, and "Two sides", which compares the courier's reason with the customer's words.

## Stack

TypeScript, Fastify, React with Vite, Postgres (PGlite on a laptop). One Node process on Render serves the API, the pages and the background worker. `vercel.json` can also serve the pages from Vercel and pass `/api` to the same server.

## Data model

| Table | Holds |
| --- | --- |
| `tenants` | One row per TMS key, encrypted |
| `cases` | One failed delivery: reason, address, status, language, outcome, conversation state. Unique per tenant, channel and NDR |
| `messages` | Every chat message |
| `events` | Append-only timeline per case: who did what, and when |
| `outbox` | TMS writes: action, payload, idempotency key, attempts, status |
| `opt_outs` | Customers who said STOP |
| `llm_calls` | Model, tokens, cost and time of each LLM call |
| `settings` | Desk switches, such as automatic messages |

## Never booking twice

- Each write is saved with its own idempotency key before it is sent.
- A timeout, lost reply or 5xx counts as unknown. The agent reads the shipment back before trying again with the same key.
- The TMS answers a reused key with the old booking and a 200, so every response is compared with what was asked.
- The customer hears "booked" only once this is confirmed.

## Safety

- Names, phones, emails, pincodes and addresses are replaced with placeholders before an LLM call and masked in logs.
- STOP is matched in code before the LLM and saved on our side first.
- Fixed replies mean the agent cannot promise refunds or discounts.
- Chat links are signed. Secrets come only from environment variables.

## Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| Rules first, LLM second | Fast, cheap and private | A phrase list to maintain |
| Fixed replies | No false promises | Less conversational |
| One process with an in-memory lock per customer | Simple, messages stay in order | Cannot run several copies without a database lock |
| Polling as well as a webhook | Missed events are still found | Uses part of the TMS limit of 30 requests a minute |
| Free Groq plan | No cost | A daily limit. After it, the rules carry on alone |

## Known limits

- Hindi and Tamil wording has not been reviewed by a native speaker.
- There are no quiet hours at night.

More: [discovery note](docs/discovery.md), [walkthrough notes](docs/walkthrough.md), [eval report](docs/eval-report.md).
