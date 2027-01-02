/**
 * Stands in for the public list of stolen passwords (D-0483) on the test servers, so that no test asks the internet.
 * It holds one password. Never loaded by the app itself.
 */
import { createHash } from "node:crypto";

export const STOLEN = "Stolen-e2e-1";
const print = createHash("sha1").update(STOLEN).digest("hex").toUpperCase();
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith("https://api.pwnedpasswords.com/range/")) return real(input, init);
  return new Response(url.endsWith(`/${print.slice(0, 5)}`) ? `${print.slice(5)}:7\r\n` : "");
};
