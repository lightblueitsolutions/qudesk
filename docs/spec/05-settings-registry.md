# QuDesk: every tenant customisation

This list was final for the first build; since D-0252 it is open, and each new switch needs one decision-log line on why. There are 67 numbered customisations: 56 are settings a tenant can change, and 11 are fixed behaviour with no switch. Section 2 adds settings that come from other decisions and the platform standards. **Anything not listed in this file is fixed behaviour.** Do not add switches that are not listed here; if real use proves one is needed, log a decision first.

**Settings menu (D-0155, LBIT v6 §8).** The settings below are unchanged; only where they are shown moved. The Settings menu has three headings (Master Settings, Rule Settings, Audit Trail), and each registry setting is edited on the one screen named by its permission (`lib/settings/registry.ts`, `lib/settings/screens.ts`).

"Setting" means a tenant can change it. "Fixed" means it is built as stated and has no switch. The level says where the value is stored and which more specific level can override it.

## 1. The 67

| # | Customisation | Final | Default | Level |
| --- | --- | --- | --- | --- |
| 1 | Which users get the Book Token button | Fixed: whoever may book, by role permission (D-0386) | Front desk roles | Role |
| 2 | Weekly shift upload by spreadsheet | Setting | On | Branch |
| 3 | Provider shift times per day | Setting | From pattern | Shift |
| 4 | Booking reference format | Setting | Prefix + MMDD + 3-digit sequence | Organisation |
| 5 | WhatsApp template for the booking reference | Setting | Provided text, each visitor language | Organisation, branch override |
| 6 | No-mobile booking countdown | Fixed | 10 s | – |
| 7 | Hall names | Setting | Generic label for hall | Hall |
| 8 | Service counter names | Setting | "Counter 1" etc. | Counter |
| 9 | Multiple halls | Fixed: always possible (D-0386) | One default hall | Branch |
| 10 | Which queue operators run which halls | Setting | All halls of the branch | User |
| 11 | Which hall a provider sits in, per day | Setting | Counter's default hall | Shift |
| 12 | Walk-in limit per provider per shift | Setting | None | Shift |
| 13 | Pre-booking limit per provider per shift | Setting | None | Shift |
| 14 | Hard or soft block on each limit | Setting | Soft | Shift |
| 15 | Seat count per hall | Setting | 30 | Hall |
| 16 | Show hall occupancy to providers | Setting | Off | Branch |
| 17 | Show other providers' waiting counts to a provider | Setting | Off | Provider |
| 18 | Occupancy % where each colour starts | Fixed | 10 / 40 / 70 / 100% | – |
| 19 | Occupancy colours | Fixed | Green, blue, amber, red, black at 100% and above | – |
| 20 | Provider can hard-block walk-ins themselves | Fixed: no | Messaging the operators replaces it | – |
| 21 | Provider can message queue operators | Setting | On | Branch |
| 22 | TV display layout | Setting | Current calls + next five | Display |
| 23 | Create counters of each type | Setting | – | Branch |
| 24 | Assign staff to counters | Setting | – | User |
| 25 | Attach TVs to counters | Setting | – | Display |
| 26 | Who can call: queue operator, provider, or both | Setting | Both | Counter |
| 27 | Provider calls only on their own counter | Fixed: always | – | – |
| 28 | Recalls before a token moves back (N) | Setting | 3 | Branch |
| 29 | Places a token moves back (K) | Setting | 3 | Branch |
| 30 | Move-back rounds before Missed (M) | Setting | 2 | Branch |
| 31 | Grace time before Call Next returns to the centre | Fixed | 3 min | – |
| 32 | Touchpoints can book future tokens | Setting | On | Counter |
| 33 | Touchpoints can issue walk-in tokens | Fixed: no | Only the front desk issues walk-ins | – |
| 34 | Minimum gap between a same-day booking and its bracket (B) | Setting | 30 min | Branch |
| 35 | Where a returning visitor is inserted (P) | Setting | 2 places after the one in service | Branch |
| 36 | Wait-gap transfer prompt (X) | Setting, in minutes | 30 min; re-shows after 15 min | Branch |
| 37 | Overrun transfer prompt | Setting (on/off) | On; at the desk and during the shift | Branch |
| 38 | Minutes past shift end before the overrun prompt | Setting | 15 min | Shift |
| 39 | Last-visit warning: days since a visit to the same provider (D1) | Setting | 7 days | Organisation |
| 40 | Last-visit warning countdown | Fixed | 5 s | – |
| 41 | Warning when moving to a provider seen within D2 days | Setting | 30 days | Organisation |
| 42 | Pipeline entry sees today's visit trail | Setting | On | Counter |
| 43 | Pipeline entry sees last visits and provider | Setting | On | Counter |
| 44 | Which stages show on the pipeline screen | Fixed (covered by #45) | – | – |
| 45 | Hide the first stage column on the TV | Setting | Off (shown) | Display |
| 46 | Pipeline counters share one TV | Setting | Allowed | Display |
| 47 | How long Ready stays on the TV | Setting | 3 min | Pipeline |
| 48 | Reprint token allowed | Setting | On for front desk, off elsewhere | Counter |
| 49 | Auto checkout X hours after last activity | Setting | 2 h | Branch |
| 50 | Auto checkout at a fixed clock time instead | Fixed: no | Covered by #49 and #51 | – |
| 51 | End-of-day checkout time | Fixed | 11:59 PM branch time; a visit whose shift ends later closes 2 hours after that shift (D-0309). The sweep itself can be switched off (§2, D-0141) | – |
| 52 | Target service time per provider | Setting | 10 min | Provider |
| 53 | Internal tag list | Setting | Empty | Organisation |
| 54 | Template for sending the token number | Setting | Provided text, each visitor language | Organisation, branch override |
| 55 | Automatic "you are X away" message | Setting, needs a connection | Off | Branch |
| 56 | How many places away it fires | Setting | 3 | Branch |
| 57 | Message channels, one per automatic message and for staff sign-in codes (D-0444) | SMS and WhatsApp API: setting, needs a connection. Email to visitors: fixed off. wa.me: always on | wa.me only | Organisation |
| 58 | Provider can call out of order | Setting | Off | User |
| 59 | Queue token print template: the lines under the letterhead (D-0463) | Setting | All fields on | Branch |
| 60 | Approximate wait printed on the token | Setting | On | Branch |
| 61 | Pickup slip print template: pipeline, visitor's name, received, ready (D-0385) | Setting | All fields on | Pipeline |
| 62 | Stage duration on the pickup slip | Setting | On | Pipeline |
| 63 | Instructions text on the pickup slip | Setting | Empty | Pipeline |
| 64 | Booking links on or off | Setting | Off | Booking link |
| 65 | One-time code on booking links | Setting, needs a connection | Off | Organisation |
| 66 | QR code on all prints | Setting | Off | Branch |
| 67 | QR destination link | Setting | Empty | Branch |

## 2. Other settings set by decisions and standards

| Setting | Default | Level |
| --- | --- | --- |
| Token starting number | 1 | Branch |
| Token number shows at least 1, 2 or 3 digits: 7 reads 007 (D-0384) | 3 | Organisation |
| Provider display prefix (letter) | None | Provider |
| Shift caps: pre-book, walk-in, online, each hard or soft | None | Shift |
| Who may book: per touchpoint counter (the same switch as #32, D-0386) | Per #32 | Counter |
| Label overrides (on top of the generic pack) | None | Organisation, branch |
| Visitor languages on (English, Malayalam in this build; more as data) | English | Organisation |
| Masked names on TV | Off | Display |
| Voice repeat count | 1 | Display |
| Voice languages per display | All visitor languages that are on | Display |
| TV announcement line, up to 140 characters (D-0102) | None | Display |
| Logo per location for its TVs (D-0102) | None | Branch |
| Nightly auto checkout: check out every open visit and close its open tokens at 11:59 PM branch time, except those of a shift that ends later (D-0141, D-0309, per branch only: D-0240) | On | Branch |
| Auto print token | On | Counter |
| Day-start hour | 04:00 | Branch |
| Time zone | Organisation default (Asia/Kolkata for India) | Branch |
| Clock: show, 12/24 h, seconds, date, date format | Shown, 12 h, seconds, no date, DD/MM/YY | Organisation |
| Location display word | "Location" | Organisation |
| Theme colour and logo | Product default | Organisation |
| Retention period for identity (1, 2 or 3 years) | 3 years | Organisation |
| Notification channel master switches (email, SMS, WhatsApp; in-app always on, security notices always by email too) | In-app only; a way is shown once it works (D-0446) | Organisation |

## 3. Fixed values that are not settings

These come up in the flows; they are fixed and must not grow switches.

| Fixed value | Value |
| --- | --- |
| Bracket length | 30 minutes |
| Bracket and occupancy colour bands | Green <10%, blue 10–40%, amber 40–70%, red 70–99%, black ≥100% |
| Undo window | 60 seconds; after that a branch manager corrects with a reason |
| Wait-gap prompt re-show | 15 minutes |
| Pressure alert | Hall red or black and the provider holds >50% of waiting tokens; at most once per 15 min |
| Today's median replaces the 30-day median | After 5 services today |
| Booking-link limits | 2 per mobile per day; 3 one-time codes per mobile in 15 min, 8 in 24 h; 400 codes per branch and 250 per address in 24 h; 10 refused tries per mobile, address and hour, 40 per mobile from all addresses; 600 page loads/min and 600 confirmations/hour per address (D-0381) |
| Quiet hours for automatic messages | 9 PM to 8 AM branch time |
| TV heartbeat; offline alert | Every 30 s; alert after 5 min |
| Pairing code | 6 digits, valid 15 minutes |
| Offline reserved numbers per front desk device and day | As many visits as the busiest day of the last 4 weeks, at least 20, at most 200 (D-0344) |
| Shift patterns generate ahead | 12 weeks |
| Service-time exclusions | Under 30 s; over 4x the usual time (30-day median from 30 services on, the target until then); low-confidence; incomplete; missed |

## 4. The settings registry

Every setting above is one entry in a typed registry in code:

- key (neutral, dotted, for example `queue.recall_limit`),
- type and allowed range or options,
- default,
- levels where it may be set (user, shift, counter, display, pipeline, hall, provider, branch, organisation),
- whether it needs a messaging connection,
- the permission needed to change it.

Rules:

- Values are stored in one `settings` table (entity, level, scope id, key, value as JSON).
- A value is resolved from the most specific level to the least specific: user or shift or counter (or display, pipeline, hall, provider), then branch, then organisation, then the registry default.
- Settings forms are generated from the registry, and every change is validated against it and audited.
- A setting that needs a connection is refused by the server, not only greyed out in the interface.
- A unit test asserts that every row in sections 1 and 2 of this file has a registry entry with the stated default, and that no registry entry exists that is not in this file.
