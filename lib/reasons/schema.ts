import { z } from "zod";
import { NOTE_LENGTH } from "./types";

export const pickedSchema = z.object({ id: z.uuid().nullable(), note: z.string().trim().max(NOTE_LENGTH) });
