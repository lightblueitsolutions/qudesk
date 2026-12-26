import tvApp from "@/apps/tv-android/version.json";
import voice from "./voice.json";

/**
 * The files of the app that are too heavy for the code repository (D-0401): the built-in voice
 * and the TV app. They live in the public Storage bucket "app-files", written only by the
 * workflow "App files" on `main`. A name is never used twice, so a copy can be kept for good.
 */
export const APP_FILES = "app-files";

export interface VoiceFile { path: string; sha256: string; bytes: number; listBytes: number }
export const VOICE_FILES: Record<string, VoiceFile> = voice;

/** Every name the workflow may write. */
export const APP_FILE_NAME = /^(voice\/(en|ml)-[0-9a-f]{16}\.qdv|tv\/qudesk-tv-[1-9]\d{0,5}\.apk)$/;

export const appFileUrl = (supabaseUrl: string, path: string) => `${supabaseUrl}/storage/v1/object/public/${APP_FILES}/${path}`;

/** The TV app that belongs to this version of the code. It is there once it was built with the permanent key. */
export const TV_APP = { version: tvApp.name, path: `tv/qudesk-tv-${tvApp.code}.apk` };
