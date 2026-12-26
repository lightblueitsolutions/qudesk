# QuDesk: decisions, builder's calls, parked items, glossary

The product owner will not be available during the build and will not answer further questions. This file records what is decided, what the builder must decide and how, and the words used across the context files.

## 1. How rules are labelled

- **Decided**: the owner chose it. Build it as written and do not reopen it.
- **Default**: a reversible starting value. Keep it unless real use proves it wrong, and log any change.
- **Builder's call**: the owner left it open and an answer was picked (section 3). Build it, and log any change with a reason.

Anything not marked is Decided.

## 2. Decisions that must never be reopened

| # | Decision |
| --- | --- |
| 1 | **One build.** Everything in the context files ships together before the first paying tenant. No partial first release. Phases are build order only. |
| 2 | **Horizontal product.** QuDesk is industry-neutral. Only the `generic` word pack ships. No industry packs, no industry seed data, no industry demo tenant. Tenants rename words in Settings, Words. |
| 3 | **Five fixed counter types** (front desk, service counter, touchpoint, pipeline, display) that tenants create and name. No hard-coded industry stages; no general workflow engine. |
| 4 | **Branches.** The person register and reports are shared across the organisation; halls, counters, shifts, queues, tokens, displays and settings are per branch; staff are scoped to assigned branches. Visitors of other branches are found by the exact mobile number and cannot be browsed (D-0285). |
| 5 | **Visitor data is name + mobile only.** Age, gender, address or any other attribute was rejected. Do not add or re-propose them. |
| 6 | **Token numbering:** one daily sequence per branch, tenant-set starting number, D-series for direct tokens, optional display-only provider prefix. |
| 7 | **Transferred tokens** keep their number, are placed by original check-in time, are labelled "Transferred" on operator screens only, and are logged. |
| 8 | **Recall cycle:** N recalls, move back K places, M cycles, then Missed (three settings; defaults 3, 3, 2). Grace window fixed at 3 minutes. |
| 9 | **Pipelines:** 2 to 5 linear, tenant-named stages, entry counters, optional capacity; stage edits after orders create a new version. |
| 10 | **Queue and counter are separate records**; queue order is a sortable key. |
| 11 | **Messaging:** wa.me links and printing are the default for every tenant. SMS and WhatsApp API are optional; each tenant connects its own provider and pays for it. Only a connected tenant gets automatic sends and booking-link codes. An automatic-message switch cannot be turned on until a provider is connected ("This needs an SMS or WhatsApp connection. Set it up in Settings, Messaging, then turn this on."). Email to visitors is off. |
| 12 | **Booking links** work without a one-time code, protected by always-on spam guards; each link has an on/off switch; the code is optional and needs a connection. |
| 13 | **Bracket fill forecast** is automatic (median capacity minus usual late start; bookings × show-up rate spread by arrival drift; walk-in history; carry-over; live today), explains itself on tap, has a report of expected against actual arrivals per hour (D-0325), never blocks, and has no tenant-set per-bracket numbers. Accuracy is the priority. |
| 14 | **Occupancy and bracket colours are fixed**: green, blue, amber, red, black at 100% and above. |
| 15 | **Wait-gap prompt** in minutes (default 30), says how many to offer from the back of the queue, re-shows after 15 min. |
| 16 | **Overrun check** at the desk before the token prints and during the shift; only providers who can finish within their own limit are offered, else a one-tap booking for the next shift. The overrun limit is a field on each shift (default 15 min). |
| 17 | **Only the front desk issues walk-in tokens.** |
| 18 | **The customisation list in `05-settings-registry.md` is final.** Changed by D-0252: the list is open, and each new switch needs one decision-log line on why. |
| 19 | **QuDesk never bills, never takes payments and never stores what happened inside a service.** |
| 20 | **Platform standards** in `07-platform-standards.md` override any other file when they conflict. |

## 3. Builder's calls already made

