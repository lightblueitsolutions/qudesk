/**
 * When QuDesk's database or sign-in service cannot be reached (D-0288). That is never a
 * sign-out and never the fault of what someone typed, so it has its own answer everywhere:
 * one clear page that tries again by itself.
 */

/** The mark an error carries from the server to the error page; Next.js keeps a digest that is set. */
export const UNREACHABLE = "QD_UNREACHABLE";
export const RETRY_SECONDS = 10;
export const TROUBLE_TITLE = "QuDesk cannot be reached right now";
export const TROUBLE_TEXT = `This page opens again by itself: it tries every ${RETRY_SECONDS} seconds. You are still signed in, and nothing you saved is lost.`;

export class Unreachable extends Error {
  digest = UNREACHABLE;
  constructor() { super("The database cannot be reached"); }
}

interface Failure { code?: string; message?: string }

/** No answer, a gateway error, or the database refusing work: connection (08), resources (53), stopped or timed out (57), PostgREST without a database (PGRST00x). */
export function isTrouble(error: Failure | null | undefined, status?: number): boolean {
  if (!error) return false;
  return status === 0 || status === 502 || status === 503 || status === 504 || /^(PGRST00|08|53|57)/.test(error.code ?? "");
}

/** The database says there is no valid session: the token is not accepted, or there is none. */
export function isSignedOut(error: Failure | null | undefined): boolean {
  return !!error && /^(PGRST30[0-3]|42501)$/.test(error.code ?? "");
}

/**
 * The page the proxy answers with. It stands on its own (no script, no stylesheet, no
 * database), because the rest of the product may not be able to load.
 */
export function troublePage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="${RETRY_SECONDS}"><title>${TROUBLE_TITLE}</title></head>
<body style="margin:0;background:#f5f6fa;color:#1b1f2e;font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif">
<main style="box-sizing:border-box;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px">
<div role="alert" style="box-sizing:border-box;width:100%;max-width:400px;padding:24px;background:#fff;border:1px solid #d9dce6;border-radius:12px">
<h1 style="margin:0 0 8px;font-size:22px;line-height:1.3">${TROUBLE_TITLE}</h1>
<p style="margin:0 0 16px">${TROUBLE_TEXT}</p>
<a href="" style="display:inline-block;padding:12px 16px;border:1px solid #6b7186;border-radius:8px;color:inherit;font-weight:600;text-decoration:none">Try now</a>
</div></main></body></html>`;
}
