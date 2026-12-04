# PressFeedback

The toast shown after every counter press, confirming the record or saying why it was blocked.

**You provide:** the ticket, the counter, and the location time; `qd-toast--blocked` when the ticket is held at a forwarded counter.

- Appears within 100 ms, bottom-centre of the counter screen, stays 3 s. Success: "{ticket} recorded at {counter}". Blocked: "{ticket} is waiting at {counter}".
