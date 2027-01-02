# QuDesk: core model, labelling, tokens and states

This file defines the engine every feature hangs off: the five counter types, the structure of an organisation, the records, how queue order works, how words are labelled per tenant, how tokens are numbered, and the state machines for queue entries, visits and bookings.

Rule strength: everything here is **Decided** unless marked **Default** (a reversible starting value) or **Builder's call** (the builder picked it; log any change).

## 1. The five counter types

The engine knows five counter types and a handful of records. Every room of every business is built from them. Tenants create counters of these types and name them freely.

Why five fixed types: hard-coding one industry's stages would force a rewrite for the next industry; a fully configurable workflow engine would take months and tenants would misconfigure it. Five fixed types that tenants name and combine sit between the two.

| Type (code key) | What it does | Bank branch | Government office | Car service centre | Salon | Telecom service centre |
| --- | --- | --- | --- | --- | --- | --- |
| Front desk (`front_desk`) | Books, checks in, issues walk-in tokens, checks out | Enquiry desk | Token counter | Service reception | Front desk | Reception |
| Service counter (`service`) | Serves one queue, one provider at a time, driven by Call Next | Teller | Officer's window | Service advisor desk | Stylist's chair | Customer advisor desk |
| Touchpoint (`touchpoint`) | Logs that a visitor passed through; no queue | KYC desk | Photo and biometrics | Wash bay | Hair wash | Document check |
| Pipeline (`pipeline`) | Moves a job through 2 to 5 fixed stages while the visitor waits for Ready | Card issue | Certificate printing | Workshop (repair to ready) | Retail order to ready | Device or kit issue |
| Display (`display`) | A TV bound to counters that shows and speaks calls | Branch TV | Hall TV | Lounge TV | Salon TV | Lounge TV |

- A counter's type is fixed once created.
- Display is set up in the same Counters screen as the other four, but it is stored as a device (`displays` table) because it never has staff.

## 2. Structure

```
Platform
 └─ Organisation (entity)
     ├─ Shared across all branches: contacts and persons (the register), providers,
     │   roles, label overrides, organisation settings, booking links, reports
     └─ Location (branch): own time zone, business day, token sequence, settings overrides
         ├─ Halls (waiting areas, seat counts)
         ├─ Counters (front desk, service, touchpoint, pipeline)
         ├─ Queues (one per service counter in this build)
         ├─ Pipelines (stage lists, entry counters)
         ├─ Shifts (provider x date x time x service counter)
         └─ Displays (paired TVs)
```

The internal concept is always `location`. Each organisation chooses its own display word for it ("Branch", "Store", "Centre", "Office", or anything typed).

### 2.1 Branch rules

- The person register (contacts and persons) and reports are **shared across the organisation**. A visitor who visits two branches has one history, so last-visit checks work across branches. Staff list and search the visitors of their own branches; a visitor of another branch is found by the full mobile number only (D-0285).
- Halls, counters, shifts, queues, token numbers, displays and settings **belong to each branch**. Organisation settings are defaults that a branch can override where `05-settings-registry.md` says so.
- Staff see only the branches they are assigned to. An org super-admin sees all branches.
- The booking consent line tells the visitor that the register is shared across the organisation's branches.

## 3. Records

