# Demo script: 3 minutes

Before you go on: start the app, sign in, open **Live run**, and check that the switch says **TMS is failing**. In a second tab, open **Desk**, press **New test delivery**, then **Open customer view**. That tab needs internet, and if the TMS sandbox cannot make a new delivery, the button opens one of its existing 2,000 instead. Live run needs no internet.

## 1. The problem (25 seconds)

> "A courier marks a parcel 'customer not reachable'. The customer says: nobody came, I was home. Today only the courier's version is written down. The parcel goes back, and the brand pays ₹150 to ₹200."

## 2. Live run (60 seconds)

Press **Start the run** and talk over it.

> "These are 60 failed deliveries. The customers are scripted. The agent talking to them is the real one, in English, Hinglish, Hindi and Tamil."

Point at the switch.

> "I have also broken the delivery system. It loses replies and throws errors, about one call in three. An integration that simply retries repeats bookings, counted here in red. Ours repeats none, because it looks before it sends again."

If a judge doubts it, let them flip the switch during the run.

**If you have 75 seconds more,** choose **Client's 300** and start it. It plays the client's own sample chats and ends on their answer key.

> "These are the client's 300 chats, played with their failed deliveries. Every ending is checked against their own answers, while the TMS is failing."

Say that the agent was tuned on these chats. The page says so too.

## 3. Two sides (45 seconds)

Press **See what customers said**.

> "The agent did not ask anyone to complain. It noticed the contradiction inside the normal chat, booked the next delivery, and kept both sides."

Press **Copy evidence**.

> "This is what the brand sends the courier partner: tracking number, both versions and both times, without the customer's name or phone."

Point at **Where to look first**.

> "Areas are ranked by the lowest share that fits the replies, so two angry customers cannot top the list."

## 4. A judge plays the customer (40 seconds)

Hand over the customer view. Ask them to write "nobody came, I was home all day" in any of the four languages, then tap a quick reply.

## 5. Close (10 seconds)

> "Every failed delivery has two sides. Dellivery rescues the parcel, and keeps the other side."

# Questions judges may ask

**Do other tools already do this?** Partly, so do not claim to be the only one. ClickPost has a tracking-page form where buyers can flag a fake attempt. Ours needs no form: it hears the contradiction in the rescue chat itself, in four languages, and still books the delivery.

**Does it prove the courier lied?** No. It shows where customers disagree, so a person knows where to look. Courier GPS and call logs would settle it, and the TMS does not share them.

**How common are fake attempts?** There is no solid public number. One vendor blog cites a Shiprocket estimate of about 15% of failed deliveries (July 2024). Another vendor says 38.6% of "unavailable" remarks, from a source it does not link. We would measure it in the pilot.

**Are the Live run results real?** The agent, its rules and its write-back code are real. The customers, how many of them dispute, and the TMS are simulated. The rescue rate there says nothing about real customers.

**How accurate is it?** 300 of 300 on the client's samples, which we also tuned on. On new phrasings the rules alone got about 7 in 10. The LLM covers that gap once a key is set, and we have not measured it yet. The dispute detector is rules only: it passes our own test phrases and has not met real customers.

**Can you reach everyone in 30 minutes?** New failures, yes, by our calculation: the client's data has at most 21 in any half hour, which gives a first message in about 8 minutes. A backlog of 2,000 at once would take over 5 hours, because the TMS allows 30 requests a minute.

**What does it cost?** Nothing on the free Groq plan. At Groq's paid price, if AI read every message, we estimate ₹0.21 per delivery fixed, against a limit of ₹10 and ₹150 to ₹200 for a return. That is a calculation, not a bill.

**Why does the agent sound plain?** Every sentence is fixed, so it can never promise a refund.

Sources: [ClickPost buyer feedback form](https://clickpost.freshdesk.com/support/solutions/articles/43000773500), [Cybiqon on proving fake attempts](https://cybiqon.in/blog/fake-delivery-attempt-ndr-india), [PointNXT on fake attempts](https://pointnxt.com/blog/fake-delivery-attempt-fraud-detection-courier-telemetry/).
