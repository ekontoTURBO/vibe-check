// Copied by scripts/sync-shared.mjs. Change it in vibe-check-next, not here.
// Reads and edits .vibe-check/journey.md as plain text. No model output is written as is:
// each change is one line added to, or replaced in, the person's own file.
import type { How, Step } from './types'

export type Said = { who: string; what: string }[]

export type Change = {
  built: string
  audience: string
  rung: number
  rungReason: string
  outcome: 'done' | 'not done' | 'skipped' | 'none'
  outcomeNote: string
  said: Said
  /** Where things stand, one fact each, or [] when nothing new is known. */
  status: string[]
  /** How many use it and how many pay, or -1 when nobody knows. */
  users: number
  paying: number
  /** What to do differently next time, remembered with the step it is about. */
  better?: string
  step: Step
}

const OPEN = 'Open step'
const SAID = 'What people said'
const PAST = 'Past steps'
const STATUS = 'Status'
const HOW = 'How to do it'
const EMPTY = `# First user journey\n\n- Built: \n- For: \n- Rung: \n\n## ${OPEN}\n\n## ${SAID}\n\n## ${PAST}\n`
const FENCE = /^```[^\n]*\n([\s\S]*?)\n```\s*$/m

const unix = (text: string) => text.replace(/\r\n?/g, '\n')
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Last line of defence for what is written about people. Steps and messages keep public addresses and links. */
export const withoutContacts = (text: string) =>
  text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[contact removed]')
    .replace(/(?<![\w-])\+?\d(?:[\s().-]?\d){8,14}(?![\w-])/g, '[contact removed]')

const clean = (text: string) => oneLine(withoutContacts(text))

/** True when git ignores the whole folder. A later line such as "!journey.md" would bring a file back, so only the last rule counts. */
export const hidesAll = (ignore: string | null) =>
  (ignore ?? '').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')).at(-1) === '*'

