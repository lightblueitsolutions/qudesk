# Approvals

When something may go live is decided by one rule: "The only approval rule" in `CLAUDE.md` (D-0248). A line in this folder is a note of a yes that the owner already typed. It is never the yes itself.

The check on pull requests into `main` (`scripts/check-tier-c.mjs`) looks for the card id of the pull request in this folder. After the owner's typed yes to a milestone's card, and not before, one line is added to `release-cards.md`:

`TC-P2M1-01 · Approved · <date> · <where the owner typed yes> · pull request <number> at <version>`

The number after `P2M` is the milestone, the last two digits the card. It covers that pull request at that version and nothing else. The next milestone's line change also turns this one into "Ended".

The check does not compare the pull request or the version, and it asks for a card only when certain folders are touched. A green check is not a yes.

`ended-cards.md` lists the cards of the first build. They approve nothing any more.
