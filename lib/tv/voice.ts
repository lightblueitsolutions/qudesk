/**
 * TV voice (03 §12, 06 §8): recorded clips joined in order, never live text-to-speech.
 * "Token number" + "23" + "please go to" + "Desk 2", once per enabled language, repeated
 * per the display's count, and queued so calls never overlap. Names are never spoken.
 */

export type VoiceLanguage = "en" | "ml";
export interface VoiceCall {
  seq: number;
  number: number;
  /** Series or provider letter ("d", "p", "a"), or null for a plain number. */
  letter: string | null;
  counter_id: string;
  counter_number: number;
  recall: number;
}
export interface TenantClip { language: string; key: string; path: string }
/** One clip to play; `own` is the address of the organisation's recording, else it comes from the built-in voice. */
export interface ClipRef { language: string; key: string; own?: string }

/** Clip keys for a number: 1 to 999 are single clips; larger numbers are read digit by digit. */
export function numberKeys(n: number): string[] {
  const v = Math.max(0, Math.floor(n));
  if (v >= 1 && v <= 999) return [`n/${v}`];
  return String(v).split("").map((d) => `n/${d}`);
}

/** Languages that put the place before the verb ("Desk 2-lekku pokuka"), so the "go to" clip comes last. */
const VERB_LAST = new Set(["ml"]);

/** Clip keys for one call in one language. A counter without its own clip is "counter" + number. */
export function callKeys(c: VoiceCall, hasCounterClip: boolean, language = "en"): string[] {
  const token = [...(c.letter && /^[a-z]$/.test(c.letter) ? [`letter/${c.letter}`] : []), ...numberKeys(c.number)];
  const counter = hasCounterClip ? [`counter/${c.counter_id}`] : ["phrase/counter", ...numberKeys(c.counter_number)];
  const go = VERB_LAST.has(language) ? [...counter, "phrase/please_go_to"] : ["phrase/please_go_to", ...counter];
  return [...(c.recall > 0 ? ["phrase/recall"] : []), "phrase/token_number", ...token, ...go];
}

/** The organisation's own recording when one exists, else the built-in clip (lib/tv/built-in-voice.ts, D-0401). */
export function clipRef(base: string, language: string, key: string, tenant: TenantClip[]): ClipRef {
  const own = tenant.find((t) => t.language === language && t.key === key);
  return own ? { language, key, own: ownClipUrl(base, own) } : { language, key };
}

export const ownClipUrl = (base: string, clip: TenantClip) => `${base}/storage/v1/object/public/voice/${clip.path}`;

/** The full playlist for one call: each language in order, the whole set repeated `repeat` times. */
export function playlist(c: VoiceCall, opts: { base: string; languages: string[]; repeat: number; tenant: TenantClip[] }): ClipRef[] {
  const out: ClipRef[] = [];
  const times = Math.min(3, Math.max(1, opts.repeat));
  for (let r = 0; r < times; r++) {
    for (const lang of opts.languages) {
      const own = opts.tenant.some((t) => t.language === lang && t.key === `counter/${c.counter_id}`);
      for (const k of callKeys(c, own, lang)) out.push(clipRef(opts.base, lang, k, opts.tenant));
    }
  }
  return out;
}

/**
 * The voice cursor (03 §12, "offline calls are not replayed"). After a gap (first read, or
 * any failed read) the cursor jumps to the feed's newest call without playing anything;
 * otherwise every call after the cursor plays once, in order.
 */
export function takeCalls(cursor: number | null, gap: boolean, feed: { cursor: number; calls: VoiceCall[] }): { cursor: number; play: VoiceCall[] } {
  if (cursor === null || gap) return { cursor: feed.cursor, play: [] };
  const play = feed.calls.filter((c) => c.seq > cursor).sort((a, b) => a.seq - b.seq);
  return { cursor: Math.max(cursor, feed.cursor, ...play.map((c) => c.seq)), play };
}

/** Plays playlists one after another; a new call waits for the one before it to finish. */
export class VoiceQueue<Sound> {
  private chain: Promise<void> = Promise.resolve();
  private pending = 0;
  constructor(private readonly load: (clips: ClipRef[]) => Promise<(Sound | null)[]>, private readonly play: (sound: Sound) => Promise<void>) {}
  get busy() { return this.pending > 0; }
  enqueue(clips: ClipRef[]): Promise<void> {
    this.pending++;
    const run = async () => {
      for (const s of await this.load(clips).catch(() => [])) {
        // A missing clip is skipped; the screen still shows the call.
        try { if (s) await this.play(s); } catch { /* the next one */ }
      }
    };
    this.chain = this.chain.then(run).finally(() => { this.pending--; });
    return this.chain;
  }
}
