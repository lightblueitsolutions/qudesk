# Security review

A review of every public database function and route, completed in phase 10. Each phase adds its functions here as they are built.

| Function or route | Who may call it | Checks | Reviewed |
| --- | --- | --- | --- |
| `GET /api/version` | Anyone | Returns the build commit only; no session, no data | Phase 0 |