| Record | Meaning | Rules |
| --- | --- | --- |
| Contact | One mobile number (E.164) | Shared across the organisation. Holds message consent history. |
| Person | One human | Many persons per contact (a household). Fields: **name only**. Age, gender, address and any other attribute are rejected and must not be added. Anonymous persons are allowed for no-mobile bookings and walk-ins. |
| Provider | The person who serves at a service counter | Name, target service minutes, the branches they work at, optional display prefix letter. A staff login only if they use the provider screen. |
| Hall | A waiting area | Name and seat count. A default hall is created with each location, so a one-hall branch never sees hall setup. |
| Counter | A place where staff act | Name, type, location, default hall (service counters), who may work here, display binding, per-counter options. |
| Queue | An ordered line | Its own record, never merged into the counter. Lists the counters that serve it (always exactly one service counter in this build). Order is a sortable key (section 4). |
| Shift | Provider x date x start to end x service counter | Pre-book cap, walk-in cap, online cap, each hard or soft; overrun limit (minutes past end, default 15); hall override for that day. |
| Shift pattern | A weekly template per provider | Weekday, times, counter, caps. Generates shifts; any single date can be edited. |
| Booking | A reservation | Person, shift, preferred arrival bracket (30 minutes), reference number, source (counter + user, or booking link). No token, no queue place. |
| Visit | One person's day at one location | Born at check-in, ends at checkout. Holds the token number, headcount, internal tags and outcome (complete or incomplete). |
| Queue entry | A visit's place in one queue | Sort key, recall count, move-back cycles, label (returning, transferred, direct), state. |
| Pipeline | A named line of stages at a location | 2 to 5 stage rows in order, entry counters, optional capacity, version number, optional "on done, send to queue" (always empty in this build). |
| Pipeline order | One job for a visit in a pipeline | Visit, pipeline version, current stage. A visit can have several orders in a day; each keeps its own stage times. |
| Event | Every action as one row | Who, which counter, what, when, which visit or booking, client-generated id. Append-only. Undo is a reversal event. |
| Display | A paired TV | Location, bound counters, layout, privacy level, device credential hash, last heartbeat. |

### 3.1 Hard rules

- A service counter has one provider at a time, and a provider holds one service counter per shift.
- A provider can work several shifts in a day (morning and evening) with different caps. Caps live on the shift, not on the day.
- A booking never enters a queue. A token number exists only from check-in.
- A queue entry belongs to one queue. A transfer closes one entry and opens another in the new queue; the token number never changes.

## 4. Queue order

Order within a queue is a **sortable key**, not a position number, so inserting, moving back and (later) fixed slots never renumber other rows.

| Situation | Key |
| --- | --- |
| Normal entry | Check-in time |
| Transferred entry | The **original** check-in time. It lands where it would have been had it checked in to this queue. |
| Returning entry | Inserted P places after the token currently in service (Default P = 2). Key set between the neighbours at that point. |
| Move back | After N recalls, the entry moves K places back (Default K = 3), keyed between the neighbours at that point. |

Use a fractional key (for example a numeric or text key with midpoint insertion). Re-space the keys of a queue at day close, never during the day.

## 5. Labelling and word packs

Code uses fixed neutral keys; everything a person reads comes from labels, so one engine serves every industry. If any industry's nouns became table names, the next industry would mean a rewrite.

### 5.1 Rules

- **Keys are fixed and neutral.** Tables, columns, enums, permission keys, event kinds, settings keys and report ids use the neutral keys in 5.3. They never change, so reports compare across organisations and branches.
- **Labels are data.** A `labels` table holds the value for each key per language, at four levels. The most specific level wins:
  1. platform default;
  2. the word pack the organisation chose;
  3. organisation override;
  4. location override.
- **Word packs** are named sets of label values shipped as seed data. **Only the `generic` pack ships in this build.** It is always present and is the fallback. Do not create industry packs. Tenants rename words through overrides in Settings, Words. A new pack later is data only, with no code change.
- **Names typed by the tenant are not labels.** Counter names ("Desk 2", "Document check"), hall names, pipeline names ("Kit issue"), stage names ("Preparing") and tag names are free text on their own records.
- **Singular and plural.** Each label stores both forms, for example "Advisor" and "Advisors".
- **Placeholders.** Interface text that contains a business noun uses tokens: "Book a {token}", "{provider} will overrun by about {minutes} min". A helper resolves them at render time.
- **No literal business words in interface code.** A CI check scans `app/` and `components/` for words from the generic pack used outside the label helper, and fails the build if it finds one. Add any tenant-facing noun to the label keys rather than writing it in a component.
- **Languages.** English for every staff screen. English plus one or more visitor languages for everything a visitor sees or hears: the TV, voice, printed token and pickup slip, message templates and booking-link pages. English and Malayalam ship in this build (the first market is Kerala, India). Adding a language is data only: label strings, message templates and voice clips. The organisation picks which visitor languages are on. Until a string exists in a language, the visitor sees English, never a blank.

