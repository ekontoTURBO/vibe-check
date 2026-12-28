// Copied by scripts/sync-shared.mjs. Change it in vibe-check-next, not here.
export type Step = { text: string; done: string; message: string }

/** What the notes file holds now, as far as drawing needs it. */
export type View =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'new' }
  | { kind: 'unknown'; step: Step | null }
  | { kind: 'step'; step: Step; date: string; savedAt: number }
  | { kind: 'between' }

export type Phase =
  | { kind: 'idle' }
  | { kind: 'thinking' }
  | { kind: 'asking'; question: string }
  | { kind: 'failed'; reason: string }

export type Mood = 'idle' | 'happy' | 'sad' | 'win' | 'load'

/** Glitch standing up on his own, with something to say, until a moment in time. */
export type Pop = { mood: Mood; text: string; until: number }

export type Exchange = { question: string; answer: string }
