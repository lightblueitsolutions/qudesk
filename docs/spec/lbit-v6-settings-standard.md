# LBIT SaaS General Operating Standard v6 (draft), §8 only

> **Replaced. Kept as a record only.** QuDesk follows standard v8.1, which the owner keeps in the project's private files (D-0251). When something may go live is decided only by the approval rule in `CLAUDE.md` (D-0248); the approval lines of this old copy now point there.

Copied unchanged from the owner's v6 draft (2026-12-11). Only §8 applies to QuDesk for now (owner's instruction); see decision-log D-0155 to D-0161.

## §8 Settings Standard (added 6.0)

Applies to every product, at any stage: before a build, during it, or as a repair on a finished product.

### 8.1 Three headings, in this order

1. **Master Settings**: a heading only, never a page. It holds every settings screen that is a list of records.
2. **Rule Settings**: a heading only. It holds every settings screen that is a form of switches, limits and policies.
3. **Audit Trail**: its own heading and page.

Nothing else sits in the Settings menu. Day-to-day screens, personal profile, the setup wizard and the platform owner's console stay outside Settings.

### 8.2 Naming

- Only four screens carry the word Master, because other screens pick records from them: **Location Master, User Master, Role Master, Template Master**.
- Every other screen keeps its plain name in Title Case, for example Organisation Profile, Subscription, Terminology, Holidays, Attendance Rules.
- Never add "Master" to any other screen, and never invent a name to fit a pattern.
- Menu labels are fixed English. A tenant's Terminology changes the words inside pages, not the Settings menu labels, so every product's menu reads the same.

### 8.3 Order inside Master Settings

1. Organisation Profile
2. Subscription
3. Location Master
4. User Master
5. Role Master
6. Terminology
7. Template Master
8. Other shared lists, alphabetically (for example Booking Links, Document Types, Holidays, Incentives, Payment Modes, Tags)
9. Module lists, under a sub-label per module (for example Queue, Scheduling, Orders, Field, Customers)

Rule Settings uses the same module sub-labels, with a General sub-label first for rules that belong to no module.

### 8.4 Menu behaviour

- Each module sub-label opens and closes.
- A search box sits at the top of the Settings menu and finds any screen by name.
- The menu shows a screen only if the user's role has View on it. A user with no Settings access never sees the Settings menu. A user who opens a screen without access lands on the first screen they can view, never on a "no access" page.

### 8.5 Permissions

Every Settings screen has its own permission keys, named `<thing>.view`, `<thing>.manage` (create and edit) and `<thing>.delete`.

| Screen type | View | Create / Edit | Delete |
| --- | --- | --- | --- |
| List screens (Masters and other lists) | yes | yes | yes |
| Organisation Profile, Terminology, every Rule Settings screen | yes | yes (Edit) | no |
| Subscription | yes | no | no |
| Audit Trail | yes | no | no |

- **Subscription is View only for every tenant.** Plans change only in the platform owner's console. Any future self-upgrade is a button that leads to payment, not an Edit permission.
- Organisation Profile and Subscription default to Super Admin only.

### 8.6 Role Master grid

- Role Master shows one grid: every Settings screen as a row, with View, Create/Edit and Delete ticks per role.
- Ticking Create/Edit or Delete also ticks View. Removing View clears both.
- Super Admin is locked to everything and cannot be edited.

### 8.7 Terminology

- One Terminology screen holds every tenant-facing noun as a system key, with the default word, a singular, a plural and a Reset to default.
- Tenants rename words; they never add or delete keys. The product spec decides which keys exist.
- Every screen, email, message, export and report reads its nouns from Terminology. No noun is hard-coded. CI fails a build that hard-codes a listed noun.

### 8.8 Merging and logs

- When two screens hold the same kind of list, merge them into one list with a Type filter (for example message templates and notification templates in Template Master).
- Logs become a tab on the screen they belong to (for example a delivery log inside Template Master, privacy requests inside Audit Trail). Logs are never separate menu items.
- Settings that belong to one record, such as a location's hours or printing options, stay inside that record, not in the menu.

### 8.9 Changing an existing product

- First list every current settings screen with its new place and permission keys, so nothing is lost.
- Rename and move only; never drop a live setting or its data.
- Keep the product's own design system.
- Work on a new branch with a pull request, and no data loss. Going live: the approval rule in `CLAUDE.md`.

---
