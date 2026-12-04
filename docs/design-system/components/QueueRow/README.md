# QueueRow

One visitor in a service point's own waiting list: ticket, name (if enabled), tags, journey, wait band and Call.

**You provide:** `qd-row` with the ticket chip, main block (name, tags, journey or meta), WaitBand and a small Call button; `is-selected` on the next to be called.

- Agents never see phone numbers. Oldest wait first unless priority tags reorder.
