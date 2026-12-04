# StatCard

A KPI tile for reports, the queue manager and the owner digest: label, big figure with unit, and a comparison line.

**You provide:** `qd-card qd-stat`, the label, the value with units in `<small>`, and a delta line marked `is-worse` / `is-better`.

- Compare against the same counter on other days or other locations, as the line says. Lower waits are better: an increase is `is-worse`.
