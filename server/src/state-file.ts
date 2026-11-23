// The roster's joins on disk, so a restart does not make everyone press Start again.
// The file holds Telegram ids (personal data): it is git-ignored, written 0600, replaced atomically.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { RosterState } from './core/roster.ts';

export function loadRosterState(path: string): RosterState {
  if (!existsSync(path)) return {};
  const data = JSON.parse(readFileSync(path, 'utf8')) as { roster?: RosterState };
  return data.roster && typeof data.roster === 'object' ? data.roster : {};
}

export function saveRosterState(path: string, roster: RosterState): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ roster }, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}