| Question | Answer built | Why |
| --- | --- | --- |
| What does QuDesk sell on? | Journey data (onward-visits report) and staff discipline seen remotely; the TV is the commodity | Matches buyers who manage remotely |
| Visitors who come only for a pipeline | P-series tokens at the pipeline entry counter | Makes pipeline-only traffic measurable on its own |
| Do companions stay seated when the visitor is called? | No: the whole headcount leaves the hall count at In service, and returns with a returning entry | Companions usually go to the counter with the visitor; simplest rule |
| Meaning of "buffer between booking and check-in" | The same-day buffer B (#34), default 30 min | Stops walk-ins being logged as bookings |
| Walked-out visits | Their own report, kept out of timing averages | A visitor who waited and left is the costliest event of the day |
| Printer | Any 80 mm thermal printer with a driver; Chrome kiosk printing on counter PCs | No local helper app to maintain |
| TV hardware | The web display page in any browser, plus a thin Android TV wrapper APK | One display code base |
| Voice | Neural text-to-speech clips generated once and checked by a native speaker; uploadable replacements | Numbers from clips are reliable; live speech is not |
| Pricing | Plans are data: a price per branch per month with included users, counters and displays. Visitor messages are paid by the tenant directly to their provider. No prices hard-coded | Owner had not fixed numbers |
| Billing tenants | QuDesk never takes money. The Product Admin Console shows each organisation's plan, terms and use, and payments received are written down there (D-0368, D-0369) | Keeps the build on the product |
| Tenant sign-up | Platform-run onboarding, no public self sign-up | Matches the platform standards |
| Pressure alert threshold | A provider holding more than 50% of a red or black hall's waiting tokens | Not in the customisation list, so fixed |
| Quiet hours | 9 PM to 8 AM, fixed | Not in the customisation list, so fixed |
| Visitor languages | English and Malayalam ship; more languages are data | First market is Kerala, India |
| Pipeline entry counters | Any staffed counter type may be an entry counter | Lets service counters and front desks send jobs in without a separate counter |
| SMS provider | Builder picks one DLT-compliant Indian provider and logs the choice | Only one adapter implementation is allowed |

### 3.1 How to make a new builder's call

When the context files are silent or contradict each other:

1. Apply the principles in `01-product-overview.md` section 6, in order.
2. Prefer the option that is replicable across branches, works with no manager on site, and can be written as a one-page SOP.
3. Prefer fixed behaviour over a new setting.
4. Prefer the option that keeps the parked items cheap (section 4).
5. Write a row in `docs/decision-log.md` (number, date, decision, "builder", why, what was rejected) before merging.
6. Mention it in that phase's `docs/progress.md` note.

Do not stop the build to wait for an answer. What waits for the owner is in the approval rule in `CLAUDE.md` (D-0248); accounts and legal sign-off are also theirs.

## 4. Parked items, and the rule this build follows to keep each cheap

| Parked item | What it is | Rule this build must follow now |
| --- | --- | --- |
| Pooled service | One queue served by many counters ("Token 23, go to Counter 4") | Queue and counter are separate records; `queue_counters` lists the counters that serve a queue, even though it always holds one now |
| Pipeline hands off to a queue | A pipeline's done stage sends the visit into another queue | `pipelines.on_done_queue_id` exists and is always null now |
| Self-service kiosk | A front desk the visitor operates: mobile, check in, print | Check-in is a server action any device role can call, never logic inside the front desk screen; a kiosk becomes a device role like the TV |
| Fixed time slots | Bookings for an exact slot, called in slot order | Queue order is a sortable key, never position numbers; bookings can carry an optional slot start later; slot capacity would sit beside the shift caps |
| Multi-day jobs | A pipeline order that stays open across business days | Orders reference the visit by id and carry their own timestamps; the day-end sweep closes visits, not orders' history |
| Per-visit feedback QR | A one-tap rating tied to the provider and visit | Reuse the `short_links` redirect built for the print QR |
| Visitor self-cancel via link | Cancel or reschedule from the booking link | Needs a verified one-time code, so only for tenants with SMS or WhatsApp connected |
| Email to visitors | – | Off by owner decision; the adapter interface allows a channel to be added |
| More word packs and languages | Ready-made word sets per industry; more visitor languages | Labels, templates and voice clips are data; no code change needed |

## 5. Glossary

| Word | Meaning |
| --- | --- |
| Organisation (entity) | One paying customer business |
| Location (branch) | One site of an organisation, with its own day and token sequence. Tenants pick the display word |
| Hall | A waiting area with a seat count |
| Counter | A place where staff act; one of four staffed types |
| Front desk | Counter type that books, checks in, issues walk-ins and checks out |
| Service counter | Counter type that serves one queue, one provider at a time, driven by Call Next |
| Touchpoint | Counter type that logs a visit by tapping a token; no queue |
| Pipeline | A straight line of 2 to 5 stages a job moves through while the visitor waits for Ready; also the counter type that works it |
| Display | A paired TV bound to counters that shows and speaks calls |
| Provider | The person who serves at a service counter |
| Person | A visitor; many persons can share one mobile number (a household) |
| Contact | One mobile number in the register |
| Shift | A provider's block of time at one service counter on one date, carrying caps |
| Shift pattern | A weekly template that generates shifts |
| Cap | A limit on pre-book, walk-in or online bookings per shift; hard (refuses) or soft (asks a reason) |
| Bracket | A 30-minute preferred arrival time inside a shift; a preference, never a slot |
| Bracket fill | The forecast of how full a bracket will be, as a fixed colour |
| Booking | A reservation on a shift, with a reference and no token |
| Booking link | A public page where visitors book themselves |
| Visit | One person's day at one branch, from check-in to checkout |
| Token | The visit's number for the day: main series, D-series (direct) or P-series (pipeline only) |
| Queue entry | A visit's place in one queue |
| Queue operator | A front desk user with call permission for one or more halls |
| Grace window | The 3 minutes after a call during which Call Again is the big button |
| Recall | Calling the same token again |
| Move back | After N recalls, the token moves K places back |
| Missed | After M move-back cycles; callable only by number |
| Returning | A served visitor coming back to a provider after a touchpoint or pipeline |
| Transfer | Moving a waiting visitor to another provider; the token number stays |
| Last-visit guard | The 5-second warning before a transfer when the visitor's history suggests a problem |
| Wait-gap prompt | The suggestion to move visitors when one provider's projected wait is much longer than another's |
| Overrun | Finishing past shift end plus the shift's overrun limit |
| Onward visits (capture) | Visits that reached a touchpoint or pipeline after a provider served them |
| Occupancy | Waiting headcount in a hall ÷ seats |
| Event | One append-only row recording one action |
| Projection | A cached current state rebuilt from events |
| Word pack | A named set of label values |
| Label override | A tenant's own word for a label key, at organisation or branch level |
| wa.me link | A free WhatsApp link a staff member taps to open a pre-filled chat; no API needed |
| Outbox | The queue of automatic messages waiting to be sent |
