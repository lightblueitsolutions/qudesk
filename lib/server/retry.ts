/**
 * One automatic retry (D-0304). The database gives up on one of two actions that stand in each
 * other's way; nothing of it was saved, so it is safe to send again. The action carries its own
 * client event id, so it can never count twice. Refusals and other faults are never repeated.
 */
const IN_THE_WAY = new Set(["40P01", "40001", "55P03"]);
const shortPause = () => new Promise<void>((done) => setTimeout(done, 50 + Math.random() * 150));

export async function withOneRetry<R extends { error: { code?: string } | null }>(send: () => PromiseLike<R>, pause: () => Promise<unknown> = shortPause): Promise<R> {
  const first = await send();
  if (!first.error || !IN_THE_WAY.has(first.error.code ?? "")) return first;
  await pause();
  return send();
}
