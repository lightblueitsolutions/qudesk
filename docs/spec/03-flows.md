# QuDesk: how it works, flow by flow

Each flow below is required behaviour. `08-build-phases.md` turns each into acceptance checks. Words in this file are the generic labels; a tenant sees its own words.

Examples use the demo tenant (`09-demo-tenant-and-worked-day.md`): two providers, **Leena** (median service 13 min) and **Arjun** (median 10 min), sharing one waiting area ("Lounge", 40 seats). The demo tenant calls providers "Advisors" and visitors "Customers"; this file keeps the generic words.

Rule strength: **Decided** unless marked **Default** or **Builder's call**. Numbers in brackets like (#34) point to the settings list in `05-settings-registry.md`.

---

## 1. Setup (once per branch)

A tenant sets up in this order. Everything the front desk touches daily hangs off the shift.

1. **Location**: name, Location ID, time zone (default from the organisation), day-start hour, address with Country, token starting number.
2. **Halls**: name and seat count. A default hall exists already; a one-hall branch only edits its seat count.
3. **Counters**: name, type, default hall (service counters), who may work here (empty = everyone at the branch), and per-counter options.
4. **Pipelines**: name ("Kit issue"), 2 to 5 stage names in order, which counters may send a visit in (the pipeline's entry counters), optional capacity.
5. **Users**: one role each, assigned branches, and counter assignments. A user assigned to several counters picks today's counter after sign-in.
6. **Providers**: name, target service minutes, branches. Link a user account if they will use the provider screen.
7. **Shifts**: provider x date x start to end x service counter, with pre-book cap, walk-in cap and online cap (each hard or soft) and an overrun limit (Default 15 min). A shift may end on the next day, up to the start of the next business day: 8:00 PM to 1:00 AM is one shift (D-0311). Shifts are created four ways:
   - on the Shifts board (left menu): drag a provider onto one of the location's shift times, or tap the provider then the time, and Confirm (owner change, D-0122);
   - by hand;
   - by "Copy last week";
   - by uploading a weekly sheet (.xlsx or .csv).

   The upload checks the whole file first. If any row is wrong, nothing is saved and each bad row is listed with its reason. Columns: `date, start, end, counter, provider, prebook_cap, prebook_block (hard/soft), walkin_cap, walkin_block, online_cap, overrun_minutes, hall (optional)`.
7a. **Shift times** (owner change, D-0123): each location has named time blocks, usually 3 to 4 hours (for example Morning 9:00 to 1:00, Evening 5:00 to 8:00). Each carries default pre-book, walk-in and online limits, each hard or soft. They are the rows of the Shifts board; a shift made on one copies its start, end and limits, so changing a shift time never changes a shift already made.
8. **Shift patterns**: a weekly template per provider (for example Saturday 40 pre-book and 20 walk-in; Monday 15 and 10), which generates shifts up to 12 weeks ahead. Any single date can still be edited. Holidays are skipped (D-0460): one list for the organisation, each for all, some or one of its locations, one or more days, once or every year.
9. **Displays**: pair a TV (section 12) and bind it to counters.
10. **Messaging** (optional): connect SMS or WhatsApp API in Settings, Messaging (section 14).

**Blocks.** A **hard** block disables the issue button once the cap is reached. A **soft** block shows a warning that asks for a reason from the list in Settings, Reasons, and the override is logged against the user. Who may press Call Next is set per service counter: provider only, queue operator only, or either (#26).

**Queue operators.** A queue operator is a front-desk user with call permission, scoped to one or more halls. One operator can run many halls, and a hall can have many operators.

---

## 2. Booking at the desk

A booking reserves a place on a provider's shift and returns a reference. It never enters a queue and never gets a token until check-in.

1. **Book Token** sits in the top bar for every user with booking permission (front desk by default; touchpoint staff when that counter allows it).
2. **Mobile first**, with the country code pre-filled from the organisation's country (+91 for India). The screen lists every person under that number with their last visit date and provider. Pick one, or add a person (name only).
3. **Date, then provider.** Only providers with a shift that date appear, each showing shift times and pre-book places left ("Leena 9:00 AM to 1:00 PM · 12 of 40 left").
4. **The shift is what is booked** (D-0118, D-0380): a block of a few hours, shown with booked against its pre-book limit and the block's expected fill colour. Nobody chooses or reads a 30-minute time, at the desk or on a link: every list, message and page gives the hours of the shift. The database still keeps a half hour on the booking, for forecasts, and chooses it itself.
5. **Read-back pop-up**, centred and medium-sized: mobile, name, date, provider, shift. The staff member reads it aloud and taps Confirm. The consent line is shown here with a tick "Read out and agreed" that starts empty and is not needed to go on (see `07-platform-standards.md`, privacy; D-0341).
6. **Reference shown large**. The primary button is **Send on WhatsApp** (a wa.me link to the visitor's number with the organisation's template filled in). "Send to another number" is secondary. "Don't send" is a small text link. If a messaging provider is connected and the booking confirmation is switched on, the confirmation is also sent automatically.

**Rules**

- **No mobile number.** A side link "Book without mobile number" starts a fixed 10-second countdown before the form unlocks (#6). The booking attaches to an anonymous person and is flagged. The data discipline report counts these per user.
- **Source.** Every booking records its source counter and user (or booking link), so a booking made at a touchpoint counts as that touchpoint's lead.
- **Same-day buffer.** Same-day bookings of a shift close B minutes before it ends (Default 30, #34; D-0380). After that the screen says to issue a walk-in instead. This stops walk-ins being disguised as pre-bookings.
- **Caps.** The shift's pre-book cap decides whether a booking is allowed at all (hard or soft). Bracket fill never blocks.
- **Cancel or move.** Front desk can cancel a booking (with a reason from the list) or move its date or provider. Both are logged. A cancelled shift cancels its bookings and opens a call list of the affected people (name, masked mobile, a wa.me button, a "reached" tick).

### 2.1 Bookings from a list (#58, D-0387)

For a sheet that somebody hands over. Bookings, "Book from a list"; it needs the permission to book.

1. **Upload.** The first row holds the column names: Mobile, Name, Date, Provider (in the company's own word) and Shift start. The start is needed only when the provider has more than one shift that day. At most 200 rows and 1 MB. A date is read in the order the branch writes it, or as 2027-01-31; a time as 09:00. A CSV file must be saved as UTF-8, so that every script stays readable. An empty sheet with the right names can be downloaded.
2. **Check.** Every row is read and checked: the number, the date, the provider, the shift, the cap, the same person twice. The rows with a mistake stand in a table with the reason in words. Nothing is saved.
3. **Confirm.** One question covers the list: did everybody agree to get messages? No answer is chosen beforehand. Then the good rows are booked together, all or none, after a second check in the database. A row that no longer fits stops the whole list and is shown. The answer of a list never undoes a no that somebody gave for themselves.
4. **Messages.** The booked people stand in a list with one WhatsApp button each, for those who agreed. A company that switched the automatic confirmation on gets it for these too, under the same rules as for any booking (07 §5).

---

## 3. Bracket fill: the expected rush per half hour

The priority is **accuracy** of the expected rush. Like seats at a cinema, each 30-minute bracket shows how full it is expected to be: to the front desk, to anyone who books, and (as colours only) to visitors on a booking link.

### 3.1 Formula, per bracket

- **Capacity** = bracket minutes ÷ the provider's median service time. The median comes from the last 30 days; use the provider's target time until 30 days of data exist. The first bracket of a shift loses the provider's usual late start: if a 9:00 shift's first Call Next usually happens at 9:15, then 9:00 to 9:30 holds 15 ÷ 13 = 1 (round down), not 2. Usual late start = the median, over the last 8 same-weekday shifts, of first call minus shift start (0 until 4 such shifts exist).
- **Booked arrivals** = bookings in the shift × the provider's show-up rate for that weekday (last 8 weeks; 100% until there is history), spread across brackets by how booked visitors actually arrive relative to their chosen bracket (the arrival drift measured by the Arrival vs bracket report).
- **Walk-ins** = the average walk-ins in that bracket on the same weekday over the last 4 weeks. Until 4 weeks of history exist, the shift's walk-in cap is spread evenly across its brackets (0 if no cap is set).
- **Carry-over** = visitors expected to be still waiting from the previous bracket (expected load minus capacity, never below 0).
- **Fill** = (booked arrivals + walk-ins + carry-over) ÷ capacity, shown in the fixed colours: **green** under 10%, **blue** 10 to 40%, **amber** 40 to 70%, **red** 70 to 99%, **black** at 100% and above. If capacity is 0, the bracket is black.

### 3.2 Today, live numbers replace estimates

The real waiting queue is the carry-over, brackets already past drop out, and capacity uses today's median once the provider has served 5 visitors today.

### 3.3 Explain, suggest, never block

- **Tap a bracket to see why**: "2 booked, about 2 walk-ins usual, 1 still waiting, provider usually starts 9:15."
- **Quieter suggestion.** When the chosen bracket is red or black, the form suggests the nearest bracket in the same shift that is amber or lower: "9:00 to 9:30 is full. 10:00 to 10:30 is quiet. Offer it?" The offer and whether the visitor took it are logged as prompt events.
- **It never blocks.** Only the shift caps decide whether a booking is allowed. There are no tenant-set per-bracket numbers.
- **Expected against actual.** A report compares the check-ins expected in each hour with those that came, so the owner can see remotely how far to trust the forecast (§3.5).

### 3.4 Worked example

| Bracket (Leena, Monday, capacity 2) | Booked | Usual walk-ins | Still waiting from before | Fill |
| --- | --- | --- | --- | --- |
| 9:00 to 9:30 | 2 | 2 | 0 | 200%, black |
| 9:30 to 10:00 | 0 | 0 | 2 | 100%, black |
| 10:00 to 10:30 | 0 | 0 | 0 | 0%, green |

Without the carry-over, 9:30 to 10:00 would look empty and the desk would send people into the tail of the 9:00 rush. (This example assumes no late start; with a 9:15 usual start, the 9:00 bracket's capacity is 1.)

---

### 3.5 Expected arrivals per hour (D-0325)

In the hour before a shift begins, QuDesk writes down how many check-ins it expects in each clock hour of it. Nothing that happens during the shift changes that number. When the shift itself is changed before it begins, the number is worked out again; a running shift that is changed keeps it up to its new end, and hours that are added get their own. A shift that is made, or moved to begin, within the hour or earlier is written down at once (within 15 minutes when a weekly pattern or an upload made it), for the hours that are not over. When a running shift goes to another provider, the hours that have begun stay with the first one and the rest is expected for the new one. A cancelled shift expects nobody.

- **Booked** = the bookings of the shift × the share of the provider's booked visitors who came on this weekday in the last 8 weeks (from 10 bookings on; everybody until then), spread over the hours in which they usually come, counted from the start of the shift (from 10 arrivals on; evenly until then).
- **Walk-ins** = the average of the provider's last 4 shift days on this weekday, in the same hours. Until there are 4 such days, the walk-in limit of the shift, spread evenly.
- **Actual** = the check-ins for that provider in that hour. An hour outside the shift in which somebody came counts with 0 expected.

Report 15 and Today show both side by side, for the same providers. Today shows the other check-ins (for a provider without a forecast, or only for a job) in their own colour. Hours before this rule began have no forecast and are not compared.

## 4. Booking links (visitors book themselves)

A booking link creates exactly the same booking as the desk does, so check-in does not change.

- The organisation creates any number of links in Settings, Booking links. Each has:
  - a label ("Instagram bio", "Google profile", "Website", "WhatsApp status");
  - a scope: the whole branch, or one provider;
  - an on/off switch (Default off, #64).

  The address is `/b/<code>`: a random code of 32 bytes and nothing else, no internal ID and no name of the organisation (D-0482). Only its SHA-256 is stored: the full address is shown once, with a QR code, when it is made. A new address ends the old one; a short code from before D-0383 (`/b/<organisation>/<code>`) works for 30 days more at most. No short code is made any more.
- **Visitor flow**:
  1. Mobile number.
  2. One-time code, only if switched on.
  3. Name.
  4. Date.
  5. Provider and shift, showing the hours, the online places left and one colour for how busy it looks, with no counts (D-0380). When the chosen shift looks full, the quietest other shift that day is offered.
  6. A consent line, then Confirm.

  The page carries the company's logo and, when the branch has one, its phone number.

  The success page shows the reference large with a "Send to my WhatsApp" button (a wa.me link to the visitor's own number).
- **One-time code** can be switched on only when the organisation has connected SMS or WhatsApp API, and it picks the channel (#65). Trying to switch it on without a connection shows: "This needs an SMS or WhatsApp connection. Set it up in Settings, Messaging, then turn this on." The switch stays off, and the server refuses the change too.
- **Spam guards, always on** (they stay on even when the one-time code is on):
  1. A separate online cap per shift, so link bookings can never use up the desk's quota.
  2. At most 2 link bookings per mobile per day.
  3. A Cloudflare Turnstile check on Confirm, and before every one-time code (D-0381). When it does not load, the page says so and offers "Try again" and the branch's phone number (D-0382). Without its keys the page says online booking is not open and takes none (D-0256).
  4. Limits that follow the mobile number (D-0381): 3 codes in 15 minutes and 8 in 24 hours, 10 refused tries an hour from one address and 40 from all of them, one booking of the same shift from one press. One internet address stands for very many phones, so its own limits are only a high ceiling: 600 page loads a minute and 600 confirmations an hour.
  5. All one-time codes of a company together: at most 200 per branch in 24 hours, because each costs money (D-0381).

  Link bookings carry an "Online" badge at check-in.
- **Privacy.** Without a one-time code, the public page never lists names already registered under a mobile; anyone typing a number would otherwise see that household's names. The visitor types their name, and the front desk matches it to the existing person at check-in. With a verified code, the page may offer the names already under that number.
- **Source.** Each link's label is recorded as the booking source for the Bookings by source report.
- Not in this build: visitor self-cancel or reschedule through the link.

---

## 5. Arrival: check-in, walk-in, the token

Check-in is the only moment a token is born, and it starts the clock for every timing metric.

### 5.1 Check-in of a booking

1. The front desk's default tab is "Booked, not checked in" for today. Search by reference, mobile or name. Same-name results show the provider and the last 4 digits of the mobile so staff can tell them apart.
2. Optional read-back, then one tap: **Check in**.
3. If the booked provider is no longer on shift, the screen offers the providers on shift now.
   - The visitor accepts: they are checked in with that provider, and the booking is marked "switched".
   - The visitor leaves: the booking is marked "showed, declined another provider", which never counts as a no-show.

### 5.2 Walk-in

- Uses the same mobile-first form, fixed to today. Each provider shows walk-in places left.
- A hard block stops the walk-in. A soft block warns, asks for a reason and logs the override.
- Only the front desk issues walk-in tokens (#33). Touchpoints and pipelines cannot (pipeline entry counters issue only P-series tokens, section 10).

### 5.3 Overrun check before the token prints (#37)

When the projected finish for the chosen provider is later than their shift end plus the shift's overrun limit (Default 15 min, #38), the desk sees a check before the token is issued:

> Leena would finish at 1:28 PM, 13 min past the limit. Arjun can serve this visitor by about 1:00 PM.

- Projected finish = now + (waiting tokens + 1) × the provider's typical time (`04` §5.1).
- Only providers in the same hall who can finish within their own limit are offered.
- If none can, the desk gets a one-tap booking for the provider's next shift (the next one with a free place; the message names its day and hours): a walk-in is booked there, somebody with a booking is moved there. No token prints (D-0388).
- The offer and the visitor's answer are logged.

### 5.4 The token screen

It appears full screen right after check-in or walk-in and shows:

- the token number, large, with the provider, counter and hall;
- a headcount stepper (default 1). A visitor with two companions is headcount 3. Headcount feeds hall occupancy, not the queue;
- the estimated wait, shown as a range. The calculation is people ahead × the provider's typical time (`04` §5.1; the target with no history). For Leena at 13 min with two ahead that is 26 min, shown as "about 20 to 30 min". The range is the estimate rounded down and up to the nearest 10 minutes (0 ahead shows "about 0 to 10 min");
- the token prints automatically if the organisation turned that on;
- the Send on WhatsApp (wa.me) button with the token template, as secondary.

### 5.5 Direct token

When a visitor walks straight up to a service counter, the provider taps Direct token. The name is optional, and the number comes from the D-series. The entry goes straight to In service and carries a Direct badge on every counter's screen.

---

## 6. The provider screen and calling

The provider sees one large centred button, and which button it is depends on where the current token sits in its call cycle. The dangerous click is never the big one.

1. **Call Next** calls the first waiting token.
   - The TV shows it and the voice plays.
   - The service timer starts.
   - A 60-second Undo appears at the top.
2. **Grace window**, fixed at 3 minutes (#31). During it the big button is **Call Again**, and Call Next moves to the side, so a provider cannot skip a visitor by reflex.
3. **Call Again** re-announces the token, adds one recall (the TV shows "Recall 1, 2, 3") and restarts the timer.
4. After **N recalls** (Default 3, #28) the big button becomes **Move back and call next**. The token rejoins K places back (Default 3, #29) and the next token is called in one tap.
5. After **M move-back cycles** (Default 2, #30) the token goes to the **Missed** list. A queue operator can still call it by typing its number.
6. If the grace window ends with no recall, the visitor is assumed to have arrived at the counter. The big button is now **Finish and call next**, or **Finish** when nobody waits (D-0300). Finish alone is always beside it, so a provider can end a service without calling anybody.
7. **Every press says whom the screen was showing** (D-0303): the visitor at the counter, and for a call also the next one. If the queue has moved on, because somebody else pressed first, the press is refused, the screen reads the queue again and says so. Two people at one counter can never call two visitors by accident.

A token only reaches Missed after N recalls repeated over M move-back cycles. Every arrow is one event, and Undo reverses any of them within 60 seconds.

```
Waiting ──Call Next──> Called ──(3 min, no recall)──> In service ──Finish, or the next call──> Served
                         │  ▲
                Call Again (recall +1, max N)
                         │
             after N recalls: Move back and call next
                         ▼
        Waiting (K places back, cycle +1) ── after M cycles ──> Missed ──manual call──> Called
```

**Service time** runs from the last call of a token to Finish, or to the next call on that counter. When a checkout or the nightly close ends the service, nobody pressed at its end: the visit counts as served, and its length is low-confidence. Undo reverts the state and the TV and writes a reversal event, so an accidental click never enters the averages.

**Low-confidence services.** Some services are phantoms: the visitor never came, nobody recalled, and the grace window quietly started a service. A service that began by grace straight after a recall is flagged low-confidence and kept out of the median.

**Two shifts at one counter** (D-0301). The running shift keeps the counter until it ends. The next provider may start up to 30 minutes early, but only while the running shift has nobody at the counter and nobody waiting. A shift past its end keeps the counter inside its overrun time while its own visitors wait, but only until the next shift begins. Each shift calls its own visitors; those left over from a shift that has ended or was cancelled stand in the line of whoever has the counter. The provider who called a visitor can always finish that visitor, also after their shift has ended.

**Side panel.** This counter's waiting list with labels (returning, transferred, direct), internal tags and wait so far. Tapping a token to call it out of order is a per-user permission (#58, Default off), and the out-of-order call is logged.

**Stats strip.** Today's median, the 30-day median (once 30 services count), and the organisation-set target for this provider (#52). Each is coloured against the target: green at or under target, amber up to 25% over, red beyond.

**Message the operators** (#21). Preset messages plus free text. The presets are:

- "No more walk-ins for me today"
- "Taking 10 minutes"
- "Send returning {person_plural} next"

A message reaches every operator of this provider's hall as a banner showing who sent it and when. This replaces any provider-side hard block (#20: providers cannot block walk-ins themselves).

**Overrun banner.** When the projection says the provider will finish past their limit: "At your current pace you finish about 40 min after shift end." When the typical time is still the target, it says "At the target of 13 min each". With nobody waiting there is no overrun, also after the shift has ended.

---

## 7. Returning visitors, transfers, the last-visit guard

A token can move ahead of Call Next order only three ways: a returning label, a transfer, or a manual call. Each is guarded and logged.

### 7.1 Returning visitor

A visitor goes back to a provider after a touchpoint or pipeline (for example back from document check to finish the service).

- Offered only for a token that has been served at least once today.
- The operator picks "Returning from …". The choices are built from the organisation's own touchpoint and pipeline counters, never hard-coded.
- The token is inserted P places after the one in service (Default 2, #35). The TV and lists show the label.
- It returns to the same provider by default. The operator can change the provider.
- A manual call of an already-served token forces a "Returning from" choice first.

### 7.2 Wait-gap prompt (#36)

The operator sees a prompt when one provider's projected wait is X minutes longer than another on-shift provider's in the same hall (Default X = 30).

- Projected wait = visitors waiting × that provider's typical time (`04` §5.1).
- The prompt says how many to offer and starts from the back of the queue, because those visitors save the most time. Example: "Leena 130 min, Arjun 10 min. Offer up to 5 from the back of Leena's queue." (10 waiting × 13 = 130 min; 1 waiting × 10 = 10 min; moving 5 gives 65 vs 60, moving 6 would give 52 vs 70.)
- "Up to" is the largest number that keeps the receiving provider's wait at or below the sending provider's.
- It shows once, then again only if the gap is still there 15 minutes later.

### 7.3 Overrun prompt during the shift (#37, #38)

- It fires when somebody waits and projected finish = now + (waiting × typical time) is later than shift end + the shift's overrun limit (Default 15 min), and another provider in the same hall can take visitors within their own limit.
- The operator sees "Arjun will overrun by about 40 min" with the same back-of-queue offer.

### 7.4 Doing the transfer

1. The operator works down the waiting list, asks each visitor, and taps **Move to Leena**.
2. The last-visit guard runs on each one (below), and the visitor decides.
3. The token number does not change.
4. The entry lands in the new queue by its **original check-in time**.
5. It is labelled "Transferred" on operator screens only, never on the TV.
6. Every offer and answer is logged.

### 7.5 Last-visit guard

A pop-up with a fixed 5-second countdown before a transfer can be confirmed (#40).

| Rule | Fires when | Why | Default |
| --- | --- | --- | --- |
| Continuation | The visitor was served by their booked or current provider within D1 days | A follow-up belongs with the same provider | 7 days (#39) |
| Switched away | The visitor was served by the target provider within D2 days | They may have chosen to leave that provider, and won't say so at the desk | 30 days (#41) |

The pop-up names both providers and dates. Overriding it is allowed and logged, so the Transfers report shows who ignores it. The check reads the whole organisation's history, across branches.

---

## 8. Hall occupancy and provider pressure

Occupancy = total headcount of tokens waiting in a hall ÷ its seats. It is the one number that tells a remote owner the waiting area is overflowing. Example: 60 tokens with 95 people in a 100-seat hall is 95%.

- **What counts.** A token's headcount counts while its entry is Waiting or Called. It leaves the hall when the token goes In service, and comes back if the visitor returns to a queue. (Builder's call: companions usually go to the counter with the visitor.) Touchpoint and pipeline visitors do not count. Every screen uses this one count (`private.hall_occupied`, D-0308).
- **Colours** are fixed: green under 10%, blue 10 to 40%, amber 40 to 70%, red 70 to 99%, black at 100% and above (#18, #19).
- **Shown as** a top-view seat map with filled seats plus the percentage.
- **Who sees it.** Queue operators and admins always. Providers only if the organisation turns it on (#16). A provider sees other providers' waiting counts in a shared hall only if turned on for that provider (#17).
- **Pressure alert.** When the hall is red or black and this provider holds more than 50% of the waiting tokens, their screen shows: "18 {person_plural} are waiting for you. Please pick up the pace." It shows at most once per 15 minutes.

---

## 9. Touchpoints

Touchpoints exist to measure where visitors go after the provider, so they do one thing: tap a checked-in token.

- Search today's checked-in tokens only, never bookings.
- One tap logs "visited Document check at 10:42". Repeat taps are allowed, and each one is an event.
- Reprint a lost token, if the counter allows it (#48).
- Book a future token (#32, Default on). The booking is attributed to that counter as a lead. This is the "the provider you need is only in tomorrow, book it now" case.
- No check-in and no walk-in at touchpoints (#33).

The value is the onward-visits (capture) report: for each provider, what share of their visitors reach each touchpoint and pipeline. A provider whose visitors rarely reach the add-on counter is a conversation to have, and the data makes it a fact instead of a hunch.

---

## 10. Pipelines

A pipeline is a mini-queue of its own: a job moves through 2 to 5 named stages while the visitor waits for Ready. In the demo tenant the pipeline is "Kit issue", and the visitor never talks to the preparation staff.

### 10.1 Demo setup

The pipeline "Kit issue" has three stages: **Yet to start**, **Preparing**, **Ready for collection**. Its entry counter is "Issue desk" (a pipeline counter), and its stage counter is "Preparation".

1. **Entry counter** finds the token by number, mobile or name. Same-name matches show the token and mobile together. If the organisation allows it, the counter also shows today's visit trail (#42) and "last visit 12 days ago with Arjun" (#43).
2. Any charging happens in the tenant's own billing software. QuDesk does not bill; it only records stages.
3. **Send to {pipeline}** creates an order at the first stage, stamps the order time and clears the screen for the next token.
4. **Stage screen** lists orders first in, first out, with the oldest on top.
5. **Start** moves the order to the middle stage ("Preparing") and opens a stopwatch (minutes and seconds) with the visitor name, token and mobile (masked by permission).
6. **Ready** moves the order to the done stage.
   - It prints the pickup slip (if the organisation enabled it).
   - The token shows in the Ready column on the pipeline's TV for 3 minutes (#47, Default 3).
   - The automatic "ready" message goes out if messaging is connected.
7. **Collected** is an optional tap on the Ready list. It is never required and gives a true pickup time when used.

**P-series.** The entry counter can also issue a P-series token to a visitor who came only for the pipeline (Builder's call, see `02-core-model-and-labels.md` 6.1).

**TV columns.** One column per stage. The organisation can hide the first column (#45). Pipeline counters can share one TV (#46).

### 10.2 General pipeline rules

- 2 to 5 named stages in a straight line: no branches and no skipping. Each press moves the order to the next stage ("Move to {next stage}"; the first move is labelled Start and the last Ready). The last stage is always the done stage, which prints and starts the idle timer.
- Entry counters: the counters allowed to send a visit into the pipeline. They can be any staffed counter: a pipeline counter, a service counter or a front desk. A service counter or front desk then shows "Send to {pipeline}" as a secondary action, never as the big button.
- Optional capacity: the maximum number of open orders. Going over it shows a warning but does not block.
- Stages are rows the organisation edits in Settings. Once a pipeline has orders, editing its stages creates a new version, so old reports keep their meaning.
- A visit can have a second order later in the day. Each order keeps its own stage times.
- The stamps (order created, each stage advance, ready) give the pipeline report its order-to-start, start-to-ready and total times, without anyone typing a number.

---

## 11. Checkout rules

A visit closes one of three ways, and its recorded checkout time is always the last real activity, never the moment the system noticed.

| Trigger | When it fires | Applies to | Recorded checkout time | Outcome |
| --- | --- | --- | --- | --- |
| Manual | Front desk taps Check out | Any open visit, including urgent exits before service | Now | Complete if served, otherwise incomplete ("left before service"). A visitor called more than 3 minutes earlier counts as served (D-0300) |
| Idle timer | X hours after the last activity (Default 2 h, #49) | Only when the last activity was a touchpoint tap or a pipeline stage. Never while Waiting, Called or In service, and never when the last activity was check-in | The last activity's time | Complete if served, otherwise incomplete (D-0058) |
| Day-end sweep | Daily at 11:59 PM branch time (fixed time, #51; on by default, each branch has its own switch to turn it off, D-0141, D-0240) | Every visit still open of a business day whose 11:59 PM has passed. A visit whose shift still runs then, its overrun time included, is left alone and closes 2 hours after that shift ends (D-0309) | The last activity's time | Complete if served at least once, otherwise incomplete |

A visitor who checked in and left silently stays open until the day-end sweep. Incomplete visits are kept out of timing averages and get their own Walked out report: count, wait before leaving, and provider. (Builder's call: a visitor who waited 90 minutes and left is the most expensive event of the day, and dropping them would make the reports look healthiest on the worst days.)

Which shift counts for the close (D-0309): every shift of the line the visitor stands in, at its newest hours. When the visitor's own shift was changed or cancelled, that provider's other shifts of the day count too, because it may have moved to another counter. A visitor in no line, with a job in work, or whose cancelled shift has none over the same hours in its place, waits for the last shift of the branch. Two hours become longer when the shift's overrun limit is longer. Somebody who came after 11:59 PM has at least 2 hours. Nobody is carried into the next business day: the last moment is one minute before it begins. A close that a manager reversed stays reversed until the next 11:59 PM.

The day-end sweep also:

- marks still-booked bookings as no-shows, by the same time rule, also where the branch switched the close off;
- moves Missed tokens to closed;
- re-spaces the queue keys.

---

## 12. Displays, the TV app, voice, screen health

A display is a paired device bound to counters. It shows and speaks calls, and every bound counter can see at a glance whether its TV is alive.

- **Pairing.** The TV shows a 6-digit code (valid 15 minutes) and a QR code. An admin enters the code in Settings, Displays and picks the counters it serves. Only wrong codes count: ten in 15 minutes stop that person for the rest of them (D-0389). No staff login ever happens on a TV. The TV then holds only a long random device secret, and the database stores its hash. Unpairing revokes it at once.
- **Layouts** (organisation picks one per TV, #22):
  - current calls large, with the next five below (Default);
  - one column per provider;
  - the pipeline board.

  Recall counts ("Recall 2") and the Returning label show automatically. Transferred and internal tags never show.
- **Voice** in each visitor language that is on, from recorded clips, never live text-to-speech: "Token number 23, please go to Desk 2". It plays in each language the organisation turned on, repeated per the display's count (Default 1). Names are never spoken.
  - The clips are numbers 1 to 999, "Token number", "please go to", "Recall", the letters for the D and P series, and one clip per counter name.
  - Counter name clips are recorded or uploaded by the organisation. Until one exists, the voice says "counter" plus the counter's number.
  - The browser needs one tap on a new TV before it may play sound; the TV page asks for it.
- **Privacy default:** token numbers only. Masked names (the first 3 letters, "Meh…") are an organisation opt-in per display, audited. Phones and internal tags never reach a TV.
- **Screen health chip** in the top bar of each bound counter: "TV online", "TV offline 12 min", or "TV last online yesterday 9:14 PM". A heartbeat is sent every 30 seconds. The branch manager gets an in-app alert after 5 minutes offline, plus SMS or WhatsApp if connected.
- **Offline calls are not replayed.** Calls made while a TV is offline are not played when it reconnects, because a late voice call sends the wrong person to the counter. The TV redraws the current state instead.
- **Recovery.** A TV reconnects by itself within 30 seconds of the network returning, and after a power cut it reopens on its own (on Android 10 and later once "Display over other apps" is allowed for it, D-0404). It keeps the built-in voice, so it speaks on when only the file store cannot be reached, and at once after a restart (D-0401).

---

## 13. Printing

Everything prints under the letterhead of its branch (Settings, Letterhead; D-0463). There are two print templates, the queue token and the pickup slip, and any counter with permission can reprint.

| Template | Prints when | Contents (each field has its own switch) |
| --- | --- | --- |
| Queue token | Automatically at check-in and walk-in (organisation switch, #59) | Organisation name and logo, token number large, provider, counter, hall, date and time, people ahead, estimated wait as a range (#60), booking reference if any, header and footer text, optional QR |
| Pickup slip | At Ready (#61) | Token number and visitor name large, "Received" and "Ready" with their times, "Took" from received to ready (#62, can hide; D-0400), instructions text (#63), optional QR |

- **Paper and printer.** 80 mm thermal paper. Print through the browser to the counter PC's thermal printer, with Chrome in kiosk-printing mode so no dialog appears (Builder's call). The print page is a plain HTML layout sized for 80 mm (72 mm printable width) with no external assets.
- **QR on prints** (#66, #67): one switch for all prints. The organisation pastes any link (review page, feedback form, website). The QR encodes a QuDesk short link (`/q/<code>`) that redirects to that link, so the destination can change without reprinting anything, and scans are counted per branch. The code is 32 bytes, a new one per branch and month; it works to the end of the next month (D-0383). When it cannot be registered, the print goes out without a QR (D-0482).
- **Print content.** Each template has a switch per field, header and footer text, and a logo. There is no drag-and-drop designer: on 80 mm paper that is weeks of work for little gain.

---

## 14. Messaging

wa.me links (a staff tap) and printing work for every organisation out of the box. An organisation that connects an SMS provider or the WhatsApp Business API also gets automatic sending. Email to visitors is off.

| Message | Trigger | Without a connection | With SMS or WhatsApp API connected |
| --- | --- | --- | --- |
| Booking confirmation | Booking confirmed | wa.me tap | Sent automatically |
| Token issued | Check-in or walk-in | Printed token, optional wa.me tap | Sent automatically |
| You are X away | Queue position reaches X (#56, Default 3) | Not possible | Sent automatically (#55) |
| Ready for pickup | Ready tapped | TV and pickup slip | Sent automatically |
| Booking-link one-time code | Visitor opens a booking link with the code on | Not possible; spam guards only | Code by SMS or WhatsApp (#65) |
| Provider to operators | Provider sends | In-app | In-app |
| TV offline | 5 minutes without a heartbeat | In-app to the branch manager, by email if switched on | Also to the manager by SMS or WhatsApp, if switched on (D-0446) |
| Staff sign-in code | A staff member asks for it by mobile | By email | Code by SMS or WhatsApp to a confirmed mobile, if the organisation chose a channel (D-0444) |

- **Connections** live in Settings, Messaging. The organisation pastes its own provider keys, picks the channel per message type, and pays the provider directly. Keys are stored encrypted server-side, are never sent to the browser, and are shown masked after saving.
- **The toggle guard.** Until a provider is connected, every automatic-message switch stays off. That includes "You are X away", automatic confirmations, token messages, ready messages and the booking-link code. Trying to turn one on shows: "This needs an SMS or WhatsApp connection. Set it up in Settings, Messaging, then turn this on." The switch stays off, and the server refuses the change even if called directly.
- **Regulation.** SMS in India needs DLT registration of the sender name and every template. WhatsApp API needs Meta business verification and pre-approved templates. Each takes days to weeks per organisation, so the Messaging page shows a checklist for it and a template ID field per message, for WhatsApp with the language the text was approved in (D-0442).
- **Integrations.** Build exactly one SMS provider and Meta's own WhatsApp Cloud API, behind one adapter interface.
- **Templates.** One per message type, in each visitor language, with the placeholders `{name}`, `{ref}`, `{provider}`, `{date}`, `{bracket}`, `{token}`, `{position}`, `{counter}`, `{organisation}` and `{branch}`. The same templates fill the wa.me links (#5, #54).
- **Consent and limits.** Automatic messages go only to a mobile with recorded consent. Consent is captured by a tick at booking or check-in, or by the tick on the booking link; no screen ticks by itself (D-0341). Each message kind is sent at most once per booking or visit. Quiet hours run from 9 PM to 8 AM branch time (fixed) and hold non-urgent messages until morning; one-time codes ignore quiet hours. A message is dropped when what it says is no longer true: codes and "X away" after 10 and 30 minutes, others after a day, and any whose visit, booking or job ended. Its content is emptied once it is sent or dropped (D-0441).
- **STOP.** Whoever replies STOP by SMS or WhatsApp gets no automatic message from that organisation from then on, also not one that already waits. A one-time code that somebody asks for before a booking still comes: without it that number could never book again; the delivery log says "replied STOP". The desk and the booking page promise this only when a reply has really come in on every connected channel (D-0443).
- Email is used only for staff sign-in codes and staff notifications (07 §3.9).

---

## 15. Front desk views, tags, undo

**Front desk tabs.** The default tab is "Booked, not checked in", because that is who walks up most often; check-in from it is one tap. The tabs are:

- Booked, not checked in;
- All bookings today;
- Checked in;
- In hall now;
- one "Last seen at {counter}" tab per touchpoint and pipeline counter, built from the organisation's counter list;
- Incomplete;
- Missed.

**Live strip.** Today's branch median service time, each provider's median, and hall occupancy.

**Visit trail.** Tap any token to see its whole day: booked (when and by whom), checked in, each call and recall, service start and end, transfers, touchpoint taps, pipeline stages and checkout.

**Internal tags** (#53). An organisation-defined list with a name and colour (for example VIP, Senior citizen, Priority, Follow-up). Front desk, queue operators and providers can set them. They are never printed and never shown on a TV.

**Undo everywhere.** Every state-changing action shows a 60-second Undo to the user who did it. Undo writes a reversal event, so the audit trail stays append-only. After 60 seconds, only a branch manager can correct an action, with a mandatory reason. The correction is also a reversal event and is audited.
