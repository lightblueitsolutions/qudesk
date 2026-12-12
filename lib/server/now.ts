import "server-only";

/** The time this request is rendered at, for server components that compare dates. */
export async function requestTime(): Promise<number> {
  return Date.now();
}
