# Feature ledger

Every promise made for QuDesk, one row each: where it came from, its true state, the proof and the milestone that finishes it. This list decides whether something is done. `docs/progress.md` is history.

Checked against the code at commit `2167a75` on 26 December 2026, starting from the full audit of the same commit. All four checks passed on that commit: [test run](https://github.com/lightblueitsolutions/qudesk/actions/runs/49138513292).

The counts below are those of `release/m11`, with rows 241 to 243, 261 to 263, 281 to 287, 321 to 326, 361 to 363, 381, 382, 401 to 403 and 421 to 424 added by the finish plan.

| State | Count | Meaning |
| --- | --- | --- |
| BUILT | 192 | Works from start to end in the tests and the code. Every one is walked again in M15. |
| HALF BUILT | 5 | In the product, and a milestone still completes or changes it. |
| SCREEN ONLY | 0 | A screen with nothing behind it. |
| BACKEND ONLY | 0 | Built inside, but people cannot use it yet. |
| NOT BUILT | 16 | Does not exist yet. A milestone builds it, unless it is parked or left out. |
| SAFETY | 57 | About sign-in, permissions, privacy or keeping the product running. All such rows carry this one mark, finished or not. Their true state and proof are in the private copy of this list. |
| DROPPED | 3 | The owner decided against it. |
| **Total** | **273** | |

**How to read it**

- **Proof** names the test or the file. `db:` is `supabase/tests/<name>.test.ts`, `browser:` is `tests/e2e/<name>.spec.ts`, `unit:` is `lib/<name>.test.ts`. A plain path is code or a document without a test of its own. "Not proven" means there is nothing to show yet. On a HALF BUILT row the proof covers only the part that works.
- **Milestone** is M1 to M16 of the finish plan; two milestones mean both work on it. SAFETY rows of the first three say "M1 to M3". A built feature shows M15, where it is tested again, or an earlier milestone that improves it. "Parked", "Left out" and "Dropped" are decisions, not work.
- **This repository is public.** A SAFETY row never says here what is finished and what is not. Whoever works on one reads the private copy (`feature-ledger-private.md`, in the project's private files) first.
- Numbers never change. New promises get the next number. The change that alters a feature also updates its row.

| Milestone | Name |
| --- | --- |
| M1 | First safety steps |
| M2 | Safety net: backup, restore, alarms |
| M3 | Accounts and permissions |
| M4 | Calling, queue and day end |
| M5 | True reports |
| M6 | Privacy and working without internet |
| M7 | Product Admin Console |
| M8 | Booking and the public link |
| M9 | Automatic messages |
| M10 | AI connection |
| M11 | Remaining rules of the standard, demo and tidy-up |
| M12 | TV, voice and paper |
| M13 | Frozen prototype, then the final screens |
| M14 | The standard checked again |
| M15 | Prove it |
| M16 | First real branch and handover |

## The list

### Branch setup

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | New company set-up (organisation, first branch, Super Admin, plan) | Spec 07, D-0096 | BUILT | db: `console-companies`, browser: `console` | M7 | The first plan is made on the way (D-0370). |
| 2 | First sign-in set-up wizard, 3 steps | D-0148, D-0468 | BUILT | db: `setup-wizard`, db: `organisation-fields`, browser: `organisation` | M11 | The Super Admin can switch it off and on. |
| 3 | Branch record: name, short name, local name, ID, address, phone, email, head | Spec 07, D-0126, D-0291 | BUILT | db: `v41-profile`, db: `location-inactive` | M15 |  |
| 4 | Branch logo for TV and prints | D-0102, D-0126 | BUILT | db: `displays`, `components/settings/location-logo.tsx` | M15 |  |
| 5 | Different time zone, currency and formats per branch | Spec 02, D-0014 | BUILT | db: `v41-profile`, db: `organisation-settings`, unit: `time/clock` | M8 | M8 removes a second Country box that does nothing. |
| 6 | Choose the word for "location" | Spec 07, D-0205 | BUILT | db: `organisation-settings`, unit: `settings/location-words` | M15 |  |
| 7 | Rename every business word (Terminology) | Spec 02 | BUILT | db: `labels-settings`, browser: `relabelled-organisation` | M13 | M13 corrects a few grammar faults. |
| 8 | Mark a branch or list item inactive instead of deleting | D-0147, D-0195 | BUILT | db: `mark-inactive`, db: `location-inactive` | M15 |  |
| 9 | Closed dates | Spec 05, D-0460 | BUILT | db: `holidays`, db: `shifts` | M11 | Part of the holiday list now. |
| 10 | Several branches, one shared visitor register | Spec 10 §2 | SAFETY | Private list | M1 to M3 |  |
| 11 | One set-up page for counters, waiting areas and pipelines | Chat 8 Dec | NOT BUILT | Not proven | M13 | One page for counters, waiting areas and pipelines. |

### Halls (waiting areas)

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 12 | Waiting areas with names and seats | Spec 05 #7, #15 | BUILT | db: `branch-structure` | M15 |  |
| 13 | "Multiple waiting areas" switch | Spec 05 #9, D-0386 | BUILT | unit: `settings/registry` | M15 | The switch is gone: more than one waiting area is always possible. |
| 14 | How full a waiting area is, with fixed colours | Spec 05 #18, #19 | BUILT | db: `typical-time`, `components/calling/seat-map.tsx` | M15 | One count on every screen (D-0308). |
| 15 | Show occupancy to providers | Spec 05 #16 | BUILT | `lib/calling/data.ts` | M15 |  |
| 16 | Warning when one provider fills a crowded area | Spec 10 | BUILT | `components/calling/provider-screen.tsx`, unit: `derivations/calling` | M15 |  |
| 17 | Queue operator desk, named after the waiting area | D-0111 | BUILT | db: `calling`, browser: `nav-per-role` | M15 |  |
| 18 | Which operators run which areas | Spec 05 #10, D-0111 | SAFETY | Private list | M1 to M3 |  |
| 19 | One front desk running several waiting areas | D-0139 | BUILT | db: `front-desk-halls` | M15 |  |
| 20 | Counters with no waiting area | D-0108 | BUILT | db: `branch-structure` | M15 |  |

### Counters

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 21 | Five counter types, freely named | Spec 02 | BUILT | db: `branch-structure`, db: `onward` | M15 |  |
| 22 | Assign staff to counters | Spec 05 #24 | SAFETY | Private list | M1 to M3 |  |
| 23 | Who may call: provider, operator or both | Spec 05 #26 | BUILT | db: `calling` | M15 |  |
| 24 | Printing options per counter (auto print, reprint) | Spec 05 #48 | BUILT | `app/print/token/[visitId]/page.tsx`, `lib/settings/registry.ts` | M15 |  |
| 25 | Which touchpoint may book | Spec 05 #32, D-0385 | BUILT | db: `token-digits`, db: `booking`, browser: `booking-list` | M15 | A switch on the form of the touchpoint; the database refuses too. |
| 26 | Counter picker for staff with several counters | Spec 04 | BUILT | db: `branch-structure`, `components/counter/counter-picker.tsx` | M15 |  |

### Queues

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 27 | One queue per service counter, ordered by arrival | Spec 02 | BUILT | db: `calling`, db: `branch-structure` | M15 |  |
| 28 | Call next, call again, 3-minute grace | Spec 03 §6 | BUILT | db: `finish-and-credit`, db: `busy-branch`, browser: `walk-in-and-call` | M15 | Finish, one locking order, and a button that knows whom it showed (D-0300, D-0303, D-0304). |
| 29 | Move back, then missed, with adjustable counts | Spec 05 #28 to #30 | BUILT | db: `calling`, unit: `derivations/calling` | M15 |  |
| 30 | Returning visitor placed near the front | Spec 05 #35 | BUILT | db: `calling` | M15 |  |
| 31 | Call out of order, by permission | Spec 05 #58, D-0475 | BUILT | db: `calling`, browser: `record-settings` | M15 |  |
| 32 | Transfer to another provider | Spec 03 §7 | BUILT | db: `calling` | M15 |  |
| 33 | Prompt when waits are uneven | Spec 05 #36 | BUILT | db: `calling`, unit: `derivations/calling` | M15 |  |
| 34 | Prompt when a provider will overrun | Spec 05 #37, #38 | BUILT | db: `typical-time`, db: `arrival`, unit: `derivations/calling` | M15 | Uses the one typical time (D-0306); no false overruns (D-0307). |
| 35 | Warning when changing a visitor's usual provider | Spec 05 #39 to #41 | BUILT | db: `calling` | M15 |  |
| 36 | Provider sends a message to operators | Spec 05 #21 | BUILT | db: `calling` | M15 |  |
| 37 | Undo within 60 seconds | Spec 03 | BUILT | db: `calling`, db: `arrival`, db: `onward` | M15 |  |
| 38 | Served, or walked out, recorded correctly | Spec 02, 03 | BUILT | db: `finish-and-credit`, db: `day-end`, db: `reports` | M4 | Finish, checkout and the nightly close follow one rule (D-0300, D-0309). |

### Providers and shifts

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 39 | Provider list with prefix, target and typical time | Spec 04 | BUILT | db: `typical-time`, `components/settings/setup-sections.tsx`, `app/(app)/live/page.tsx` | M15 | Prefix and target stand in Settings; the typical time stands on the live view, Today, the counter and the hall desk, from 30 real services, and says when it is the target (D-0306). |
| 40 | Shift board, day and week, drag to move | D-0122, D-0133 | BUILT | browser: `shift-board`, unit: `shifts/board` | M15 |  |
| 41 | Named shift times per branch | D-0123 | BUILT | db: `shifts` | M15 |  |
| 42 | Weekly patterns that create shifts ahead | Spec 05 | BUILT | db: `shifts` | M15 |  |
| 43 | Copy last week | D-0033 | BUILT | db: `shifts` | M15 |  |
| 44 | Upload shifts from a sheet | Spec 05 #2 | BUILT | db: `shifts`, unit: `shifts/sheet` | M15 |  |
| 45 | Pre-book, walk-in and online limits, soft or hard | Spec 05 #12 to #14 | BUILT | db: `booking`, db: `arrival`, db: `shifts` | M15 |  |
| 46 | Shift handover between providers at one counter | Spec 02 | BUILT | db: `shift-handover`, db: `after-handover` | M15 | The running shift keeps its counter; each shift has its own line (D-0301). |
| 47 | Shifts past midnight | Spec 02 day-start | BUILT | db: `day-end`, unit: `shifts/board`, unit: `time/clock` | M4 | Up to the start of the next business day (D-0311). |

### Registration and booking

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 48 | Register with name and mobile only | Spec 10 §2 row 5 | BUILT | db: `booking` | M15 |  |
| 49 | Find a visitor by mobile; several people on one number | D-0117, D-0119 | BUILT | db: `booking`, db: `lists-not-cut`, unit: `derivations/check-in-search` | M5 | A list longer than what it shows says so (D-0328). |
| 50 | "Relation" field for people on one number | Chat 6 Dec | NOT BUILT | Not proven | Left out | The product keeps a name and a mobile only. |
| 51 | Book by shift instead of a 30-minute slot | D-0118, D-0380 | BUILT | db: `booking-by-shift`, db: `booking`, browser: `public-booking`, unit: `derivations/shift-block` | M8 | The public link too; no list or message shows a 30-minute time. |
| 52 | 30-minute arrival slots at the desk | Spec 03 | DROPPED | Decision | Dropped | Replaced by booking by shift (D-0118). |
| 53 | Booking reference | Spec 05 #4 | BUILT | db: `booking` | M15 |  |
| 54 | Book without a mobile, after 10 seconds | Spec 05 #6 | BUILT | db: `booking`, `components/booking/countdown-confirm.tsx` | M15 |  |
| 55 | Consent for messages | Spec 07 | SAFETY | Private list | M6 |  |
| 56 | Merge two records | D-0039, D-0343 | BUILT | db: `booking`, db: `privacy-everyone` | M6 |  |
| 57 | Cancel or change a booking | Spec 03 | BUILT | db: `booking` | M15 |  |
| 58 | Book many visitors from an Excel list, then send WhatsApp by click | Chat 6 Dec, D-0387 | BUILT | db: `booking-list`, unit: `booking/list`, browser: `booking-list` | M15 | Mistakes are shown with the reason; nothing is saved before Confirm. |
| 59 | Who gets the Book button | Spec 05 #1 | BUILT | unit: `permissions/matrix` | M15 | By role permission. |

### Arrival

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 60 | Check in a booked visitor | Spec 03, D-0120 | BUILT | db: `arrival`, browser: `check-in` | M15 |  |
| 61 | Walk-in token | Spec 03 | BUILT | db: `arrival`, browser: `walk-in-and-call` | M15 |  |
| 62 | Number of people with the visitor | Spec 03 | BUILT | db: `arrival` | M15 |  |
| 63 | Direct token to a pipeline (P-series) | D-0061 | BUILT | db: `onward` | M15 |  |
| 64 | Correct a mistake later, with a reason | D-0042, D-0476 | BUILT | db: `arrival`, db: `corrected-days`, db: `log-and-links`, browser: `log-and-links` | M11 | From the log on Live view, the last 50 lines of the day. The reports follow a correction of any age within minutes (D-0324). |
| 65 | Visitor declines another provider | D-0041 | BUILT | db: `arrival` | M15 |  |

### Calling and the hall screen

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 66 | Provider screen on computer, tablet and phone | Spec 04 | BUILT | browser: `walk-in-and-call`, browser: `phone-and-a11y` | M15 | The button says Finish while someone is being served. |
| 67 | Hall desk for operators | Spec 04 | BUILT | db: `calling`, `components/calling/hall-desk.tsx` | M15 |  |
| 68 | Live updates within 5 seconds | D-0164 | BUILT | browser: `speed-gate` | M2 | M2 makes the test run at every hour. |
| 69 | Current and next tokens on the hall TV | Spec 05 #22 | BUILT | db: `displays` | M15 |  |

### Touchpoints and stages (pipelines)

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 70 | Log a stop by tapping a token | Spec 03 §9 | BUILT | db: `onward` | M15 |  |
| 71 | Touchpoint books a future visit | Spec 05 #32 | BUILT | `components/onward/touchpoint-screen.tsx` | M15 |  |
| 72 | Credit to the provider who sent the visitor | Spec 04 | BUILT | db: `finish-and-credit`, db: `onward` | M15 | A stop counts from the moment of the call (D-0302). |
| 73 | Pipelines of 2 to 5 stages | Spec 02 | BUILT | db: `onward`, db: `branch-structure` | M15 |  |
| 74 | Send to pipeline, start, ready, collected | Spec 03 §10 | BUILT | db: `onward` | M15 |  |
| 75 | Stage capacity notice | Spec 03 | BUILT | `components/onward/pipeline-screen.tsx` | M15 |  |
| 76 | Trail and last visits shown at entry | Spec 05 #42, #43, D-0475 | BUILT | db: `onward`, browser: `record-settings` | M11 | The last visits were missing until M11, although this row said otherwise. |
| 77 | Pipeline ends in another queue | Spec 10, parked | NOT BUILT | Not proven | Parked | Parked on purpose (spec 10 §4). |

### Checkout

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 78 | Check out at the desk | Spec 03 §12 | BUILT | db: `finish-and-credit`, db: `onward` | M15 | Called more than 3 minutes earlier counts as served (D-0300). |
| 79 | Automatic checkout after idle hours | Spec 05 #49 | BUILT | db: `finish-and-credit`, db: `onward` | M15 | Complete only if someone served the visitor (D-0058). |
| 80 | Clear everyone at 11:59 pm, switch per branch | D-0141, D-0240 | BUILT | db: `day-end`, db: `onward`, db: `job-faults` | M4 | A shift still running then is left alone; its visitors close 2 hours after its end (D-0309). |
| 81 | Choose the closing time yourself | Chat 12 Dec | DROPPED | Decision | Dropped | The owner kept 11:59 pm. |

### Front desk

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 82 | One screen: arrivals, waiting areas, search, checkout | Spec 04, D-0048 | BUILT | db: `workspace-view`, browser: `walk-in-and-call`, browser: `small-faults` | M4 | The search icon no longer covers the text (D-0313). |
| 83 | Check in, Walk-in and Book buttons on every page | D-0120, D-0231 | BUILT | browser: `check-in` | M13 | Page titles have their space back (D-0490). |
| 84 | Tags on visits | Spec 05 #53 | BUILT | db: `onward` | M15 |  |
| 85 | Keyboard shortcuts | Spec 04, D-0471 | HALF BUILT | `components/calling/provider-screen.tsx`, db: `v41-profile`, browser: `profile` | M13 | Each person can switch the letter keys off (M11). Three keys of the spec do not exist: `/` for search, `?` for a list of the keys, Alt with a number for a workspace. |

### TV app and voice

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 86 | Pair a TV with a code, unpair, preview | D-0030 | BUILT | db: `branch-structure`, db: `displays` | M15 |  |
| 87 | Layouts: calls and next, side by side, pipeline board | D-0102, D-0103 | BUILT | db: `displays`, unit: `derivations/display` | M15 |  |
| 88 | Voice in English and Malayalam | D-0067, D-0106, D-0401 | HALF BUILT | unit: `tv/voice`, unit: `tv/phrases`, browser: `tv-screen` | M12 | Plays correctly. A native speaker has not approved the clips. |
| 89 | Upload your own voice clips | D-0068 | BUILT | db: `displays` | M15 |  |
| 90 | Announcement line, masked names, hide first stage | D-0102, spec 05 | BUILT | db: `displays` | M15 |  |
| 91 | Alert when a TV is offline | D-0069, D-0080 | BUILT | db: `staff-notices`, browser: `automatic-messages` | M9 | In the app always; by email, SMS and WhatsApp when switched on (D-0446). SMS and WhatsApp with the pretend provider only. |
| 92 | Android TV app | D-0072, D-0403 | HALF BUILT | `apps/tv-android/scripts/update-test.sh` | M12, M16 | The signed build is ready and waits for the permanent key. Not proven on a real TV. |

### Printing

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 93 | 80 mm token with your chosen layout | D-0125 | BUILT | unit: `print/token-fields`, unit: `print/fit-page`, db: `arrival` | M12 | Fits in the browser test (`prints`). Not proven on real paper. |
| 94 | Receipt head with logo, names and address | D-0126 | BUILT | `components/print/receipt-head.tsx`, db: `arrival` | M15 |  |
| 95 | Pickup slip | Spec 05 #61 to #63, D-0385, D-0400 | BUILT | unit: `print/slip-times`, unit: `print/slip-fields`, db: `token-digits`, browser: `prints`, browser: `booking-list` | M12 | Shows received, ready and the time between, and the fields that the pipeline chose. |
| 96 | QR code and bottom text on prints | Spec 05 #66, #67, D-0383, D-0482 | BUILT | db: `arrival`, db: `long-links`, browser: `booking-link` | M15 | See #193 for the scan count. |
| 97 | Silent printing at the counter | D-0044 | BUILT | unit: `print/fit-page`, browser: `prints`, `docs/sop/counter-pc-printing.md` | M12, M16 | Not proven on a real printer. |

### Messages

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 98 | WhatsApp by click (wa.me), free | Spec 10 §2 row 11 | BUILT | unit: `messaging/templates` | M15 |  |
| 99 | Automatic SMS through MSG91 | D-0074 | BUILT | db: `message-sender`, `messaging`, unit: `messaging/messaging`, browser: `automatic-messages` | M9 | Sent by itself within a minute, once, with the pretend provider (D-0440, D-0441). With a real MSG91 account: not proven, no company has one yet. |
| 100 | Automatic WhatsApp through Meta | D-0074 | BUILT | db: `message-sender`, `template-approval`, unit: `messaging/messaging` | M9 | As #99, with the approved language (D-0442). With a real Meta account: not proven. |
| 101 | "You are 3 places away" message | Spec 05 #55, #56 | BUILT | db: `messaging`, `message-sender` | M9 | As #99; dropped when it is no longer true (D-0441). |
| 102 | Message templates with preview, reset and approval | D-0204, D-0209 | BUILT | db: `template-approval`, db: `template-fields` | M15 |  |
| 103 | Delivery log | D-0156 | BUILT | db: `messaging` | M5 | Says when there are messages older than the last 100 (D-0328). |
| 104 | Visitor replies STOP | Consent text | BUILT | db: `stop-replies`, unit: `messaging/replies`, browser: `automatic-messages` | M9 | SMS and WhatsApp (D-0443). The shape of MSG91's replies is not documented, so it is not proven with a real account. |
| 105 | Email to visitors | Spec 10 | DROPPED | Decision | Dropped | Owner decision (D-0187). |

### Booking links

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 106 | Public booking page per link, on or off | Spec 05 #64, D-0380 to D-0383, D-0482 | BUILT | db: `messaging`, db: `booking-by-shift`, db: `long-links`, unit: `booking-link/view`, `booking-link/robot-check`, browser: `booking-link`, `public-booking` | M8 | Takes bookings only while the robot check has its keys (D-0256). |
| 107 | One-time code before booking | Spec 05 #65 | SAFETY | Private list | M9 |  |
| 108 | Links expire; wrong tries are limited | D-0191, D-0196 | SAFETY | Private list | M8 |  |
| 109 | Visitor cancels from the link | Spec 10, parked | NOT BUILT | Not proven | Parked | Parked on purpose (spec 10 §4). |

### Reports and live view

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 110 | Today dashboard | Spec 04 | BUILT | db: `typical-time`, db: `reports` | M13 | M13 removes repeated rows. |
| 111 | Live view | Spec 04 | BUILT | db: `typical-time`, db: `reports` | M13 | As #110. |
| 112 | Central dashboard comparing branches | D-0230 | BUILT | db: `central-dashboard`, unit: `derivations/central`, unit: `reports/central-pages` | M5 | Every branch, 50 per question to the database (D-0327). |
| 113 | Report 1 Onward visits | Spec 04 §5 | BUILT | db: `counted-day`, db: `true-reports` | M5 | Counted by hand and once more from the raw event log. |
| 114 | Report 2 Data discipline (who cuts corners) | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 115 | Report 3 Booking mix | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 116 | Report 4 Booking lead time | Spec 04 §5 | BUILT | db: `reports` | M15 | Measured to the start of the shift. |
| 117 | Report 5 Arrival against the shift | Spec 04 §5 | BUILT | db: `counted-day` | M5 | Before, during or after the shift (D-0325). |
| 118 | Report 6 Service time | Spec 04 §5 | BUILT | db: `counted-day`, db: `true-reports` | M5 | Counted by hand and once more from the raw event log. |
| 119 | Report 7 Wait time | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 120 | Report 8 Turnaround | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 121 | Report 9 Pipeline stages | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 122 | Report 10 Lost visits | Spec 04 §5 | BUILT | db: `counted-day`, db: `true-reports` | M5 | Counted by hand and once more from the raw event log. |
| 123 | Report 11 Bookings by source | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 124 | Report 12 Busy-hours map | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 125 | Report 13 Transfers | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 126 | Report 14 TV uptime | Spec 04 §5 | BUILT | db: `reports` | M15 |  |
| 127 | Report 15 Expected against actual arrivals | Spec 04 §5 | BUILT | db: `counted-day`, db: `corrected-days` | M5 | Per hour, from the day this went live (D-0325). |
| 128 | Report 16 Walked out | Spec 04 §5 | BUILT | db: `counted-day`, db: `true-reports` | M5 | Counted by hand and once more from the raw event log. |
| 129 | Export a report to CSV | Spec 04 | SAFETY | Private list | M5 |  |

### Offline use

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 130 | Front desk check-in during a short outage | Spec 06, D-0094, D-0346 | BUILT | db: `offline`, browser: `offline-desk`, unit: `offline/queue` | M6 | See #131 for a longer outage. |
| 131 | Offline at opening or until closing | Spec 06, D-0344, D-0345, D-0347 | BUILT | db: `offline-long`, browser: `offline-desk` | M6 | Today and the next two days with shifts. |
| 132 | Offline check-in of people who already booked | Spec 06, D-0346 | BUILT | db: `offline-long`, browser: `offline-desk` | M6 |  |
| 133 | Offline token print | D-0095 | BUILT | unit: `offline/queue`, browser: `offline-desk` | M15 |  |

### Privacy and retention

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 134 | Access file, correction and removal requests | D-0091, D-0092 | SAFETY | Private list | M6 |  |
| 135 | Nightly deletion after 1, 2 or 3 years | D-0093 | SAFETY | Private list | M6 |  |
| 136 | Phone numbers masked by permission | Spec 07 | SAFETY | Private list | M1 to M3 |  |
| 137 | Delete a suspended company after 90 days | v8.1 §2.6, D-0206 | SAFETY | Private list | M7 |  |

### Demo company

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 138 | Demo company with made-up visitors | Spec 09, D-0026, D-0132 | BUILT | db: `demo-seed`, db: `organisation-deletion` | M7 | "Refresh the demo" fills it again (D-0374). |
| 139 | Daily refresh of the demo | Chat 8 Dec, offered | BUILT | db: `organisation-deletion` | M7 | A button, no daily job (D-0245, D-0374). |

### Settings

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 140 | Settings menu in the standard's order, with search | D-0155 to D-0160 | BUILT | browser: `every-nav-link`, browser: `settings-rows`, db: `settings-v6` | M15 |  |
| 141 | The 67 numbered settings of spec 05 | Spec 05, D-0384 to D-0386 | BUILT | unit: `settings/registry`, unit: `settings/controls` | M15 | What does nothing is not shown. |
| 142 | Staff notification channels | Spec 05 §2, D-0386 | BUILT | db: `staff-notices`, browser: `automatic-messages` | M9 | Email, SMS and WhatsApp; each shows only when it works (D-0446). |
| 143 | Automatic sign-out after idle hours or at a time | D-0202 | SAFETY | Private list | M1 to M3 |  |
| 144 | Dark and light theme | Spec | BUILT | `components/shell/theme-toggle.tsx`, `lib/theme/actions.ts` | M15 |  |
| 145 | Number of digits in the token number | Chat 7 Dec, D-0384 | BUILT | db: `token-digits`, unit: `format/token` | M15 | At least three digits (007); a company may choose 1, 2 or 3. |

### Roles and permissions

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 146 | 8 ready roles for each company | D-0025 | SAFETY | Private list | M1 to M3 |  |
| 147 | Role editor grid, copy a role, New badges | D-0151, D-0161 | SAFETY | Private list | M1 to M3 |  |
| 148 | Switch off modules per user and per branch | D-0150 | SAFETY | Private list | M1 to M3 |  |
| 149 | Nobody gives rights they do not have | Spec 07 | SAFETY | Private list | M1 to M3 |  |
| 150 | Own start page per user | D-0011, D-0110 | BUILT | db: `users-roles`, unit: `nav/landing`, browser: `small-faults` | M4 | The logo opens it too (D-0313). |
| 151 | Staff, Manager and Owner-view roles for the first client | Chat 8 Dec | NOT BUILT | Not proven | M16 | Created on that client's start date. |
| 152 | Invite link, and handing over Super Admin | Chat 10 Dec | SAFETY | Private list | M1 to M3 |  |
| 153 | Employee ID unique | D-0194 | SAFETY | Private list | M1 to M3 |  |

### Sign-in

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 154 | Sign in by username, email or mobile with password | Spec 07, D-0154 | SAFETY | Private list | M1 to M3 |  |
| 155 | 6-digit code by email | D-0243 | SAFETY | Private list | M1 to M3 |  |
| 156 | 6-digit code by SMS or WhatsApp for staff | Chat, D-0205 | SAFETY | Private list | M9 |  |
| 157 | Two-step sign-in with app, email and backup codes; days of grace, a fresh code to weaken it, a right of its own to reset it | D-0197 to D-0200, D-0257, D-0287 | SAFETY | Private list | M1 to M3 |  |
| 158 | Device list, sign out devices | D-0201 | SAFETY | Private list | M1 to M3 |  |

### Audit trail

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 159 | Every change recorded and unchangeable | Spec 07 | SAFETY | Private list | M1 to M3 |  |
| 160 | Search, filter and export the trail | Spec 04 | SAFETY | Private list | M1 to M3 |  |
| 161 | Nightly tamper check | Spec 07 | SAFETY | Private list | M1 to M3 |  |

### AI assistant

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 162 | Connect Claude or ChatGPT with one link | D-0212 to D-0217 | SAFETY | Private list | M10 |  |
| 163 | AI activity log | D-0215 | SAFETY | Private list | M10 |  |
| 164 | One tick per role, no company switch | v8.1 §22, D-0420 | SAFETY | Private list | M10 |  |

### Plans, subscription and product admin

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 165 | Subscription page for the client | Chat 10 Dec | BUILT | db: `v41-activity` | M15 | View only. |
| 166 | Plan limits applied | Spec 10 | BUILT | db: `plan-limits` | M7 | D-0372. |
| 167 | Product admin pages | Spec 07 | BUILT | db: `console-companies`, browser: `console` | M7 | Replaced by the console; the old pages are gone (D-0370). |
| 168 | Separate Product Admin Console | v8.1 §24 | SAFETY | Private list | M7 |  |
| 169 | Record payments and plan dates | v8.1 §24.7 | BUILT | db: `console-companies`, browser: `console` | M7 | Written down, never collected (D-0369). |

### Running the product

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 170 | Errors caught and sent to Sentry | D-0241 | SAFETY | Private list | M1 to M3 |  |
| 171 | Errors turned into GitHub issues 3 times a day | D-0242 | BUILT | `scripts/sentry/plan.test.ts` | M15 |  |
| 172 | Errors get a draft fix by themselves; a person publishes it | Chat 12 Dec | SAFETY | Private list | M1 to M3 |  |
| 173 | "New update" pill | D-0100 | BUILT | unit: `version/update` | M15 |  |
| 174 | Home-screen icons | D-0105 | BUILT | `app/manifest.ts` | M15 |  |
| 175 | Fault monitor for the site being down | v8.1 §23 | SAFETY | Private list | M1 to M3 |  |

### Parked on purpose (spec 10)

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 176 | One queue served by several counters | Spec 10 | NOT BUILT | Not proven | Parked | Parked on purpose (spec 10 §4). |
| 177 | Self-service kiosk | Spec 10 | NOT BUILT | Not proven | Parked | Parked on purpose (spec 10 §4). |
| 178 | Exact appointment slots | Spec 10 | NOT BUILT | Not proven | Parked | Parked on purpose (spec 10 §4). |
| 179 | Jobs over several days | Spec 10 | NOT BUILT | Not proven | Parked | Parked on purpose (spec 10 §4). |
| 180 | Feedback QR per visit | Spec 10 | NOT BUILT | Not proven | Parked | Parked on purpose (spec 10 §4). |
| 181 | More languages and word sets | Spec 10 | NOT BUILT | Not proven | Parked | Parked on purpose (spec 10 §4). |

### Found in the spec or the chat, missing from the first list

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 182 | Expected-rush forecast, shown as a colour per shift, and a quieter choice | Spec 03 §3 | BUILT | unit: `derivations/bracket-fill`, unit: `derivations/shift-block`, unit: `booking-link/view` | M15 | It colours the shift; it never blocks. The public link offers a quieter shift that day. |
| 183 | A same-day booking needs a minimum gap | Spec 05 #34 | BUILT | db: `booking`, db: `booking-by-shift` | M2 | Counted from the end of the shift (D-0380). |
| 184 | Check before the token prints when a provider would finish late | Spec 03 §5.3, D-0388 | BUILT | db: `arrival`, db: `next-shift`, browser: `beside-confirm` | M15 | Another provider, or the next shift in one tap. |
| 185 | Call list when a shift is cancelled, with a "reached" tick | Spec 03 §2 | BUILT | db: `booking`, `components/booking/bookings-client.tsx` | M15 |  |
| 186 | Visit trail: the whole day of one token | Spec 03 §15 | BUILT | db: `onward`, `components/onward/trail.tsx` | M15 |  |
| 187 | Estimated wait shown and printed as a range | Spec 03 §5.4, spec 05 #60 | BUILT | db: `arrival`, unit: `derivations/estimate` | M15 |  |
| 188 | Direct token at a service counter (D-series) | Spec 03 §5.5 | BUILT | db: `calling` | M15 |  |
| 189 | Doubtful services kept out of the averages | Spec 03 §6 | BUILT | db: `typical-time`, db: `reports` | M15 | The same rule live and in the reports (D-0306). |
| 190 | Show other providers' waiting counts to a provider | Spec 05 #17, D-0475 | BUILT | `components/calling/provider-screen.tsx`, browser: `record-settings` | M15 | |
| 191 | TV health shown at each counter | Spec 03 §12 | BUILT | `components/tv/health-chip.tsx`, unit: `derivations/display` | M15 |  |
| 192 | Calls missed while a TV was offline are not replayed | Spec 03 §12 | BUILT | db: `displays` | M15 |  |
| 193 | Number of QR scans per branch | Spec 03 §13 | BUILT | db: `counted-day` | M5 | In report 11 (D-0326). |
| 194 | Notification centre in the app (bell, unread count) | Spec 07 §3.9 | BUILT | db: `staff-notices`, browser: `codes-by-mobile` | M9 | List of events in code, notices end after 90 days (D-0445). |
| 195 | Profile photo | Spec 07 §3.7, D-0465 | BUILT | db: `photo-and-files`, unit: `people/photo`, browser: `profile` | M11 | Seen by its owner only. Cut from the middle; the crop window comes with the prototype. |
| 196 | Company colour and logo | Spec 05 §2 | BUILT | `components/settings/organisation-form.tsx`, `lib/theme/brand-colour.ts` | M15 |  |
| 197 | Clock settings: show, 12 or 24 hours, seconds, date | Spec 07 §3.5 | BUILT | unit: `time/clock`, `components/shell/clock.tsx` | M15 |  |
| 198 | A suspended company sees only a "suspended" page | Spec 07 §3.6 | SAFETY | Private list | M11 |  |
| 199 | Operator support access, always written to the audit trail | Spec 07 §3.3 | SAFETY | Private list | M7 |  |
| 200 | A left user's username is freed after 12 months | Spec 07 §3.7 | BUILT | db: `v41-profile` | M15 |  |
| 201 | Every menu link, setting and report opens | Chat 5 Dec (404s) | BUILT | browser: `every-nav-link`, browser: `nav-per-role` | M15 |  |
| 202 | Pages load fast (server answer under half a second) | Chat 5 Dec, spec 07 §4, D-0474 | HALF BUILT | db: `screens-load`, db: `reports-load`, browser: `speed-gate` | M15 | Proven in tests, for every settings screen too. Not proven with real staff use: it is measured in the demo company once this is live. |
| 203 | Reports grouped by branch | Spec 04 §5.1 | BUILT | db: `reports`, unit: `reports/params` | M15 |  |
| 204 | Nightly totals without names | Spec 04 §5.1 | BUILT | db: `reports` | M15 |  |
| 205 | Second made-up company with other words | Spec 09 §1 | BUILT | db: `demo-seed`, browser: `relabelled-organisation` | M15 |  |
| 206 | Malayalam wording on the TV, prints and messages checked by a native speaker | Spec 02 §5.3, chat 5 Dec | NOT BUILT | Not proven | M12 | The words exist. No native speaker has read them. |
| 207 | Counter PC and TV set-up explained on one page each | Spec 07 §2 | BUILT | `docs/sop/counter-pc-printing.md`, `docs/sop/tv-setup.md` | M12, M16 | Not yet followed by a new employee. |
| 208 | Breach response steps | Spec 07 §5 | BUILT | `docs/runbook.md` | M16 | Read again at handover. |
| 209 | Credit line "Built by LIGHT BLUE IT SOLUTIONS" | Owner, 26 Dec | BUILT | `app/(app)/profile/page.tsx` | M13 | At the foot of "Need help?" on My profile, and in the README. |

### Asked by the finish plan and standard v8.1

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 210 | Nightly backup kept outside the database company | Plan M2, spec 07 §8 | SAFETY | Private list | M1 to M3 |  |
| 211 | Restore drill, repeated every 3 months | Spec 07 §8 | SAFETY | Private list | M1 to M3 |  |
| 212 | An email to the owner when a job fails or is late | v8.1 §23 | SAFETY | Private list | M1 to M3 |  |
| 213 | An 8-digit User ID for every person | v8.1 §7.3, D-0290 | BUILT | db: `user-and-location-ids` | M3 | People from before get theirs after a separate yes. |
| 214 | Location ID of 1 to 15 characters with "-" and "." | v8.1 §3.6, D-0291 | BUILT | db: `user-and-location-ids` | M3 |  |
| 215 | Security emails: password changed, new device, two-step sign-in changed | v8.1 §11.3 | SAFETY | Private list | M9 |  |
| 216 | Holidays for one or many branches | v8.1 §8.11, D-0460 | BUILT | db: `holidays`, unit: `holidays/sheet`, browser: `settings-lists` | M11 |  |
| 217 | Reasons as a list to pick from | v8.1 §8.13, D-0462 | BUILT | db: `reasons`, unit: `reasons/types`, browser: `settings-lists` | M11 |  |
| 218 | Letterheads as their own list | v8.1 §8.14, D-0463 | BUILT | db: `letterhead`, unit: `print/token-fields`, browser: `settings-lists`, `prints` | M11 | 80 mm paper only, because nothing prints on another size. |
| 219 | "Applies to all or selected branches" on lists | v8.1 §8.10, D-0460, D-0462 | BUILT | db: `holidays`, db: `reasons`, browser: `settings-lists` | M11 | Holidays, reasons and tags. |
| 220 | First, last and preferred name | v8.1 §7.2, §7.4, D-0464 | BUILT | db: `names`, unit: `people/names`, browser: `user-sheet`, `profile` | M11 |  |
| 221 | Remaining company and branch fields | v8.1 §2.3, §3.3, D-0467 | BUILT | db: `organisation-fields`, unit: `regions/financial-year`, browser: `organisation` | M11 |  |
| 222 | Shared loading, list, button and message parts | v8.1 §25.8, D-0461, D-0473 | BUILT | `components/ui/blocks.test.ts`, browser: `settings-lists` | M11, M13 | In the new look since M13 (D-0490). |
| 223 | A page a person may not open leads to one they may | v8.1 §8.4, D-0470 | BUILT | unit: `nav/allowed`, browser: `small-faults` | M11 |  |
| 224 | Every page works on a phone from 360 px | v8.1 §9.7 | BUILT | browser: `phone-and-a11y` | M13 | Every page and every settings page is measured at 360 px (D-0491). The Product Admin Console is not. |
| 225 | Final screens from a frozen prototype | Plan M13 | BUILT | D-0490, browser: `phone-and-a11y`, browser: `every-nav-link`, browser: `nav-per-role` | M13 | Frozen by the owner on 2 January 2027. The functions that only the prototype has are not part of this. |
| 226 | Every rule of standard v8.1 checked again | Plan M14 | NOT BUILT | Not proven | M14 |  |
| 227 | Seven rehearsal days in the demo company | Plan M15 | NOT BUILT | Not proven | M15 |  |
| 228 | One-page steps for each job at a branch | Plan M16 | NOT BUILT | Not proven | M16 |  |
| 229 | Legal review of the consent text and storage periods | Spec 07 §5 | NOT BUILT | Not proven | M16 | M6 prepares the text. |
| 230 | An outside security test | Plan M16 | SAFETY | Private list | M16 |  |

### More promises from the spec

| # | Promise | Source | State | Proof | Milestone | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 231 | Spam guards on the public booking link | Spec 03 §4 | SAFETY | Private list | M1 to M3 |  |
| 232 | A separate database for real clients; test links never touch the live one | Spec 07 §2, D-0185 | SAFETY | Private list | M1 to M3 |  |
| 233 | Compulsory checks before anything reaches main, and a private repository | Spec 07 §2 | SAFETY | Private list | M1 to M3 |  |
| 234 | Request limits per visitor address | Spec 07 §3.11 | SAFETY | Private list | M1 to M3 |  |
| 235 | Password rules: forced change, lock after 5 wrong tries, stolen-password check | Spec 07 §3.2, §8 | SAFETY | Private list | M1 to M3, M11 |  |
| 236 | Restore to any minute (point-in-time recovery) | Spec 07 §8 | SAFETY | Private list | M16 |  |
| 237 | A booked visitor who never came becomes a no-show at the nightly close | Spec 03 §11 | BUILT | db: `day-end` | M4 | Once, and never while the shift of the booking still runs. |
| 238 | Automatic booking, token and ready messages, held back in quiet hours | Spec 03 §14 | BUILT | db: `messaging`, `message-sender`, browser: `automatic-messages` | M9 | As #99. |
| 239 | Which languages visitors get (English, Malayalam) | Spec 05 §2 | BUILT | unit: `settings/controls`, db: `displays` | M15 |  |
| 240 | Front desk lists: booked, waiting, in service, incomplete, checked out, missed, last seen at | Spec 03 §15 | BUILT | `components/arrival/front-desk.tsx`, db: `day-end`, db: `onward` | M15 | Incomplete holds only visitors whom nobody served (D-0300, D-0309). |
| 241 | Suspend an organisation, or give one without a Super Admin a new one, by a tested script | Plan M2 (A1) | SAFETY | Private list | M1 to M3 |  |
| 242 | A reminder before a key or token ends | Plan M2 (P9) | SAFETY | Private list | M1 to M3 |  |
| 243 | A release in a safe order; a failed database change stops the website | Plan M2 (P6) | SAFETY | Private list | M1 to M3 |  |
| 261 | A clear page that tries again when the database has trouble | Plan M3 (S17, S18), D-0288 | SAFETY | Private list | M1 to M3 |  |
| 262 | Codes from a secure source, and failed tries counted | Plan M3 (S19), D-0289 | SAFETY | Private list | M1 to M3 |  |
| 263 | Old records keep the names of staff who left, moved or changed role | Plan rule 4, D-0292 | BUILT | db: `user-and-location-ids` | M3 |  |
| 281 | A made-up day of 60 visits gives the same numbers in every report, download and overview | Plan M5 | BUILT | db: `counted-day` | M5 |  |
| 282 | Old and new days follow one counting rule | Plan M5, D-0320 | BUILT | db: `true-reports`, db: `true-numbers`, db: `counted-day` | M5 |  |
| 283 | A report says "Updating" while a corrected day is counted again | Plan M5 (R1), D-0324 | BUILT | db: `corrected-days` | M5 |  |
| 284 | A filter that a report cannot follow is not offered | D-0322 | BUILT | db: `true-reports`, unit: `reports/params` | M5 |  |
| 285 | A list that shows only a part says so; lists of choices are complete | Plan M5 (R4), D-0328 | BUILT | db: `lists-not-cut`, unit: `supabase/all-rows`, unit: `admin/list-users`, unit: `ai/data`, unit: `format/shown` | M5 |  |
| 286 | A company with one branch starts on Today | Plan M5 (R7), D-0329 | BUILT | unit: `nav/landing`, db: `users-roles`, browser: `start-page` | M5 |  |
| 287 | One date style everywhere, date boxes included | Plan M5 (R6), D-0330 | BUILT | unit: `time/clock`, browser: `date-style` | M5 |  |
| 321 | Organisation ID, User ID and Product ID never change and are never given twice | v8.1 §24.2, D-0360, D-0361 | SAFETY | Private list | M7 |  |
| 322 | Lock after five wrong tries, with an email to every Product Admin | v8.1 §24.4, D-0366 | SAFETY | Private list | M7 |  |
| 323 | Console activity: every sign-in, failure, lock and change | v8.1 §24.8, D-0367 | SAFETY | Private list | M7 |  |
| 324 | One row for each term; plan change, next term, taking a term back | v8.1 §24.7, D-0368 | BUILT | db: `console-companies` | M7 |  |
| 325 | A support view that shows no person | Plan M7, D-0371 | SAFETY | Private list | M7 |  |
| 326 | A note on Users, Counters and Displays when the plan is used up | D-0372 | BUILT | db: `plan-limits` | M7 |  |
| 361 | A TV keeps the voice and speaks when the internet or the file store fails, also after a restart | Plan M12, D-0401 | BUILT | browser: `tv-screen`, unit: `tv/built-in-voice` | M12 |  |
| 362 | A new version of the TV app goes over the old one and the TV stays paired | Plan M12, D-0403 | HALF BUILT | `apps/tv-android/scripts/update-test.sh` | M12, M16 | Proven on an Android device in the test run. Waits for the permanent key and a real TV. |
| 363 | The TV app opens by itself after a power cut, also on Android 10 and later | Spec 03 §12, D-0404 | BUILT | `apps/tv-android/scripts/update-test.sh` | M12, M16 | Not proven on a real TV. |
| 381 | An AI app reads the day without the people in it | v8.1 §22.3, D-0422 | SAFETY | Private list | M10 |  |
| 382 | AI apps of the newest and of the older protocol connect with the same link | v8.1 §22.1, D-0423 | BUILT | unit: `mcp/protocol`, browser: `ai-assistant` | M10 | With test apps. A real Claude and a real ChatGPT follow in the demo company once this is live. |
| 401 | A message that waits or was being sent when the server stopped goes on by itself; its content is emptied | Plan M9 (Msg-3, Msg-4), D-0440, D-0441 | BUILT | db: `message-sender` | M9 |  |
| 402 | Warning at 50 staff emails in 24 hours | Plan P21, D-0447 | BUILT | db: `staff-notices`, unit: `email/send` | M9 |  |
| 403 | One email key, and a one-page guide for the day email fails | v8.1 §11.6, D-0447 | SAFETY | Private list | M9 |  |
| 421 | Every main page passes the automatic accessibility check | v8.1 §9.11, D-0471 | BUILT | browser: `phone-and-a11y` | M11 | An automatic check finds the serious faults, not all. No screen reader was used by a person. |
| 422 | The browser draws each page as the server drew it | D-0472 | BUILT | browser: `small-faults`, `walk-in-and-call` | M11 | Also with a device clock that is wrong. |
| 423 | Every setting of one record can be changed on that record | Spec 05, D-0475 | BUILT | unit: `settings/record-keys`, browser: `record-settings` | M11 | Six could not be changed anywhere before. |
| 424 | See how many bookings each public link brought this month | ux-spec §10.15, D-0477 | BUILT | db: `log-and-links`, browser: `log-and-links` | M11 |  |
| 441 | The new look on every page, light and dark, on PC, tablet and phone | Owner, 2 Jan 2027, D-0490 | BUILT | browser: `phone-and-a11y`, browser: `new-look`, unit: `nav/menu`, unit: `reports/families`, unit: `derivations/tv-fit` | M13 | Compared side by side with the frozen prototype by the builder. The owner's own comparison is still to come. |
| 442 | Table rows are cards on a phone; buttons of a wide table stay in sight | D-0491 | BUILT | browser: `phone-and-a11y`, browser: `booking-list` | M13 |  |
