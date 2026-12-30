// Copied by scripts/sync-shared.mjs. Change it in vibe-check-next, not here.
/** `about` says who or where exactly, and why. It is left out when there is nothing to add, as in notes from before it existed. */
export type Step = { text: string; done: string; message: string; about?: string; how?: How }

/** How to do a step, for a screen that can lead someone through it. `where` and `hours` belong to `place`. */
export type How = { kind: 'visit' | 'talk' | 'message' | 'home'; actions: string[]; opener: string; pitch: string; mayRecord: string; place: string; where: string; hours: string }

/** What went well in a real conversation and what to do differently next time. */
export type Feedback = { good: string; better: string; heard: string }

/** What the notes file holds now, as far as drawing needs it. */
export type View =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'new' }
  | { kind: 'unknown'; step: Step | null }
  | { kind: 'step'; step: Step; date: string; savedAt: number; isSent: boolean }
  | { kind: 'between' }

export type Phase =
  | { kind: 'idle' }
  | { kind: 'thinking'; isLooking?: boolean }
  | { kind: 'asking'; question: string }
  | { kind: 'failed'; reason: string }

export type Mood = 'idle' | 'happy' | 'sad' | 'win' | 'load'

/** Glitch standing up on his own, with something to say, until a moment in time. */
export type Pop = { mood: Mood; text: string; until: number }

/** Where the connection to the person's phone stands. */
export type Phone = { kind: 'off' | 'working' | 'waiting' | 'on' | 'ended'; trouble: string }

export type Exchange = { question: string; answer: string }
