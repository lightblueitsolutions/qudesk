# QuDesk: demo tenant, worked day, and other industries

The demo tenant is a disposable, synthetic, industry-neutral organisation used for previews, end-to-end tests and the go-live walkthrough. Its worked day is the main test fixture: every number in it must come out of the event log exactly. All names are made up. Never load real visitor data.

The demo is a generic **customer service centre** (the kind a telecom, utility or device company runs): customers come in, see an advisor, may visit a document check or device setup counter, and may collect a kit from an issue line. It exercises all five counter types.

## 1. Demo setup

**Organisation:** "QuDesk Demo", slug `demo`, country India, time zone Asia/Kolkata, visitor languages English and Malayalam, word pack `generic`. Location word: "Centre". Location ID format: numeric, 2 digits.

**Label overrides (organisation level), to prove relabelling:**

| Key | Value |
| --- | --- |
| `provider` | Advisor / Advisors |
| `person` | Customer / Customers |
| `hall` | Lounge / Lounges |
| `location` | Centre / Centres |
| `ready` | Ready for collection |
| `pickup_slip` | Collection slip |

Everything else uses the generic values.

**Branch:** "Central Service Centre", Location ID 01, token start 1, day start 04:00. Booking reference format: prefix `DS` + MMDD + 3-digit sequence.

| Item | Setup |
| --- | --- |
| Hall | Lounge, 40 seats (the default hall) |
| Front desk | Reception |
| Service counters | Desk 1 (Arjun, target 10 min), Desk 2 (Leena, target 13 min); both in Lounge; call by both |
| Touchpoints | Document check, Device setup (book future tokens on; reprint off) |
| Pipeline | Kit issue: Yet to start → Preparing → Ready for collection. Entry counter: Issue desk. Stage counter: Preparation. Ready on TV 3 min. Capacity 10 |
| Displays | Lounge TV (Desk 1 and Desk 2, one column per advisor, token numbers only); Collection TV (pipeline board) |
| Users | Receptionist (front desk with queue control, Lounge), Arjun and Leena (provider), Document officer and Setup technician (touchpoint), Issue clerk (pipeline entry), Preparation clerk (pipeline stage), Centre manager (branch manager), Owner (org super-admin), Analyst (viewer) |
| Shifts (Mondays, from a weekly pattern) | Leena 9:00 AM to 1:00 PM at Desk 2: pre-book 12 soft, walk-in 8 hard, online 4, overrun 15 min. Arjun 9:00 AM to 1:00 PM at Desk 1: pre-book 10 soft, walk-in 10 soft, online 4, overrun 15 min |
| Messaging | Not connected: wa.me and printing only |
| Booking link | "Website", whole centre, on |
| Tags | Priority (red), Senior citizen (amber), Follow-up (blue) |
| Print QR | On, pointing at a placeholder feedback URL |

Medians for the fixture: assume 30 days of history giving Leena a median of 13 min and Arjun 10 min, a usual late start of 15 min for Leena on Mondays and 0 for Arjun, and 4 weeks of walk-in history. The seed script generates that history deterministically (fixed random seed) so the medians come out exactly.

**Second synthetic organisation (proves no code change).** "Demo Branch Bank": location word "Branch", Location ID format letters, overrides `provider` = Teller, `person` = Customer, `token` = Ticket, `counter` = Window; one branch with Enquiry (front desk), Window 1 to 3 (service), KYC desk (touchpoint), Card issue (pipeline: Requested → Printing → Ready for collection). Used only by isolation tests and the relabelling end-to-end test.

## 2. A Monday, step by step

