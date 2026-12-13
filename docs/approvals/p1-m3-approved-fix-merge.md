# Approved Sentry fixes merge themselves

Owner's words (voice call, 13 Dec 2026, 21:06 IST, message cmsg_01PdUnmY85aLQdsZpY83BEVPJ5zXy2UZEhhXMfPxSs2G5h):
"If it's uh, large, it will draft and wait for my approval. I approve and it immediately drafts uh, into production. I mean, merges into production. All three of them should be set like that."

TC-P1M3-01 · Approved · 13 Dec 2026 · Ibrahim, voice call message cmsg_01PdUnmY85aLQdsZpY83BEVPJ5zXy2UZEhhXMfPxSs2G5h · when the owner approves a held Sentry auto-fix pull request on GitHub (Approve on its latest commit), it merges to production by itself once CI passes. Fixes he has not approved keep the size, confidence, sensitive-area and daily limits. Automation and database files are never merged this way.
