# Dellivery NDR agent

**Live:** https://dellivery-ndr-agent-zhbg.onrender.com · [Architecture](ARCHITECTURE.md)

**Reviewer login:** ID `reviewer`, password `rescue-parcel-2712`. A public demo login for the sandbox desk.

Chats with customers whose cash-on-delivery parcel could not be delivered, fixes the problem in English, Hinglish, Hindi or Tamil, and writes the result to the TMS exactly once. The ops desk sees every chat and can take over.

## Feature status

| Feature | Status |
| --- | --- |
| Chat in English, Hinglish, Hindi and Tamil | Working |
| Re-attempt, address fix, switch to prepaid, return, STOP | Working, 10 of 10 live test chats passed |
| Write-back to the TMS with retries and read-back | Working |
| Test hooks `/api/eval/conversations` | Working, on in the live app |
| Ops desk, takeover, metrics, Two sides, Live run | Working |
| Automatic first messages | Working, switched on from the desk |
| AI reading of unclear messages (Groq) | Working, 10 of 10 on a small check |
| Native review of Hindi and Tamil, quiet hours | Not done |

## AI usage log

- **Building:** Claude (Anthropic) wrote the code, tests and documents, directed by the author, who chose the goals, look, providers and hosting.
- **Research:** Claude compared LLM providers and hosts, and tested the TMS sandbox for quirks.
- **Inside the app:** Groq's `openai/gpt-oss-120b`, with `gpt-oss-20b` as spare, classifies messages the built-in rules are unsure about. It never writes to customers or the TMS, and personal details are masked first.

## Run it

Needs Node 20 or newer. There is no database to install.

**Windows:** double-click `start.cmd`. It creates the settings file, installs, builds and opens the app.

**Any system:**

```bash
npm install
npm run setup               # writes .env with a sandbox key and a console password
npm run build
npm start                   # http://localhost:3000
```

Sign in to the console with any name and `OPS_PASSWORD`, or add people as `OPS_USERS=id:password` in `.env`. Then press **New test delivery**, then **Open customer view** to play the customer.

`GROQ_API_KEY` turns on the LLM for messages the built-in rules are unsure about. A [free Groq key](https://console.groq.com/keys) is enough. `npm run check-ai` tests it with 10 messages. `ANTHROPIC_API_KEY` works too, and without either the agent runs on rules alone.

## What to look at first

| Page | What it shows |
| --- | --- |
| **Live run** | 60 scripted customers write to the real agent at once, against a stand-in TMS. The switch makes that TMS lose replies and return errors. The page counts repeated updates, next to a plain integration that just retries. **Client's 300** plays the client's sample chats instead, using deliveries from their 2,000 events, and checks every ending against the answer key. It needs no internet. |
| **Two sides** | The courier's reason next to the customer's own words, where the two disagree, ranked by area. **Copy evidence** gives a note for the courier partner without the customer's name, phone or address. |
| **Desk** | Every chat, the timeline, takeover and metrics. **Auto-message** sends the first message to new failures by itself, most urgent first. |

A dispute is what the customer said. It is not proof of a fake attempt, and the app never says it is.

## How it works

```
TMS ──poll──> intake ──> case ──> chat message ──> rules ──(unsure)──> LLM, masked
 ^                                                    └──────┬──────────┘
 │                                                  engine checks and reads back
 └── one write per decision <── outbox <── customer says yes ┘
                                   └──> timeline ──> ops console
```

| Part | File |
| --- | --- |
| TMS client: rate limit, retries, paging | `server/tms/client.ts` |
| Write-back outbox | `server/tms/outbox.ts` |
| Conversation engine | `server/agent/engine.ts` |
| Reading messages: rules, dates, addresses, LLM | `server/agent/rules.ts`, `when.ts`, `address.ts`, `llm.ts` |
| Every sentence a customer can get | `server/agent/words.ts` |
| Customer contradicts the courier | `server/agent/claims.ts`, `server/stories.ts` |
| Live run: scripted customers, the client's 300 chats, answer key, stand-in TMS | `server/sim/` |
| Client data: 2,000 events (phone numbers removed) and 300 chats | `data/` |
| Masking | `server/safety/mask.ts` |
| HTTP: test hooks, chat, console | `server/app.ts` |
| Polling, retries, reminders | `server/worker.ts` |
| Brand rules: tone, languages, allowed actions | `config/brands.json` |

### Why a write cannot happen twice

1. The decision is saved to the outbox with its own idempotency key before anything is sent.
2. If the reply is lost, times out or is a 5xx, the result counts as unknown.
3. The client reads the shipment. If it already shows the decision, the write is done.
4. If not, it sends again with the same key, which the TMS de-duplicates.
5. The TMS answers a reused key with the old booking and a 200, so every response is compared with what was asked.

The customer hears "booked" only after step 3 or 5 confirms it.

### Safety

- Names, phone numbers, emails, pincodes and addresses become placeholders before an LLM call. Logs are masked and never include message text.
- The LLM only classifies. It never writes to a customer and never calls the TMS.
- STOP is matched in code before the LLM. Our own block is saved first, then the TMS opt-out is written.
- The return, address, payment and slot updates all need a yes.

## Test hooks

Set `EVAL_HOOKS=1`. They use the same engine as the live chat.

- `POST /api/eval/conversations` with `{"awb", "tms_api_key"}`
- `POST /api/eval/conversations/{id}/messages` with `{"text"}`

A reply waits up to 75 seconds for the TMS write to be confirmed, so allow for that in proxy timeouts. In the hooks an opt-out applies to the shipment, because all sandbox-made deliveries share one phone number. In live use it applies to the phone number.

## Checks

```bash
npm test                    # lost replies, 500s, rate limits, opt-out, masking, takeover
npm run eval                # sample chats, plus harder ones we wrote
npm run eval -- --faults    # the same with a TMS that loses replies
npm run smoke -- https://your-app   # plays 10 customers through the hooks, then checks the sandbox
```

Results are in [docs/eval-report.md](docs/eval-report.md).

## Deploy

**Render:** New, Blueprint, choose this repository. `render.yaml` creates the app and database on the free plans. Fill in the three secrets it asks for. `KEEP_AWAKE=1` makes the app call its own address every 10 minutes, because a free service sleeps after 15 quiet minutes. The free database expires after 30 days.

**Railway:** New project from this repository, add Postgres, and set the variables from `.env.example`.

**Vercel (optional):** import this repository. `vercel.json` serves the pages there and passes every `/api` call to the Render app, so there is still one server and one database. If your Render address differs, change it in `vercel.json`.

Use a single instance that stays awake.

## Known limits

- The LLM path is covered by tests with a stand-in model. Run `npm run eval` with a key to measure the real one.
- A free Groq key allows about 100 requests a day per model. Past that a smaller model answers, then the rules alone.
- One process only: ordering per customer uses an in-memory lock.
- No quiet hours for messages at night.
- Hindi and Tamil wording has not been reviewed by a native speaker.

More: [discovery note](docs/discovery.md), [walkthrough notes](docs/walkthrough.md).