| Time | What staff do | What QuDesk records and shows |
| --- | --- | --- |
| 08:40 | Anu books on the Website link: Leena, 9:30 to 10:00 | Booking DS-1204-001, source "Website", Online badge; online places left 3 |
| 09:02 | Reception checks in Rahul (booked Leena, 9:00 to 9:30), headcount 2 | Token 1, Desk 2. Lounge 2 of 40 = 5%, green. Estimate "about 0 to 10 min" |
| 09:05 | Reception issues a walk-in for Meera, Arjun | Token 2, Desk 1. Walk-ins left 9 |
| 09:12 | Reception checks in Anu (online) | Token 3, Desk 2. Arrival drift: 18 min early for her bracket |
| 09:15 | Leena presses Call Next | Token 1 called; wait 13 min; Lounge TV "Token 1, Desk 2" in English then Malayalam. Late start today: 15 min |
| 09:16 | Arjun presses Call Next | Token 2 called; wait 11 min |
| 09:18 | (nobody presses anything) | Grace ends for Token 1: In service; its 2 people leave the lounge count |
| 09:28 | Leena presses Call Next | Token 1 served: service 13 min. Token 3 called: wait 16 min |
| 09:30 | Arjun presses Call Next | Token 2 served: service 14 min. Queue empty |
| 09:33 | Document check taps 1 | "Visited Document check 09:33". Onward-visit credit to Leena |
| 09:40 | A customer walks straight up to Desk 1; Arjun taps Direct token | D-1, In service at once, Direct badge |
| 09:52 | Reception marks Token 1 "Returning from Document check" | Inserted 2 places after the token in service in Desk 2's queue, label Returning on lists and TV. Leena calls it at 10:02 and serves it until her next Call Next at 10:09 (service 7 min) |
| 10:00 to 10:30 | Ten more check-ins for Leena, one for Arjun | Hall desk: "Leena 130 min, Arjun 10 min. Offer up to 5 from the back of Leena's queue." Bracket 10:00 to 10:30 for Leena turns black |
| 10:32 | Operator offers the last 5; 2 accept. For one, the guard fires: served by Arjun 12 days ago | 5-second countdown, operator confirms; guard override logged. Both keep their token numbers, land in Desk 1's queue by their original check-in time, labelled Transferred on operator screens only |
| 10:40 to 10:49 | Leena calls Token 7 three times (10:40, 10:43, 10:46); no answer | 10:49: big button is "Move back and call next"; she presses it; Token 7 goes 3 places back (cycle 1) and the next token is called |
| 10:45 | Issue clerk finds Token 1, taps Send to Kit issue | Order 1 opened at Yet to start; Collection TV shows it in the first column |
| 10:49 | Preparation clerk taps Start | Stopwatch starts; order-to-start 4 min |
| 10:56 | Preparation clerk taps Ready | Start-to-ready 7 min, total 11 min; collection slip prints; Collection TV shows "1" under Ready for collection until 10:59 |
| 11:02 | Preparation clerk taps Collected | Ready-to-collected 6 min |
| 11:40 | Token 7 misses its second move-back cycle | Token 7 on the Missed list |
| 12:40 | Reception starts a walk-in for Leena with 6 waiting | Overrun check before the token prints: "Leena would finish at 2:11 PM, 56 min past the limit. Arjun can serve this customer by about 12:50 PM." The customer accepts Arjun; offer and answer logged |
| 13:02 | (job) | Idle checkout of Token 1: recorded checkout 11:02, outcome complete. Route: Desk 2 → Document check → Desk 2 → Kit issue; visit 2 h 0 min |
| 23:59 | (day-end sweep) | Token 7 checked out as incomplete (it appears in the Walked out report and in Lost visits as missed). One booking that never arrived becomes a no-show |

Use this day as the fixture for the derivation tests: every number in the right-hand column must come out of the event log exactly. Where a step above leaves a value unstated (for example exact times of the ten 10:00 to 10:30 check-ins), the seed script fixes it and the expected values are written into the test file.

## 3. Other industries (no code change, words only)

These prove the engine needs no code change. They are not shipped as packs or seed data; they show what a tenant would type in Settings, Words and Settings, Counters.

### 3.1 Bank branch

Words: provider = Teller, person = Customer, token = Ticket, counter = Window.

| Type | Counters |
| --- | --- |
| Front desk | Enquiry |
| Service counter | Window 1 to Window 4 |
| Touchpoint | KYC desk, Locker desk |
| Pipeline | Card issue: Requested → Printing → Ready for collection (entry: windows) |
| Display | Branch TV |

The onward-visits report shows what share of each teller's customers reach KYC or card issue. Booking links let customers pick a 30-minute arrival time on busy days such as month-end.

### 3.2 Government office

Words: provider = Officer, person = Applicant, token = Token, hall = Hall.

| Type | Counters |
| --- | --- |
| Front desk | Token counter |
| Service counter | Window 1 to Window 6 |
| Touchpoint | Photo and biometrics, Fee counter |
| Pipeline | Certificate: Submitted → Verification → Printing → Ready for collection |
| Display | Hall TV |

Gap: pooled service ("Token 23, go to Window 4" from one shared queue) is parked; until it is built, each window has its own queue and the wait-gap prompt balances them.

### 3.3 Car service centre

Words: provider = Service advisor, person = Customer, token = Job number, service = Inspection.

| Type | Counters |
| --- | --- |
| Front desk | Service reception (books drop-off times, checks in the car, issues the job number) |
| Service counter | Advisor 1, Advisor 2 (inspect the car with the customer; Call Next) |
| Touchpoint | Wash bay, Accessories |
| Pipeline | Workshop: Waiting for bay → In repair → Washing → Ready for delivery (entry: advisor desks) |
| Display | Lounge TV (advisor calls and the workshop board) |

Flow: book a drop-off bracket → check in, job number 14 → Advisor 2 calls 14 → advisor sends the car into Workshop → Accessories taps 14 → Ready for delivery shows on the lounge TV and, if messaging is connected, a WhatsApp goes out → Collected. Gap: multi-day jobs are parked; this tenant sets the idle checkout long (8 h).

### 3.4 Salon

Words: provider = Stylist, person = Client, service = Appointment, counter = Chair.

| Type | Counters |
| --- | --- |
| Front desk | Front desk |
| Service counter | Chair 1 to Chair 4, one stylist each |
| Touchpoint | Hair wash |
| Pipeline | Retail: Order → Packed → Ready to collect (entry: front desk) |
| Display | Salon TV (one column per stylist) |

The wait-gap prompt suggests moving clients from a busy stylist to a free one, and the last-visit guard warns when a client is moved to a stylist they left recently. Gap: fixed appointment slots are parked; 30-minute brackets stand in until slots are built.
