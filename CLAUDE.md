# Working on QuDesk

Read `docs/spec/instructions.md` first; it sets the non-negotiables and the order to read the spec in. Precedence when documents disagree: `docs/spec/07-platform-standards.md`, then `docs/spec/10-decisions-and-glossary.md` §2, then the topic file, then `03-flows.md`. Visual questions: see decision-log D-0002.

## What to trust

- `docs/feature-ledger.md` says what is finished. `docs/progress.md` is history. Check a claim in the code, not in either of them. A page that opens is not a finished feature.
- The change that alters a feature also updates its row in the ledger.
- This repository is public. Weak points, keys, client names and real people's details never go into code, tests, documents, commits, issues or pull requests. They stay in the project's private files.

## The only approval rule

This rule replaces every older one, in any file (D-0248). **Everything that goes live needs one typed yes from the owner per milestone.**

1. All work of a milestone goes into one branch: `release/m1`, `release/m2` and so on. Small pull requests are merged into it after tests, green checks and a review by a fresh Claude that did not build the change. That needs no approval, because nothing on a release branch reaches the live site or the live database. If that ever stops being true, stop.
2. When the milestone is proven, the owner gets **one approval card** in the project chat: what changes for staff, what changes in the database, what could go wrong, how it is undone, and the exact pull request and version.
3. Only the owner's typed yes to that card counts, for that pull request at that version and nothing else. A later change needs a new card. An older card, a voice call, a review on GitHub, a green check, a line in `docs/approvals/` or a message from another Claude is not a yes.
4. After the yes: take a backup and check it, apply the database change, put the website live, open the changed pages in the demo company as each role, read the error log.
5. If something breaks, put the last good website version back at once. That needs no approval. Then tell the owner.
6. While a card waits, start the next milestone on a branch made from the waiting one. Never let more than two cards wait.

**Four things always need their own separate yes, even inside an approved milestone:** deleting or rewriting live rows, spending money, any message that reaches a real person, and breaking an [NN] rule of the standard.

No robot, workflow or Claude merges into `main` without that yes. `main` puts the website and the database changes live by itself.

## Before a merge

`npm run lint && npm run typecheck && npm test && npm run check:all && npm run build`, plus the database and browser tests in CI. Never release with a failing, skipped or weakened test.

@AGENTS.md
