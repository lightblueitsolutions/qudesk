# FormField

Labelled text inputs, selects, checkboxes and switches for setup and admin screens.

**You provide:** `qd-field` wrapping a `qd-label`, the control (`qd-input`, `qd-select`, `qd-check`, `qd-switch` with `is-on`), and optional `qd-help`. Add `qd-field--error` and put the error text in `qd-help`.

- Labels above controls, never placeholder-only. Help text says what the setting does, in one line.
- Lay settings out in a 2–3 column grid with `space-5` gaps; group with `h3` card titles.
