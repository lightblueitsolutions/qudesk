import { z } from "zod";

/** A desk prompt that was shown and what was answered; the database writes both down (06 §3). */
export const promptSchema = z.object({ prompt: z.string().regex(/^[a-z_]{3,30}$/), offered: z.unknown(), answer: z.unknown() }).optional();
export type Prompt = { prompt: string; offered: unknown; answer: unknown };
