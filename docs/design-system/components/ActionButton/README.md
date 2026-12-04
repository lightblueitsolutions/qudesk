# ActionButton

The big counter actions — Call next, Record (Enter), Ready, Back — sized to be impossible to miss and quick to hit.

**You provide:** `qd-action qd-action--primary` (or `--secondary`, `--compact`), the label with its `{ticket}` placeholder filled, an optional `qd-action__sub` line, and a `qd-kbd` hint for its key.

- Exactly one primary big action per counter screen (Call next for agents, Record for desks).
- Bind the key shown in the hint (F2, ↵). After the press, show PressFeedback.
- Back is secondary and names where the visitor returns ("Back to Service point 2").
