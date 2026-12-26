# QuDesk: roles, permissions, screens and reports

Each user holds one role; the role says **what** they may do, and their counter and hall assignments say **where**. Because the platform standards allow one role per user, "front desk with queue control" is its own role rather than an add-on. In a small branch the front desk person is also the queue operator, so that combined role will be the common one.

## 1. Template roles

Organisations copy a template and rename or adjust its permissions. Tier 1 cannot be copied or changed. Role names shown to the tenant use the tenant's location word ("Branch manager", "Store manager").

| Role (template key) | Tier | What it can do | Usual counter |
| --- | --- | --- | --- |
| Org super-admin (`org_admin`) | 1 | Everything in the organisation, all branches, audit log | None |
| Branch manager (`branch_manager`) | 2 | Settings, shifts, caps, users, displays, words and reports for assigned branches; corrections after the undo window | None |
| Front desk (`front_desk`) | 2 | Book, check in, walk-in, checkout, reprint, tags | Front desk |
| Front desk with queue control (`front_desk_queue`) | 2 | Front desk, plus call, recall, move back, missed list, transfer, returning label, prompts, for their halls | Front desk or hall desk |
| Provider (`provider`) | 2 | Own counter only: Call Next, Call Again, move back, direct token, tags, message operators, own stats | Their service counter |
| Touchpoint staff (`touchpoint`) | 2 | Tap a token, reprint (if the counter allows), book a future token (if the counter allows) | Touchpoint counters |
| Pipeline entry (`pipeline_entry`) | 2 | Find a token, create an order, issue a P-series token | Pipeline entry counter |
| Pipeline stage (`pipeline_stage`) | 2 | Advance stages (Start, Ready), Collected, reprint the pickup slip | Pipeline stage counter |
| Viewer (`viewer`) | 2 | Reports and live view, read-only, no names or phones | None |
| Product Admin | 0 | Onboarding, suspension, plans, terms, payments, support view (audited) | Product Admin Console, on its own address (D-0363) |

## 2. Permission catalogue (static in code)

> **Changed by D-0157 (LBIT v6 §8, 2026-12-11).** Settings screens now have their own keys,
> `<thing>.view`, `<thing>.manage` (create and edit) and `<thing>.delete`, listed per screen in
> `lib/settings/screens.ts`. `settings.view`, `settings.manage`, `labels.manage`, `users.create`,
> `users.edit` and `users.deactivate` are retired; existing roles were converted key for key.
> The list below is the original; `lib/permissions/catalogue.ts` is the live catalogue.

```
bookings.view  bookings.create  bookings.edit  bookings.cancel  bookings.no_mobile
visits.view  visits.create (check-in)  visits.walk_in  visits.checkout  visits.reprint
calls.create (Call Next on own counter)
calls.manage (call any token in own halls, recall, move back, missed)
calls.out_of_order
transfers.create  returning.create  direct_tokens.create
touches.create
orders.create  orders.advance  orders.otc_token
tags.assign  tags.manage
caps.override (soft-block reasons)
events.correct (after the undo window)
contacts.view (names)  contacts.phone_full (full mobile; without it the last 4 digits)
contacts.manage (merge, edit, data requests)
shifts.manage  counters.manage  halls.manage  pipelines.manage  displays.manage
users.manage  roles.manage  settings.manage  labels.manage
booking_links.manage  messaging.manage
live.view  reports.view  reports.export  audit.view  audit.export  privacy.manage
```

- The org super-admin holds every permission by definition; its permissions are not stored as rows and are bypassed at the check layer.
- Each role also says **where** it applies (D-0109): only the user's own locations (the default) or every location, including ones added later. Only someone who already sees every location can create, edit or hand out an every-location role.
- Reports are permitted one by one (D-0151, LBIT v4.1 §6.1): `reports.<report>.view` and `reports.<report>.export` for each of the 16 reports, and `reports.all` for every report including ones added later. `reports.view` opens Today; `reports.export` above is replaced by the per-report export keys.
- Permissions that need another to be useful (for example `bookings.create` needs `bookings.view`) are saved together; the list is `PERMISSION_NEEDS` in `lib/permissions/groups.ts`.
- A user's landing page is any page their role can open, down to one report, one Settings section or one counter or hall desk (D-0110). The database refuses any other page, and clears a landing page a role or location change makes impossible.
- Each server action names the permission it needs, and the database function checks it again.
- Standard verbs: `.view .create .edit .delete .approve .export .manage`.

## 3. Access matrix

✓ = yes, own = own counter only, halls = halls they operate, – = no.

