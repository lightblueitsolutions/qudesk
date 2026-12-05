/**
 * New-update detection (07 §3.4, ux-spec §4.9, D-0100). Pure helpers shared by the
 * update pill on signed-in pages and the TV's quiet reload.
 */

/** How often a page asks /api/version for the deployed commit. */
export const VERSION_POLL_MS = 60_000;

/** A TV reloads only after this long with no new call on its board. */
export const TV_QUIET_MS = 20_000;

/** True when the deployment now live differs from the one this page was built from. */
export function isNewBuild(builtSha: string, liveSha: string | null | undefined): boolean {
  if (!builtSha || builtSha === "local") return false;
  if (!liveSha || liveSha === "local") return false;
  return liveSha !== builtSha;
}

/**
 * A TV picks up a new build by reloading itself, but only when nothing is lost:
 * online, no announcement playing or queued, no call outline showing, the last call at
 * least TV_QUIET_MS ago, and sound that starts without a tap (a plain browser that
 * needed a tap would come back silent). Missed calls are never replayed after the
 * reload, because the voice cursor starts fresh (06 §8).
 */
export function tvMayReload(s: {
  stale: boolean;
  online: boolean;
  speaking: boolean;
  flashing: boolean;
  lastCallAt: number | null;
  now: number;
  soundNeedsTap: boolean;
}): boolean {
  if (!s.stale || !s.online || s.speaking || s.flashing || s.soundNeedsTap) return false;
  return s.lastCallAt === null || s.now - s.lastCallAt >= TV_QUIET_MS;
}
