# QuDesk: product overview

This file says what QuDesk is, who uses it, what the buyer pays for, what is in and out of scope, and the principles that settle any design question. Read it first. The other context files are the detailed reference.

## 1. What QuDesk is

QuDesk is software a business rents by the month to run the flow of visitors through a walk-in branch. It covers:

- booking (at the desk and through public booking links),
- check-in and walk-ins,
- token numbers,
- calling visitors to a counter (with a TV and voice),
- extra stops after the main service (touchpoints),
- multi-stage jobs the visitor waits on, ending in pickup (pipelines),
- checkout.

It measures how long every step takes and where every visitor goes next. It is sold as multi-tenant SaaS: one platform, many organisations, each with one or more branches.

QuDesk is **horizontal**. It is built for any business that moves people (or the jobs they bring) through sequential stages at a physical site: bank branches, government offices, telecom and utility service centres, car service centres, salons, passport and visa centres, retail service and returns desks, and similar walk-in operations. No industry is built into the code. Each tenant names things in its own words (see `02-core-model-and-labels.md`).

## 2. The problem it solves

Walk-in operations share the same pains whatever the industry:

1. **The owner cannot see the floor.** Owners of multi-branch businesses manage remotely from reports and CCTV. They cannot tell who waited too long, which staff member cut corners, or where visitors went after the main service.
2. **Rushes are invisible until they happen.** The desk books people into half-hours that are already going to be packed, and only finds out when the waiting area overflows.
3. **Providers overrun and queues drift apart.** One counter has 10 people waiting while the next has 1, and nobody moves anyone until people complain.
4. **Onward revenue is not measured.** After the main service, a visitor may (or may not) go on to a second counter, an add-on service or a collection point. Whether they do is the difference between a profitable and an unprofitable branch, and it is rarely measured.
5. **Generic token apps only print numbers.** They give a TV and a ticket, which every buyer expects, but no journey data and no staff accountability.

## 3. What the buyer pays for

In priority order. The TV display and calling are expected by every buyer, so they must be done well, but they are not the selling point.

1. **Journey data.** Where each provider's visitors go next: what share of each provider's visitors reach each touchpoint and pipeline at the branch. This is the onward-visits (capture) report, the single most valuable screen in the product.
2. **Staff discipline seen remotely.** Who books without a mobile number, who overrides limits, who undoes actions, who calls out of order, who ignores warnings. The data discipline report lets an owner see corner-cutting without being on site.
3. **A calmer day.** The booking desk sees how crowded each half hour will be (bracket fill forecast), the queue operator is prompted before a provider overruns or before queues drift apart, and the waiting area TV shows who is next.

## 4. Users

| User | Where they work | What they do in QuDesk |
| --- | --- | --- |
| Front desk | The reception counter | Books, checks in, issues walk-in tokens, checks out, reprints |
| Queue operator | Reception or a waiting-area desk | Everything the front desk does, plus calling, recalls, transfers and returning labels |
| Provider | Their own service counter | Calls the next visitor, issues direct tokens, messages the queue operators |
| Touchpoint staff | A touchpoint counter | Taps a token to log the visit, reprints, books future tokens |
| Pipeline staff (entry and stage) | Pipeline counters | Send jobs into a pipeline, move them through stages, mark ready, print pickup slips |
| Branch manager | Anywhere | Shifts, limits, settings and reports for their branch |
| Organisation owner (org super-admin) | Usually remote | Everything; mostly reads reports |
| Visitor | Waiting area, phone | Watches the TV, holds a printed token, receives wa.me or automatic messages, books through a booking link |
| Platform operator (tier 0) | Platform console | Onboards organisations, suspends, sets plans, gives audited support |

"Provider" is the neutral word for the person who serves at a service counter. A tenant may call them an advisor, a teller, an officer, a stylist, an agent or anything else.

## 5. Scope

### 5.1 In this build (everything ships together)

Everything described in the context files ships before the first paying tenant goes live. There is **one build**. The phases in `08-build-phases.md` are the order of construction and testing only; none of them is a release to customers.

### 5.2 Never in scope

QuDesk does not:

- take payments, produce bills or invoices for visitors;
- keep service records or record what happened inside a service;
- store anything about a visitor beyond a name and a mobile number.

It records only **where** and **when**.

### 5.3 Parked (not built now, kept cheap to add later)

These are not built in this build. `10-decisions-and-glossary.md` lists the rule the build must follow now so each stays cheap to add.

- Pooled service (one queue served by several counters: "Token 23, go to Counter 4").
- A pipeline handing its finished jobs into a queue.
- A self-service kiosk.
- Fixed appointment time slots.
- Multi-day jobs (a job that stays open across business days).
- Per-visit feedback QR codes.
- Visitor self-cancel or reschedule through a link.
- Email to visitors (email is only for staff sign-in and staff notifications).

## 6. Principles that override convenience

When a design choice is unclear, these decide it, in this order.

1. **Security first.** A feature that cannot be built securely is not built. Tenant isolation is enforced by the database, not only by app code.
2. **The event log is the product.** Every action is one append-only event row. Every timing, report and queue position is derived from events. Nothing is updated in place or deleted in the log. Undo writes a reversal event.
3. **A horizontal engine.** The engine knows five counter types, not departments or industries. A bank, a government office or a salon must need zero code changes.
4. **Words are data.** Code uses fixed neutral keys. Everything a person reads comes from labels the tenant can change.
5. **Simple at the counter.** One big action per screen. The dangerous click (skipping someone) is never the big button. A front-desk employee on about ₹20,000 a month must be able to follow every screen from a one-page SOP.
6. **The owner is not on site.** Every operational signal must be readable remotely: reports, live views, alerts. Nothing depends on a manager walking the floor.
7. **Medians lead.** Service times contain walking, phone calls and forgotten clicks. Use the median for estimates and prompts; show the mean only beside it.
8. **Never block the desk on a forecast.** Forecasts, prompts and colours advise. Only hard caps, which the tenant sets on a shift, refuse an action.
9. **Fixed where a setting adds nothing.** `05-settings-registry.md` lists every setting. Anything not listed there is fixed behaviour. Do not add switches that are not listed.
10. **Free channels by default.** wa.me links and printing work for every tenant. Paid automatic messaging (SMS, WhatsApp API) works only when the tenant connects its own provider account.
11. **Privacy by default.** TVs show token numbers only. Phones are masked unless the role may see them. Audit rows refer to people by id only, never by name or phone.
12. **Replicable by default.** Every process must work identically at branch 1 and branch 50, with no founder or manager on site.

## 7. Success criteria for the build

The build is successful when:

1. A new organisation in a new industry can be onboarded, rename every visible word, set up a branch and run a full day with **no code change**.
2. Every figure in every report can be recomputed by hand from the event log of the demo worked day (`09-demo-tenant-and-worked-day.md`).
3. Organisation A can never read or write a row of organisation B, proven by generated tests over every table and every role.
4. An action at one counter reaches every affected screen and the TV in under 2 seconds; check-in to printed token takes under 3 seconds.
5. The front desk keeps issuing tokens through a short internet outage.
6. An owner can read the day (visits, waits, service times, onward visits, walked out, discipline flags) on a phone, remotely, without asking anyone.