| Capability | Front desk | Front desk + queue | Provider | Touchpoint | Pipeline entry | Pipeline stage | Branch manager | Viewer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Book a token | ✓ | ✓ | – | counter option | – | – | ✓ | – |
| Check in, walk-in | ✓ | ✓ | – | – | – | – | ✓ | – |
| Call Next, Call Again | – | halls | own | – | – | – | ✓ | – |
| Call out of order | – | halls | per user (#58) | – | – | – | ✓ | – |
| Transfer, returning | – | halls | – | – | – | – | ✓ | – |
| Direct token | – | – | own | – | – | – | ✓ | – |
| Tap a token | – | – | – | own | – | – | ✓ | – |
| Create or advance a pipeline order | – | – | – | – | own | own | ✓ | – |
| Issue P-series token | – | – | – | – | own | – | ✓ | – |
| See names | ✓ | ✓ | own queue | ✓ | ✓ | ✓ | ✓ | – |
| See the full mobile | ✓ | ✓ | – | last 4 | last 4 | last 4 | ✓ | – |
| Checkout, reprint | ✓ | ✓ | – | reprint if allowed | – | slip | ✓ | – |
| Hall occupancy | ✓ | ✓ | if on (#16) | – | – | – | ✓ | ✓ |
| Reports | – | – | own stats | – | – | – | ✓ | ✓ (no names) |
| Settings | – | – | – | – | – | – | branch | – |

CI tests prove each template role can call exactly the actions in its row (`07-platform-standards.md`).

## 4. Screens

| Screen | Who | What it shows | The one big action |
| --- | --- | --- | --- |
| Front desk | Front desk (+ queue) | Tabs, search, Book Token, walk-in, token screen, live strip, provider messages | Check in |
| Hall desk | Front desk + queue | Each provider's queue in its halls as columns, the wait-gap and overrun prompts, missed list, occupancy seat map | Call for a provider, or Move |
| Provider | Provider | Current token, the state-driven big button, side panel, stats strip, overrun banner, pressure alert, message operators | Call Next / Call Again / Move back and call next / Finish |
| Bookings from a list | Whoever may book | Upload a sheet, the rows with a mistake and why, the consent question, then one WhatsApp button per booked visitor | Confirm {n} bookings |
| Touchpoint | Touchpoint staff | An always-focused search box over today's checked-in tokens; today's taps at this counter | Tap (Enter) |
| Pipeline entry | Pipeline entry | Search, the visit trail and last visits (if allowed), today's orders | Send to {pipeline} |
| Pipeline stage | Pipeline stage | Orders first in, first out, stopwatch, Ready list with Collected | Start / Move to {next stage} / Ready |
| Display (TV) | Device | Layout, voice | None |
| Live view | Manager, owner, viewer | Every hall's occupancy, each provider's queue length, median, projected finish, prompts raised today | None (read-only) |
| Reports | Manager, owner, viewer | Section 5 | Export |
| Settings | Manager, owner | Location, halls, counters, pipelines, users, roles, providers, shifts, displays, words, booking links, messaging, prints, tags, privacy, audit | Save |
| Booking link (public) | Visitor | Booking flow | Confirm |
| Product Admin Console | Tier 0 | Organisations, one organisation, add, plans, console activity, my sign-in (D-0363 to D-0374) | None |

**Every screen:**

- refreshes live (realtime plus a 20-second safety re-read);
- shows the branch clock;
- has the Refresh button;
- works on a 1366 x 768 counter PC and on a 10-inch tablet.

The provider screen and the touchpoint screen must also work on a phone held in one hand.

**Counter UX rules**

- One big centred action per screen. Secondary actions are smaller and placed to the side.
- The dangerous click (skip, move back, missed) is never the big button by default.
- Every state change shows a 60-second Undo to the person who made it.
- Keyboard-first where staff type: search fields auto-focus; Enter performs the big action.
- No modal asks "Are you sure?" for normal actions; Undo replaces confirmation. Only irreversible admin actions (data removal, unpairing, role changes) confirm.
- Every screen must be explainable on a one-page SOP for a front-desk employee.

## 5. Reports

Every report is a query over the event log, filterable by branch, provider, counter, user, date range, weekday and hour. A filter that a report has no figures for is not offered, and the database refuses it (D-0322). The first two carry most of the business value.

| # | Report | Question it answers | Main figures |
| --- | --- | --- | --- |
| 1 | Onward visits (capture) | Of each provider's visitors, what share reach each touchpoint and pipeline, or any combination? | Per provider: visits served, % reaching each touchpoint and pipeline, % reaching any, trend vs previous period |
| 2 | Data discipline (the remote-owner report) | Who cuts corners? | Per user: no-mobile bookings, soft-block overrides, undos, out-of-order calls, guard overrides, corrections, same-day bookings refused by the buffer |
| 3 | Booking mix | How do people arrive? | Pre-book vs walk-in vs direct vs booking link vs P-series, count and %, per provider and day |
| 4 | Booking lead time | How far ahead do people book? | Distribution in days and hours |
| 5 | Arrival against the shift | Do booked visitors come while their provider is there? | Before, during and after the shift, share during it; minutes from its start, median and mean (D-0325) |
| 6 | Service time | How long does each provider take? | Median and mean per provider, per day, per weekday; today vs 30 days; vs target |
| 7 | Wait time | How long do people wait? | Check-in to first call, per provider and hour; median and 90th percentile |
| 8 | Turnaround | How long is the whole visit? | Check-in to checkout per visit |
| 9 | Pipeline stages | How fast is each pipeline? | Order to start, start to ready, total; fastest, slowest, busiest hour; ready to collected where tapped |
| 10 | Lost visits | Who did we lose? | No-shows, declined another provider, missed, walked out, per provider and day |
| 11 | Bookings by source | Which channel brings people? | Bookings and show-ups per counter, user and booking-link label; how often each branch's printed code was scanned (D-0326) |
| 12 | Peak heat map | When is it busy? | Check-ins by weekday x hour |
| 13 | Transfers | Are transfers working, and is the guard ignored? | Transfers per provider (from and to), prompt offers and acceptances, guard warnings overridden, by user |
| 14 | Display uptime | Are the TVs alive? | Offline minutes per TV per day |
| 15 | Expected against actual arrivals | How far can the forecast be trusted? | Check-ins expected and check-ins that came, per hour; the average difference per provider, by day or hour (D-0325) |
| 16 | Walked out | Who left without being served? | Count, for how many the wait is known, wait before leaving, provider, hour |

### 5.1 Metric rules

- **Service time** = from the last call of a token to Finish, or to the next call on that counter. When a checkout or the nightly close ends the service, its length is a guess and low-confidence (D-0300). Low-confidence and undone services are excluded.
- **Medians lead, means follow.** One forgotten click at lunch turns a 12-minute mean into 25 minutes; the median barely moves. Every time figure shows the median first.
- **Exclusions from averages:** services under 30 seconds, services over 4 times the provider's usual time, low-confidence services, incomplete visits and Missed tokens. So the wait of somebody who was called, did not come and was never served is in no average; a visit that is still open counts until then (D-0331). The usual time is the median of the 30 days before that day once they hold 30 services, and the target until then. Reports and live screens leave out the same services (D-0306).
- **Typical time** is what every estimate, projected finish and prompt uses: today's median once 5 services count today, else the median of the last 30 days once 30 services count, else the target. A screen that shows it says which of the three it is.
- **Lost** (D-0331). A visit is lost once, for the provider it was last waiting for, and only when nobody served it that day: missed, or walked out. Somebody served by one provider who then leaves before the next is not lost. A visitor who was checked in without internet, and whose check-in came after the day, or after the shift without ever being called, is a visit but not lost (D-0348).
- **Wait before leaving** is known when the desk checks the visitor out. A visitor who left without a word is found by the nightly close; nobody knows when they went, so they are counted without a time.
- **Wait** runs from check-in, return or transfer-in to the first call at that counter.
- **Onward-visit credit.** A touchpoint tap or pipeline order counts toward the provider the visitor is with, counted from the moment of the call, or else the last one who served them before it, once per counter per visit (D-0302). Taps before any call are counted as "before service", not credited.
- **Counting once** (D-0321). A visit counts once for each provider who served it, and once for the branch. A service is in one row of report 6: counted, or "Left out". A stop reached both before and after a service counts for the service. One press of Undo or Correct is one flag, however many records it reverses. A suggestion on a screen counts once however often it was shown, and as followed when somebody acted on it.
- **Hour** in a filter or split: that of the check-in for reports 1, 3, 8 and 12, of joining the queue for waits and walk-outs, of the end of the service for report 6 (when it ended, not when the nightly close wrote it down), and of the start of the shift for bookings. The weekday is that of the business day, so 12:30 AM on Friday's business day is Friday.
- **One rule for old and new days** (D-0320). Stored days carry the number of the rule they were counted by. Only days counted by today's rule are shown from storage; any other day is counted from its events on the spot, until the job has stored it again.
- **Corrections** (D-0324). Whatever changes a day in the past puts that day in line to be counted again, however old it is. The page says "Updating" until that is done, normally within a few minutes.
- "Faster on a particular day" is the weekday split of report 6, not a separate report.
- **Periods:** today, 7 days, 4 weeks, 3 months, or a custom range up to 370 days. A named period counts back from each branch's own business day. Weeks start on Monday.
- **Exports:** CSV of any report table. Exports never include mobile numbers. Each export is audited.
- **Owner summary.** A one-page Today view under Reports shows visits, median wait, median service per provider, hall peak occupancy, walked out, and the top 3 discipline flags. It is built for a phone screen, because the owner reads it remotely. A provider is one line however many shifts they have, beside the shift that is running, or else the next one.
- **Speed.** Report figures are computed from events. If a long-range report is slow, add nightly identity-free daily aggregate tables, which also keep history after a person's identity is removed.
- **Branch comparison.** Every report can be grouped by branch, because keys are neutral and identical across branches. The owner compares branch against branch on the same metric definitions.
