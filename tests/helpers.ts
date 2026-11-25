// Shared setup: the demo people and settings on a fake clock and the in-memory Bot API.

import { buildDemo, demoPeople, OWNER, USERS, type Demo } from '../server/src/demo/day.ts';
import type { Planner } from '../server/src/core/planner.ts';
import type { LensFrame } from '../server/src/core/lens.ts';

export { OWNER, USERS, TEAM_CHAT, CLIENT } from '../server/src/demo/day.ts';

export interface Setup extends Demo {
  frames: LensFrame[];
}

/** Everyone in `joined` (default: all) has opened the bot; her business account is connected. */
export async function setup(opts: { joined?: string[]; planner?: Planner; start?: string; connect?: boolean; later?: (ms: number, fn: () => void) => void } = {}): Promise<Setup> {
  const demo = buildDemo({ planner: opts.planner, start: opts.start ?? '09:00', later: opts.later });
  const frames: LensFrame[] = [];
  demo.lens.subscribe((s) => frames.push(s.frame));
  for (const p of demoPeople()) {
    if (opts.joined && !opts.joined.includes(p.name)) continue;
    await demo.app.handleUpdate(demo.f.start(USERS[p.name]!, p.startCode));
  }
  if (opts.connect !== false) await demo.app.handleUpdate(demo.f.businessConnection('bc-1', OWNER));
  return { ...demo, frames };
}

export const lastFrame = (s: Setup): LensFrame => s.lens.state().frame;
