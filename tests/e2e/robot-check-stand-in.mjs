/**
 * Stands in for Cloudflare's answer on the second test server (playwright.config.ts), so that the
 * public booking page is tested from end to end without the internet. Only the token of the
 * test page passes. Never loaded by the app itself.
 */
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input instanceof Request ? input.url : input) !== "https://challenges.cloudflare.com/turnstile/v0/siteverify") return real(input, init);
  return Response.json({ success: new URLSearchParams(init.body).get("response")?.startsWith("e2e-person-") ?? false });
};
