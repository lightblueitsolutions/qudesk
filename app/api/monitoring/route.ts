/**
 * Error-monitoring tunnel (D-0153). The browser SDK posts its envelopes here, same origin,
 * so the CSP connect-src stays 'self' + Supabase. The handler forwards only the envelope
 * body to Sentry, for the server SDK's DSN; request headers and cookies are not forwarded.
 */
export { POST } from "@sentry/nextjs/tunnel";