### 5.2 Where labels are edited

Settings, Organisation, Words. The page lists every key with its current value per language. A row shows a small marker when the value comes from the pack and not from an override, and "Reset to pack" clears the override. A branch admin sees the same page scoped to their branch. Every change is audited.

At onboarding, the platform operator can apply a set of overrides in one step (for example "Provider = Teller, Visitor = Customer"), so a new tenant starts in its own words.

### 5.3 Label keys and generic values

| Key | Generic value (singular) | What other tenants might type |
| --- | --- | --- |
| `organisation` | Organisation | Company, Bank, Department |
| `location` | Location | Branch, Store, Centre, Office |
| `hall` | Waiting area | Lounge, Hall, Waiting room |
| `counter` | Counter | Desk, Window, Bay, Chair |
| `counter_type.front_desk` | Front desk | Reception, Enquiry, Token counter |
| `counter_type.service` | Service counter | Teller, Advisor desk, Window |
| `counter_type.touchpoint` | Touchpoint | Department, Section |
| `counter_type.pipeline` | Pipeline | Workshop, Collection line |
| `counter_type.display` | Display | TV, Screen |
| `provider` | Provider | Advisor, Teller, Officer, Stylist, Agent |
| `person` | Visitor | Customer, Client, Applicant, Member |
| `contact` | Contact | Mobile number |
| `household` | Household | Family, Account holders |
| `booking` | Booking | Appointment, Token booking |
| `booking_ref` | Booking reference | Appointment number |
| `token` | Token | Ticket, Job number, Queue number |
| `visit` | Visit | Visit |
| `shift` | Shift | Session, Duty |
| `bracket` | Arrival time | Arrival window |
| `service` (the act) | Service | Inspection, Appointment, Counter service |
| `service_time` | Service time | Handling time |
| `queue` | Queue | Line |
| `queue_operator` | Queue operator | Floor manager, Hall desk |
| `walk_in` | Walk-in | Walk-in |
| `direct_token` | Direct token | Direct token |
| `returning` | Returning | Returning |
| `transferred` | Transferred | Moved |
| `missed` | Missed | Missed |
| `order` | Order | Job, Request |
| `ready` | Ready for pickup | Ready for collection, Ready for delivery |
| `pickup_slip` | Pickup slip | Collection slip |
| `checkout` | Check out | Check out |
| `tag` | Tag | Tag |
| `user` | User | Employee |
| `location_head` | Location head | Branch head, Branch manager, Site lead (LBIT v4.1 §3.3, D-0145) |
| `capture` | Onward visits | Cross-sell, Onward visits |

The builder writes the English generic values. Visitor-language strings (Malayalam in this build) for every key a visitor sees (token, booking reference, provider, hall, ready for pickup) are added as data by the organisation in Settings, Words; the generic pack may ship a Malayalam set for those keys if a reviewed translation is available.

**Example of one screen in two tenants.** The provider button reads "Call Next" in both. The stats strip reads "Service time today: 13 min (median)" with generic words and "Handling time today: 13 min (median)" for a tenant that renamed `service_time`. The TV reads "Token 23, Desk 2" in both, because "Desk 2" is the counter's own name.

## 6. Tokens and references

A token number is born only at check-in, is unique for the day within its branch, and never changes for the rest of that visit, whatever counter or provider the visitor moves to.

### 6.1 Token numbering

