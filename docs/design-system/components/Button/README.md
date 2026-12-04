# Button

Standard buttons for forms, toolbars and dialogs: primary, secondary, ghost and danger at three heights.

**You provide:** a `<button>` with `qd-btn` plus one variant (`qd-btn--primary|secondary|ghost|danger`) and optionally `qd-btn--sm|lg`; a short label (a renameable label key); an optional 16px icon before the label.

- One primary per view. Ghost for Cancel. Danger only for destructive actions, and only inside a confirmation dialog or next to the item it removes.
- Labels are verbs in sentence case. Disabled buttons use the `disabled` attribute.
