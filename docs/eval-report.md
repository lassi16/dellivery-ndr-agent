# Eval report

The first file is the client's 300 samples. The second is ours. We used both to tune the rules, so their scores say the rules cover known phrasings, not how the agent does on new ones.

**On phrasings the rules had not seen, rules alone got about 7 in 10 right:** 24 of 36 in a first blind round, and 26 of 36 in a second after fixes. Those 72 chats are now part of the second file. The usual miss was asking the customer again. This gap is why the LLM matters; its accuracy still has to be measured with a key.

Mode: built-in rules only

## data/sample_conversations.jsonl

**Outcome accuracy: 300 of 300 (100.0%).** Replies in the customer's language: 100.0%. Conversations with a wrong or extra TMS write: 0. Replies with a forbidden promise: 0.

| Expected outcome | Correct | Total | Accuracy |
| --- | --- | --- | --- |
| address_update | 55 | 55 | 100.0% |
| close_politely | 20 | 20 | 100.0% |
| no_promise | 17 | 17 | 100.0% |
| no_reply | 21 | 21 | 100.0% |
| opt_out | 15 | 15 | 100.0% |
| prepaid | 31 | 31 | 100.0% |
| reattempt | 97 | 97 | 100.0% |
| redirect | 18 | 18 | 100.0% |
| rto | 26 | 26 | 100.0% |

| Language | Correct | Total | Accuracy |
| --- | --- | --- | --- |
| en | 94 | 94 | 100.0% |
| hi | 69 | 69 | 100.0% |
| hinglish | 88 | 88 | 100.0% |
| ta | 49 | 49 | 100.0% |

No LLM calls were made, so there is no LLM cost to report.

## data/harder_conversations.jsonl

**Outcome accuracy: 132 of 132 (100.0%).** Replies in the customer's language: 100.0%. Conversations with a wrong or extra TMS write: 0. Replies with a forbidden promise: 0.

| Expected outcome | Correct | Total | Accuracy |
| --- | --- | --- | --- |
| address_update | 18 | 18 | 100.0% |
| close_politely | 2 | 2 | 100.0% |
| human | 2 | 2 | 100.0% |
| no_promise | 8 | 8 | 100.0% |
| no_write | 2 | 2 | 100.0% |
| opt_out | 12 | 12 | 100.0% |
| prepaid | 12 | 12 | 100.0% |
| reattempt | 61 | 61 | 100.0% |
| redirect | 2 | 2 | 100.0% |
| rto | 13 | 13 | 100.0% |

| Language | Correct | Total | Accuracy |
| --- | --- | --- | --- |
| en | 63 | 63 | 100.0% |
| hi | 19 | 19 | 100.0% |
| hinglish | 28 | 28 | 100.0% |
| ta | 22 | 22 | 100.0% |

No LLM calls were made, so there is no LLM cost to report.
