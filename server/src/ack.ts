// Group message with a "Got it" button: count who pressed.
// The Bot API cannot list group members (only admins), so "who is silent" needs a roster
// we already know (people who pressed, wrote, or were given to us); otherwise counts only.

export interface Member {
  userId: number;
  name: string;
}

export class AckTally {
  private readonly pressed = new Map<number, string>();
  readonly expected: number | null;
  readonly roster: Member[];

  constructor(opts: { expected?: number | null; roster?: Member[] } = {}) {
    this.roster = opts.roster ?? [];
    this.expected = opts.expected ?? (this.roster.length ? this.roster.length : null);
  }

  press(member: Member): 'new' | 'again' {
    if (this.pressed.has(member.userId)) return 'again';
    this.pressed.set(member.userId, member.name);
    return 'new';
  }

  get count(): number {
    return this.pressed.size;
  }

  silent(): string[] {
    return this.roster.filter((m) => !this.pressed.has(m.userId)).map((m) => m.name);
  }

  /** "Accepted 8 of 10 · silent: Anya, Oleg" (lens / message footer). */
  summary(): string {
    const of = this.expected != null ? ` of ${this.expected}` : '';
    const silent = this.silent();
    return `Accepted ${this.count}${of}${silent.length ? ` · silent: ${silent.join(', ')}` : ''}`;
  }

  names(): string[] {
    return [...this.pressed.values()];
  }
}
