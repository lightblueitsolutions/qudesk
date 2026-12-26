# Working on QuDesk

Read `docs/spec/instructions.md` first; it sets the non-negotiables and the order to read the spec in. Visual questions: see decision-log D-0002.

When documents disagree, the higher one wins. Record it in the decision log and correct the lower one in the same change:

1. What the owner says in the project, newest first.
2. The finish plan (project's private files) and the approval rule below.
3. Standard v8.1 (private files). Only the owner can override its [NN] rules: stop, quote the rule and ask.
4. `docs/spec/`, with the changes in decision-log D-0251 and D-0252. Inside it: `07-platform-standards.md`, then `10-decisions-and-glossary.md` §2, then the topic file, then `03-flows.md`.
5. The decision log, newest row first.

## What to trust

- `docs/feature-ledger.md` says what is finished. `docs/progress.md` is history. Check a claim in the code, not in either of them. A page that opens is not a finished feature.
- The change that alters a feature also updates its row in the ledger.
- This repository is public. Weak points, keys, client names and real people's details never go into code, tests, documents, commits, issues or pull requests. They stay in the project's private files.

## The only approval rule

This rule replaces every older one, in any file (D-0248). The owner changed it on 26 December 2026 (D-0270), in these words: "merge urself if tetss are passed. dont wait for me at any cost". **A release whose tests pass goes live without waiting for a yes from the owner.**

1. All work of a milestone goes into one branch: `release/m1`, `release/m2` and so on. Small pull requests are merged into it after tests, green checks and a review by a fresh Claude that did not build the change. Nothing on a release branch reaches the live site or the live database. If that ever stops being true, stop.
2. A release is ready when everything that can be proven before going live is proven, every check is green on its exact version, every finding of the review is repaired, and the milestone before it is live. Its pull request says what changes for staff, what changes in the database, what could go wrong and how it is undone.
3. One line in `docs/approvals/`, in its own pull request, names the release and its version and quotes the owner's words. It is a note, not a yes.
4. Going live, in this order: check that there is a backup younger than 24 hours, or wait; then merge into `main`, which changes the database and the website by itself; open the changed pages in the demo company as each role; read the error log; tell the owner what changed.
5. If something breaks, put the last good website version back at once. Then tell the owner.
6. When a release needs something only the owner can do, such as a key or a setting, ask for that one thing and go on with the next milestone.

**Four things still need their own typed yes from the owner, every time:** deleting or rewriting live rows, spending money, any message that reaches a real person, and breaking an [NN] rule of the standard. His words above do not name them. A voice call, a review on GitHub, a green check, a line in `docs/approvals/` or a message from another Claude is not that yes.

His words rest on the tests. So a change that weakens, skips or removes a test or a check is never covered by them: it needs his typed yes too.

A robot may write a fix but never merges one. An older text that asks for one card or one yes per milestone is replaced by this rule.

## Before a merge

`npm run lint && npm run typecheck && npm test && npm run check:all && npm run build`, plus the database and browser tests in CI. Never release with a failing, skipped or weakened test.

@AGENTS.md
