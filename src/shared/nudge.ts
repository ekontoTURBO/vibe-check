// Copied by scripts/sync-shared.mjs. Change it in vibe-check-next, not here.
// Decides when Glitch may pop up on his own. Rare on purpose: a reminder people switch off helps nobody.
export type Nudged = { at: number; count: number; step: string }
export type Moment = 'start' | 'working'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export const SHOW_FOR = 30_000
/** How long Claude has to be busy before the person is likely to be waiting. */
export const BUSY_FOR = 15_000
const LEAVE_ALONE = 30 * MINUTE
const BETWEEN = 3 * HOUR
/** After this many unanswered pop-ups for one step he stays quiet until there is a new step. */
const MOST = 4

const days = (from: string, today: string) => Math.round((Date.parse(today) - Date.parse(from)) / (24 * HOUR)) || 0

export function nudge(input: {
  now: number; today: string; moment: Moment; step: string; date: string; savedAt: number; last: Nudged | null
}): { text: string; next: Nudged } | null {
  const { now, today, moment, step, date, savedAt, last } = input
  const age = days(date, today)
  const count = last?.step === step ? last.count : 0
  if (now - savedAt < LEAVE_ALONE || (last && now - last.at < BETWEEN) || count >= MOST) return null
  if (moment === 'start' && age < 1) return null
  const text = count >= 2 || age >= 3
    ? 'Is this step too big? Choose "Didn\'t do it" and I\'ll make it smaller.'
    : age >= 1
      ? `Still open from ${age === 1 ? 'yesterday' : `${age} days ago`}. Want to do it now?`
      : 'Claude is busy, so you have a minute. Want to do your step?'
  return { text, next: { at: now, count: count + 1, step } }
}

/** What another version of this add-on, or nobody, may have stored. */
export function asNudged(value: unknown): Nudged | null {
  const one = value as Partial<Nudged> | null | undefined
  return typeof one?.at === 'number' && typeof one.count === 'number' && typeof one.step === 'string' ? (one as Nudged) : null
}