/** Where the text under each heading starts and ends. A "## " line inside a closed code block is not a heading. */
function sections(notes: string) {
  const found: { title: string; start: number; from: number }[] = []
  const lines = notes.split('\n')
  let offset = 0
  let isCode = false
  lines.forEach((line, index) => {
    if (line.startsWith('```')) isCode = !isCode && lines.slice(index + 1).some(later => /^```\s*$/.test(later))
    else if (!isCode && line.startsWith('## ')) found.push({ title: line.slice(3).trim(), start: offset, from: Math.min(offset + line.length + 1, notes.length) })
    offset += line.length + 1
  })
  return found.map((one, index) => ({ ...one, to: found[index + 1]?.start ?? notes.length }))
}
const section = (notes: string, name: string) => sections(notes).find(one => one.title.toLowerCase() === name.toLowerCase()) ?? null

const body = (notes: string, heading: string) => {
  const at = section(notes, heading)
  return at ? notes.slice(at.from, at.to).trim() : ''
}

function replaceBody(notes: string, heading: string, text: string) {
  const at = section(notes, heading)
  if (!at) return `${notes.trimEnd()}\n\n## ${heading}\n\n${text}\n`
  const after = notes.slice(at.to)
  return `${notes.slice(0, at.from).trimEnd()}\n\n${text}\n${after ? `\n${after}` : ''}`
}

const addLines = (notes: string, heading: string, lines: string[]) =>
  lines.length === 0
    ? notes
    : replaceBody(notes, heading, [body(notes, heading), ...lines].filter(Boolean).join('\n'))

function setField(notes: string, name: string, value: string) {
  if (!value) return notes
  const line = new RegExp(`^- ${name}:.*$`, 'm')
  const text = `- ${name}: ${value}`
  if (line.test(notes)) return notes.replace(line, () => text)
  // A new field goes below the ones at the top, or under the title when there are none.
  const top = /^## /m.exec(notes)?.index ?? notes.length
  const last = [...notes.slice(0, top).matchAll(/^- [A-Z][a-z]+:.*$/gm)].at(-1)
  const at = last ? last.index + last[0].length : 0
  return last ? `${notes.slice(0, at)}\n${text}${notes.slice(at)}` : notes.replace(/^# .*$/m, title => `${title}\n\n${text}`)
}

const HOW_LINES = [['place', 'Place'], ['where', 'Address'], ['hours', 'Open'], ['opener', 'Say first'], ['pitch', 'Then say'], ['mayRecord', 'Before recording']] as const
const KINDS = ['visit', 'talk', 'message', 'home'] as const

/** In a section of its own, so versions that do not know it leave it alone. It names its step, because those also leave it behind. */
const howText = (step: string, how: How) => [
  `For: ${oneLine(step)}`, `Kind: ${how.kind}`,
  ...HOW_LINES.flatMap(([key, label]) => (how[key] ? [`${label}: ${oneLine(how[key])}`] : [])),
  ...how.actions.map(action => `- ${oneLine(action)}`),
].join('\n')

function howOf(notes: string, step: string): How | null {
  const text = body(notes, HOW)
  const line = (label: string) => new RegExp(`^${label}: *(.+)$`, 'm').exec(text)?.[1]?.trim() ?? ''
  const kind = KINDS.find(one => one === line('Kind'))
  if (!kind || line('For') !== step) return null
  const [place, where, hours, opener, pitch, mayRecord] = HOW_LINES.map(([, label]) => line(label)) as [string, string, string, string, string, string]
  return { kind, actions: [...text.matchAll(/^- (.+)$/gm)].map(([, action]) => action!.trim()), opener, pitch, mayRecord, place, where, hours }
}

export function openStep(notes: string): Step | null {
  const raw = body(unix(notes), OPEN)
  if (!raw || /^\(?(none|nothing|-)\b[^\n]*\)?$/i.test(raw)) return null
  const message = FENCE.exec(raw)?.[1]?.trim() ?? ''
  const about = /^About: *(.+)$/m.exec(raw.replace(FENCE, ''))?.[1]?.trim()
  const text = oneLine(raw.replace(FENCE, '').replace(/^About:.*$/m, '').replace(/^\s*-?\s*\d{4}-\d{2}-\d{2}:\s*/, ''))
  if (!text) return null
  const [, before, done] = /^(.*?)\s*Done when:?\s*(.*)$/i.exec(text) ?? [null, text, '']
  const how = howOf(unix(notes), before || text)
  return { text: before || text, done: done ?? '', message, ...(about && { about }), ...(how && { how }) }
}

/** Facts about where the project stands, and the day they were checked, or "". */
export function statusOf(notes: string): { checked: string; facts: string[] } {
  const text = body(unix(notes), STATUS)
  return { checked: /^Checked (\d{4}-\d{2}-\d{2})/m.exec(text)?.[1] ?? '', facts: [...text.matchAll(/^- (.+)$/gm)].map(([, fact]) => fact!.trim()) }
}

const numberIn = (notes: string, name: string) => {
  const found = new RegExp(`^- ${name}: *(\\d+)`, 'm').exec(unix(notes))?.[1]
  return found === undefined ? null : Number(found)
}

/** Every step that is behind them, the newest first. `note` is what happened. */
export const pastSteps = (notes: string) =>
  body(unix(notes), PAST).split('\n').flatMap(line => {
    const [, date, text, outcome, note] = /^- (\d{4}-\d{2}-\d{2}): (.+?)[\s:]+(not done|done|skipped|replaced by a newer step)[.,]\s*(.*)$/.exec(line) ?? []
    return date ? [{ date, text: text!, outcome: outcome!, note: note! }] : []
  }).reverse()

/** Finished steps, the newest first. */
export const doneSteps = (notes: string) => pastSteps(notes).flatMap(({ date, text, outcome }) => (outcome === 'done' ? [{ date, text }] : []))

/** What really happened so far. Steps and people are counted in the notes, not estimated. */
export function progressOf(notes: string) {
  const lines = (name: string) => body(unix(notes), name).split('\n').filter(line => /^- \d{4}-\d{2}-\d{2}/.test(line))
  return {
    rung: rungOf(notes),
    done: doneSteps(notes).length,
    heard: lines(SAID).length,
    users: numberIn(notes, 'Users'),
    paying: numberIn(notes, 'Paying'),
  }
}

export const rungOf = (notes: string) => Number(/^- Rung: *(\d)/m.exec(unix(notes))?.[1] ?? 0)

/** Whether the person said they sent the open step, so every screen can ask what came back instead. */
export const isSent = (notes: string) => /^- Sent: *\d/m.test(unix(notes))

export const markSent = (current: string, sentOn: string | null) => {
  const notes = unix(current).replace(/^- Sent:.*\n/m, '')
  return sentOn ? setField(notes, 'Sent', sentOn) : notes
}

/** The day the open step was given, or "". */
export const openDate = (notes: string) => /\d{4}-\d{2}-\d{2}/.exec(body(unix(notes), OPEN))?.[0] ?? ''

export const sameStep = (a: Step | null, b: Step | null) => JSON.stringify(a) === JSON.stringify(b)

/** Adds what people said, leaving out entries the notes already hold for the same person. */
export function addSaid(current: string, said: Said, today: string) {
  const notes = unix(current)
  const known = new Set(body(notes, SAID).split('\n').map(line => line.replace(/^- \d{4}-\d{2}-\d{2}, /, '').trim()))
  const lines = said.map(({ who, what }) => `${clean(who)}: ${clean(what)}`).filter(line => !known.has(line))
  return addLines(notes, SAID, lines.map(line => `- ${today}, ${line}`))
}

/** The newest facts take the place of the old ones, above the open step where the person sees them. */
function setStatus(notes: string, facts: string[], today: string) {
  if (facts.length === 0) return notes
  const open = section(notes, OPEN)
  const ready = section(notes, STATUS) || !open ? notes : notes.slice(0, open.from).replace(/## [^\n]*\n$/, heading => `## ${STATUS}\n\n${heading}`) + notes.slice(open.from)
  return replaceBody(ready, STATUS, [`Checked ${today}.`, '', ...facts.map(fact => `- ${fact}`)].join('\n'))
}

/** The side that changed something, or undefined when both did. */
const changed = <T>(old: T, here: T, there: T): { value: T } | undefined =>
  here === there || here === old ? { value: there } : there === old ? { value: here } : undefined

/** Lines both sides have, and what either one added. A line one side took out is gone: that was the person. */
function joinLines(old: string, here: string, there: string) {
  const [before, mine, theirs] = [old, here, there].map(text => new Set(text.split('\n'))) as [Set<string>, Set<string>, Set<string>]
  const kept = there.split('\n').filter(line => !line.trim() || mine.has(line) || !before.has(line))
  const added = here.split('\n').filter(line => line.trim() && !theirs.has(line) && !before.has(line))
  return [...kept, ...added].join('\n').trim()
}

const FIELD = /^- ([A-Z][a-z]+):[^\n]*$/gm
const topOf = (notes: string) => notes.slice(0, sections(notes)[0]?.start ?? notes.length)
const fieldsOf = (notes: string) => new Map([...topOf(notes).matchAll(FIELD)].map(([line, name]) => [name!, line]))

/** The lines above the first heading. Each field goes with the side that changed it. */
function joinTop(old: string, here: string, there: string) {
  const [before, mine, theirs] = [old, here, there].map(fieldsOf) as [Map<string, string>, Map<string, string>, Map<string, string>]
  const words = [old, here, there].map(notes => topOf(notes).replace(FIELD, '').trim()) as [string, string, string]
  const fields = [...new Set([...theirs.keys(), ...mine.keys()])].flatMap(name =>
    (changed(before.get(name), mine.get(name), theirs.get(name)) ?? { value: theirs.get(name) }).value ?? [])
  return [joinLines(...words).replace(/\n{2,}/g, '\n\n'), fields.join('\n')].filter(Boolean).join('\n\n')
}

type Parts = Map<string, { title: string; text: string }>
/** Every section by its heading. A heading that is there twice counts as two. Our own headings are known in any spelling. */
function partsOf(notes: string): Parts {
  const parts: Parts = new Map()
  for (const { title, from, to } of sections(notes)) {
    const known = [STATUS, OPEN, HOW, SAID, PAST].find(name => name.toLowerCase() === title.toLowerCase()) ?? title
    let key = known
    while (parts.has(key)) key += '+'
    parts.set(key, { title: known, text: notes.slice(from, to).trim() })
  }
  return parts
}
/** Sections only one side has come last. */
const place = (parts: Parts, key: string) => (parts.has(key) ? [...parts.keys()].indexOf(key) : parts.size)

/**
 * One version out of two that were changed apart. `base` is what both had before. Every part goes with the side that changed it.
 * Where both did, lists and own texts keep both, and otherwise `theirs` wins. A step that loses is still listed under past steps.
 */
export function mergeNotes(base: string, mine: string, theirs: string): string {
  const [old, here, there] = [unix(base), unix(mine), unix(theirs)]
  const simple = changed(old, here, there)
  if (simple) return simple.value
  const [before, left, right] = [old, here, there].map(partsOf) as [Parts, Parts, Parts]
  const parts = [...new Map([...left, ...right]).keys()].sort((a, b) => place(right, a) - place(right, b)).flatMap(key => {
    const { title } = (right.get(key) ?? left.get(key))!
    const [was, ours, news] = [before, left, right].map(side => side.get(key)?.text)
    const newerStatus = (statusOf(here).checked > statusOf(there).checked ? ours : news)
    const text = [SAID, PAST].includes(title) ? joinLines(was ?? '', ours ?? '', news ?? '')
      : (changed(was, ours, news) ?? { value: title === OPEN || title === HOW ? news : title === STATUS ? newerStatus : joinLines(was ?? '', ours ?? '', news ?? '') }).value
    return text === undefined ? [] : [`## ${title}\n${text ? `\n${text}\n` : ''}`]
  })
  let notes = `${[joinTop(old, here, there), ...parts].join('\n\n').trimEnd()}\n`
  const open = openStep(notes)
  const lost = openStep(here)
  const isLost = lost && lost.text !== open?.text && lost.text !== openStep(old)?.text && !body(notes, PAST).includes(lost.text)
  if (isLost) notes = addLines(notes, PAST, [`- ${openDate(here)}: ${lost.text} replaced by a newer step.`])
  // "I did it" belongs to one step, so it only stays with that one.
  const owners = [there, here].filter(side => sameStep(openStep(side), open))
  return owners.some(isSent) ? notes : markSent(notes, null)
}

/** Right below the open step. Without one, what belonged to the last step goes. */
function setHow(notes: string, text: string) {
  const at = section(notes, HOW)
  const rest = at ? notes.slice(0, at.start) + notes.slice(at.to) : notes
  if (!text) return rest
  const { to } = section(rest, OPEN)!
  const after = rest.slice(to)
  return `${rest.slice(0, to).trimEnd()}\n\n## ${HOW}\n\n${text}\n${after ? `\n${after}` : ''}`
}

export function applyChange(current: string | null, change: Change, today: string): string {
  let notes = markSent(current ?? EMPTY, null)
  const before = openStep(notes)
  notes = setField(notes, 'Rung', change.rung ? `${change.rung}, ${clean(change.rungReason)}` : '')
  notes = setField(notes, 'For', clean(change.audience))
  notes = setField(notes, 'Built', clean(change.built))
  notes = setField(notes, 'Users', change.users >= 0 ? String(change.users) : '')
  notes = setField(notes, 'Paying', change.paying >= 0 ? String(change.paying) : '')
  notes = setStatus(notes, change.status.map(clean).filter(Boolean), today)
  notes = addSaid(notes, change.said, today)
  const { text, done, message, about, how } = change.step
  // An open step never vanishes without a trace, also when the answer was about another one.
  const isReplaced = change.outcome === 'none' && before?.text !== oneLine(text)
  if (before && (change.outcome !== 'none' || isReplaced)) {
    const outcome = isReplaced ? 'replaced by a newer step' : change.outcome
    const lesson = change.better && !isReplaced ? ` Next time: ${clean(change.better)}` : ''
    notes = addLines(notes, PAST, [`- ${today}: ${before.text} ${outcome}. ${clean(change.outcomeNote)}${lesson}`.trim()])
  }
  const fence = message ? `\n\n\`\`\`\n${unix(message).replace(/```/g, "'''").trim()}\n\`\`\`` : ''
  notes = replaceBody(notes, OPEN, `${today}: ${oneLine(text)}${done ? ` Done when: ${oneLine(done)}` : ''}${about ? `\n\nAbout: ${oneLine(about)}` : ''}${fence}`)
  return setHow(notes, how ? howText(text, how) : '')
}
