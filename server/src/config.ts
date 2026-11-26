// The day's settings and people, from a local JSON file (said-and-done.config.json, not in git:
// it holds real Telegram ids). said-and-done.example.json shows the shape with made-up ids.

import { readFileSync } from 'node:fs';
import type { DayConfig } from './core/context.ts';
import type { KidConfig } from './core/day.ts';
import type { PersonConfig } from './core/roster.ts';
import { STT_LANGUAGES, type SttLanguage } from './stt-groq.ts';

export interface AppConfig {
  day: DayConfig;
  people: PersonConfig[];
  kids: KidConfig[];
  /** Language of her voice: "auto" (default, on-device stt-local as before), "ru" (the same), "en" (Groq, cloud). */
  sttLanguage: SttLanguage;
  /** English engine: "groq" (default) or "local-then-groq" = parakeet v2 on this Mac, pinned repo + revision, Groq only on failure. */
  sttEnglish: SttEnglish;
}

export interface SttEnglish {
  engine: 'groq' | 'local-then-groq';
  localModel: string | null;
  localRevision: string | null;
  /** After the local recognizer only: snap misheard roster names (server/src/name-snap.ts). Off by default. */
  nameSnap: boolean;
}

function need(cond: unknown, what: string): asserts cond {
  if (!cond) throw new Error(`config: ${what}`);
}

export function parseConfig(raw: unknown): AppConfig {
  need(raw && typeof raw === 'object', 'must be a JSON object');
  const c = raw as Record<string, any>;
  need(Number.isInteger(c.owner?.telegramId) && typeof c.owner?.name === 'string', 'owner.telegramId and owner.name are required');
  need(typeof c.timeZone === 'string' && c.timeZone, 'timeZone is required');
  need(c.teamChatId === null || Number.isInteger(c.teamChatId), 'teamChatId must be a chat id or null');
  need(c.familyChatId == null || Number.isInteger(c.familyChatId), 'familyChatId must be a chat id or null');
  const d = c.daycare ?? {};
  need(typeof d.name === 'string' && Number.isFinite(d.lat) && Number.isFinite(d.lon), 'daycare {name, lat, lon} is required');
  need(Array.isArray(c.people), 'people must be a list');
  for (const p of c.people) need(typeof p?.key === 'string' && typeof p?.name === 'string' && (p.circle === 'team' || p.circle === 'family'), 'each person needs key, name and circle team|family');
  // kids[] is optional (configs before 25.11 have none); if present, every kid needs a name.
  need(c.kids === undefined || Array.isArray(c.kids), 'kids must be a list');
  for (const k of c.kids ?? []) need(typeof k?.name === 'string' && k.name.trim() && (k.aliases === undefined || (Array.isArray(k.aliases) && k.aliases.every((a: unknown) => typeof a === 'string'))), 'each kid needs a name (aliases: a list of words)');
  need(c.sttLanguage === undefined || (STT_LANGUAGES as readonly unknown[]).includes(c.sttLanguage), `sttLanguage must be one of ${STT_LANGUAGES.join(', ')}`);
  const se = c.sttEnglish ?? {};
  need(typeof se === 'object' && (se.engine === undefined || se.engine === 'groq' || se.engine === 'local-then-groq'), 'sttEnglish.engine must be groq or local-then-groq');
  need(se.localModel === undefined || (typeof se.localModel === 'string' && /^[\w.-]+\/[\w.-]+$/.test(se.localModel)), 'sttEnglish.localModel must be a Hugging Face repo "owner/name"');
  need(se.localRevision === undefined || (typeof se.localRevision === 'string' && /^[0-9a-f]{40}$/.test(se.localRevision)), 'sttEnglish.localRevision must be a full commit sha (40 hex)');
  need(se.engine !== 'local-then-groq' || (se.localModel && se.localRevision), 'sttEnglish local-then-groq needs localModel and localRevision');
  need(se.nameSnap === undefined || typeof se.nameSnap === 'boolean', 'sttEnglish.nameSnap must be true or false');
  new Intl.DateTimeFormat('en-US', { timeZone: c.timeZone }); // throws on an unknown zone
  return {
    day: {
      owner: { telegramId: c.owner.telegramId, name: c.owner.name },
      timeZone: c.timeZone,
      teamChatId: c.teamChatId,
      familyChatId: c.familyChatId ?? null,
      daycare: { name: d.name, lat: d.lat, lon: d.lon, radiusM: Number.isFinite(d.radiusM) ? d.radiusM : 80 },
      urgent: { people: c.urgent?.people ?? [], words: c.urgent?.words ?? ['urgent', 'срочно'] },
      quietReply: typeof c.quietReply === 'string' && c.quietReply ? c.quietReply : "I'm in a meeting and will reply a bit later. If it's urgent, start your message with URGENT.",
      widgets: c.widgets === true,
      lostAfterMin: Number.isFinite(c.lostAfterMin) ? c.lostAfterMin : 5,
      businessChats: Array.isArray(c.businessChats) ? c.businessChats.filter((x: unknown) => Number.isInteger(x)) : null,
    },
    people: c.people as PersonConfig[],
    kids: Array.isArray(c.kids) ? (c.kids as KidConfig[]) : [],
    sttLanguage: (c.sttLanguage as SttLanguage | undefined) ?? 'auto',
    sttEnglish: { engine: se.engine ?? 'groq', localModel: se.localModel ?? null, localRevision: se.localRevision ?? null, nameSnap: se.nameSnap === true },
  };
}

export function loadConfig(path: string | URL): AppConfig {
  return parseConfig(JSON.parse(readFileSync(path, 'utf8')));
}
