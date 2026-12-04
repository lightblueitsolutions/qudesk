# KanbanBoard

The queue manager's board: one column per "Last seen at {counter}", one card per visit.

**You provide:** `qd-kanban` of `qd-kcol` columns (title + count) holding `qd-kcard` cards (ticket, WaitBand, status line); `is-selected` for the focused card.

- Cards can be moved or called from here. Columns scroll independently; the list view is the same data as QueueRows.