- **One daily sequence per branch**, shared by every provider at that branch. A transferred visitor keeps their number, and the TV can say "Token 23, Desk 2" without the visitor knowing about providers.
- **Starting number** is set by the organisation per branch (Default 1). The sequence restarts at that number every business day.
- **D-series for direct tokens.** When a provider issues a direct token (the visitor walked straight up to the counter), the number comes from a separate daily sequence printed as D-1, D-2. Direct tokens never disturb the main sequence.
- **P-series for pipeline-only visitors.** (Builder's call.) A pipeline entry counter can issue P-1, P-2 to someone who came only for the pipeline (for example only to collect an item). It creates a visit with no service queue that goes straight into the pipeline, so pipeline-only traffic is measurable on its own.
- **Optional display prefix.** A provider can have a display-only letter (for example "S"), shown on the TV and print as S-23. The stored number stays 23, and the prefix is not part of search or uniqueness.
- **Offline reserved numbers.** Each front desk device holds at least 20 reserved numbers a day for offline use, from 999 downward, so that they never mix with the numbers given at the desk (D-0344). Unused reserved numbers leave gaps; gaps are acceptable.
- **Business day** is computed in the branch's time zone with a day-start hour (Default 04:00). "Today" means this day on every screen, in the token numbers and in the reports (D-0310): at 1:30 AM it is still yesterday's date.
- **Nights.** A shift may run past midnight, up to the start of the next business day; it belongs to the business day it starts in (D-0311).
- **Search** at any counter accepts the plain number ("23"), the number with prefix ("S-23"), "D-4" or "P-2".

### 6.2 Booking reference

- Created when a booking is confirmed. The organisation picks the format from three parts: a prefix, a date part and a sequence. Example: DS-1204-014 (prefix DS, 4 December, the 14th booking that day for the branch).
- References are unique within the organisation. Search by reference, mobile or name at check-in.

## 7. States

### 7.1 Queue entry states (one service counter queue)

| State | Entered by | Leaves to |
| --- | --- | --- |
| Waiting | Check-in, walk-in, move back, returning, transfer in | Called |
| Called (recall n of N) | Call Next, Call Again, a manual call | In service, Served (Finish or the next Call Next), moved back, Missed, or undo back to Waiting |
| In service | The 3-minute grace window passes after the last call, or a direct token | Served, when staff press Finish or call the next one, or at a checkout (D-0300) |
| Served | Finish, or the next call, on that counter. Also a checkout or the nightly close while In service, so more than 3 minutes after the last call; its length is then a guess and stays out of every average (D-0300) | Terminal for this entry; the visit may continue to a touchpoint, a pipeline, a returning entry or checkout |
| Moved back | N recalls without answer | Waiting, K places back (one move-back cycle) |
| Missed | M move-back cycles without answer | Called, only by a manual call from the operator |
| Transferred out | Operator moves the visitor to another provider | Terminal for this entry; a new Waiting entry opens in the target queue |
| Left | Checkout while Waiting, Moved back, Missed or Called for less than 3 minutes | Terminal |

Every transition is an event. The current state of an entry is a projection of its events, cached in a column for fast screens and rebuildable from events. "In service" after the grace window is derived when read (last call time + 3 min, with no recall since); no job is needed.

### 7.2 Visit outcome

- **Complete:** the visit was served at least once (or, for a P-series visit, its pipeline order reached a stage beyond the first).
- **Incomplete:** checked out in any way without ever being served. An incomplete visit is kept out of timing averages and appears in the Walked out report and the Incomplete tab.

### 7.3 Booking outcome

| Outcome | When |
| --- | --- |
| Checked in | Checked in with the booked provider |
| Switched provider | Booked provider not on shift; the visitor accepted another provider at check-in |
| Showed, declined another provider | Booked provider not on shift; the visitor left. Never counted as a no-show |
| Cancelled | Cancelled by the front desk (reason required) or because the shift was cancelled |
| Moved | Date or provider changed by the front desk (the old booking keeps this outcome and a link to the new one) |
| No-show | Still booked at the nightly close, once the shift of the booking is over (03 §11, D-0309) |
