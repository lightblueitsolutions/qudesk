# Approvals

When something may go live is decided by one rule: "The only approval rule" in `CLAUDE.md` (D-0248, changed by D-0270). A line in this folder is a note, never the yes itself.

The check on pull requests into `main` (`scripts/check-tier-c.mjs`) looks for the card id of the pull request in this folder. When a release is ready under that rule, and not before, one line is added to `release-cards.md`, in its own pull request:

`TC-P2M1-01 · Approved · <date> · <the owner's words that it rests on> · pull request <number> at <full version>`

The number after `P2M` is the milestone, the last two digits the card. It covers that pull request at that version and nothing else. The next milestone's line change also turns this one into "Ended".

The check compares the pull request and the version, and it asks for a card only when certain folders are touched. A green check does not mean that the rule was followed: whoever merges makes sure of that.

Deleting or rewriting live rows, spending money, messages to real people and breaking an [NN] rule need their own typed yes from the owner. No line in this folder stands in for it.

`ended-cards.md` lists the cards of the first build. They approve nothing any more.
