# AlertButton

Coloured buttons that raise an alert between counters ("Taking too long", "Help needed"), plus the short text reply.

**You provide:** `qd-alert` with the tenant's colour in `--alert` (defaults `alert-red`, `alert-blue` via `qd-alert--blue`), the label, and a reply input + Send button where the alert is received.

- The colour is tenant-chosen; the text is always white, so only offer colours dark enough for 4.5:1 with white.
- Never use wait-band colours for alerts.
