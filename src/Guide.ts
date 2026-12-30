// Everything that happens between "Start" and the next step, without knowing it runs in an editor.
import type { Quote, Screen, State } from './protocol';
import { IGNORE, NOTES, type ProjectFiles } from './Project';
import { parseReply, request, rules, SCHEMA, SCHEMA_WITH_HOW } from './shared/coach';
import { addSaid, applyChange, hidesAll, openDate, openStep, rungOf, sameStep, type Change, type Said } from './shared/journey';
import { asNudged, nudge } from './shared/nudge';
import type { Exchange, Feedback, Mood, Step } from './shared/types';

/** Room for ten minutes of talk that was written down. */
const MAX_ANSWER = 20_000;
const MAX_QUOTES = 5;
const GIT_WARNING =
	'Your notes were not hidden from git until now. If you use git, run "git rm -r --cached .vibe-check" and commit. Older commits can still hold them.';

/** Thrown by the AI side with a sentence the person can act on. */
export class AiError extends Error {}
export class NoAiError extends AiError {}

export interface Ai {
	complete(prompt: { system: string; user: string; schema: object }): Promise<string>;
}

/** Kept by the editor on this computer, outside the project. */
export interface Memory {
	get(key: string): unknown;
	set(key: string, value: unknown): PromiseLike<void>;
}

export interface GuideOptions {
	project: ProjectFiles & { root: string };
	memory: Memory;
	ai: Ai;
	skill: string;
	/** For a screen that leads the person through a step and shows feedback on how it went. */
	canLead?: boolean;
	now?: () => number;
	/** Something was drawn differently. */
	onChange(): void;
	/** Glitch has something to say while the panel may be closed. */
	onNews(text: string): void;
}

type Shown = Omit<State, 'hasReminders' | 'ai'>;

const dayOf = (time: number) => {
	const day = new Date(time);
	return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
};

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** So a step does not send anyone to a place that is closed. */
const timeOf = (time: number) => {
	const day = new Date(time);
	return `${DAYS[day.getDay()]}, ${String(day.getHours()).padStart(2, '0')}:${String(day.getMinutes()).padStart(2, '0')}`;
};

/** The newest things people said, for showing. Reads only lines in the form both versions write. */
export function quotesIn(notes: string): Quote[] {
	const part = /^## What people said[ \t]*\n([\s\S]*?)(?=^## |$(?![\s\S]))/im.exec(notes.replace(/\r\n?/g, '\n'))?.[1] ?? '';
	return [...part.matchAll(/^- (\d{4}-\d{2}-\d{2}), (.+)$/gm)]
		.map(([, date, text]) => ({ date: date!, text: text!.trim() }))
		.slice(-MAX_QUOTES)
		.reverse();
}

/** What must survive a closed window: the talk since the last step, the open question, and an answer that was not used yet. */
type Pending = { question: string; quick: string; typed: string };
const answerOf = ({ quick, typed }: Pending) => [quick, typed].filter(Boolean).join(' ').slice(0, MAX_ANSWER);
type Saved = { step: string; talk: Exchange[]; question: string; pending: Pending | null };

const FRESH: Shown = { screen: { kind: 'loading' }, phase: { kind: 'idle' }, say: '', warning: '', mood: 'idle', unsent: '', quotes: [], feedback: null };

export class Guide {
	private shown = FRESH;
	private talk: Exchange[] = [];
	private pending: Pending | null = null;
	private isRestored = false;
	/** Goes up when the project is switched off, so a request that is still running changes nothing any more. */
	private run = 0;
	private readonly now: () => number;

	constructor(private readonly options: GuideOptions) {
		this.now = options.now ?? Date.now;
	}

	get state(): Shown {
		return this.shown;
	}

	private key(name: string): string {
		return `${name}:${this.options.project.root}`;
	}

	private show(change: Partial<Shown>): void {
		this.shown = { ...this.shown, ...change, unsent: this.pending?.typed ?? '' };
		this.options.onChange();
	}

	private get step(): Step | null {
		return this.shown.screen.kind === 'step' ? this.shown.screen.step : null;
	}

	private trust(step: Step | null): PromiseLike<void> {
		return this.options.memory.set(this.key('step'), JSON.stringify(step));
	}

	private keepTalk(question = ''): PromiseLike<void> {
		const { talk, pending } = this;
		const saved: Saved = { step: JSON.stringify(this.step), talk, question, pending };
		return this.options.memory.set(this.key('talk'), talk.length || question || pending ? saved : undefined);
	}

	private restoreTalk(): void {
		this.isRestored = true;
		const saved = this.options.memory.get(this.key('talk')) as Saved | undefined;
		if (!saved) {
			return;
		}
		// A question about a step that is no longer open makes no sense, but an answer the person typed always counts.
		const isSameStep = saved.step === JSON.stringify(this.step);
		this.talk = isSameStep ? saved.talk : [];
		this.pending = saved.pending;
		if (saved.pending) {
			this.show({ phase: { kind: 'failed', reason: 'Your last answer was not used yet.', question: saved.pending.question } });
		} else if (isSameStep && saved.question) {
			this.show({ phase: { kind: 'asking', question: saved.question } });
		}
	}

	/**
	 * The notes are the single source of truth: the terminal version writes the same file.
	 * Answers the text of the notes when they may be used: they are ours, or there are none yet.
	 */
	async refresh(): Promise<{ notes: string | null } | null> {
		const { project, memory } = this.options;
		let screen: Screen;
		let quotes: Quote[] = [];
		let usable: { notes: string | null } | null = null;
		try {
			const isOff = Boolean(memory.get(this.key('off')));
			const notes = isOff ? null : await project.read(NOTES);
			if (isOff) {
				screen = { kind: 'off' };
			} else if (notes === null) {
				screen = { kind: (await project.hasApp()) ? 'new' : 'noApp' };
				usable = { notes };
			} else {
				const step = openStep(notes);
				// Notes can arrive with a downloaded project, so nothing from notes that were not written here is shown as ours.
				if (memory.get(this.key('step')) === JSON.stringify(step)) {
					quotes = quotesIn(notes);
					screen = step ? { kind: 'step', step, date: openDate(notes), savedAt: await project.changedAt(NOTES) } : { kind: 'between' };
					usable = { notes };
				} else {
					screen = { kind: 'unknown', step };
				}
			}
		} catch (error) {
			screen = { kind: 'unreadable', reason: (error as Error).message };
		}
		const before = this.shown.screen;
		const stepOf = (one: Screen) => ('step' in one ? one.step : null);
		const isNew = screen.kind !== before.kind || !sameStep(stepOf(screen), stepOf(before));
		if (isNew && this.shown.phase.kind === 'asking') {
			// The step was changed somewhere else, so the question that belonged to the old one goes.
			this.talk = [];
			this.shown = { ...this.shown, phase: { kind: 'idle' } };
			await this.keepTalk();
		}
		this.show(isNew ? { screen, quotes, say: '', warning: '', mood: 'idle' } : { screen, quotes });
		if (usable && !this.isRestored) {
			this.restoreTalk();
		}
		return usable;
	}

	async start(): Promise<void> {
		await this.ask();
	}

	/** The same answer once more, with what the box holds now. */
	async retry(typed: string): Promise<void> {
		if (this.pending && typed.trim() && this.shown.phase.kind !== 'thinking') {
			this.pending = { ...this.pending, typed: typed.trim() };
		}
		await this.ask();
	}

	/** `quick` is the text of a button. What was typed goes along with it. */
	async answer(typed: string, quick = ''): Promise<void> {
		const { phase } = this.shown;
		const text = typed.trim();
		if (!(quick || text) || phase.kind === 'thinking') {
			return;
		}
		const asked = phase.kind === 'asking' || phase.kind === 'failed' ? phase.question : '';
		const question = asked || (this.step ? `Last time: ${this.step.text} What happened?` : '');
		if (!question) {
			return;
		}
		// Takes the place of an answer that could not be used, so the AI never gets both.
		this.pending = { question, quick, typed: text };
		await this.ask();
	}

	async accept(): Promise<void> {
		if (this.shown.screen.kind === 'unknown') {
			await this.trust(this.shown.screen.step);
			await this.refresh();
		}
	}

	/** Another project takes over: what this one still waits for is not saved any more. */
	stop(): void {
		this.run += 1;
	}

	async setOff(isOff: boolean): Promise<void> {
		this.run += 1;
		this.talk = [];
		this.pending = null;
		await this.options.memory.set(this.key('off'), isOff || undefined);
		await this.keepTalk();
		this.shown = { ...this.shown, phase: { kind: 'idle' } };
		await this.refresh();
	}

	/** Text of a reminder that is due now, or null. Asking for one also records it. */
	async reminder(): Promise<string | null> {
		const { screen, phase } = this.shown;
		if (screen.kind !== 'step' || phase.kind !== 'idle') {
			return null;
		}
		const now = this.now();
		const due = nudge({
			now, today: dayOf(now), moment: 'start', step: screen.step.text, date: screen.date, savedAt: screen.savedAt,
			last: asNudged(this.options.memory.get(this.key('nudge'))),
		});
		if (due) {
			await this.options.memory.set(this.key('nudge'), due.next);
		}
		return due?.text ?? null;
	}

	private async hideFromGit(hadNotes: boolean): Promise<string> {
		const { project } = this.options;
		const current = await project.read(IGNORE);
		if (hidesAll(current)) {
			return '';
		}
		await project.write(IGNORE, current ? `${current.trimEnd()}\n*\n` : '*\n', current);
		// The notes are private, so without this file they are not written at all.
		if (!hidesAll(await project.read(IGNORE))) {
			throw new Error('The notes could not be hidden from git.');
		}
		return hadNotes ? GIT_WARNING : '';
	}

	/** What people said is kept at once, even when a question comes before the next step. */
	private async saveSaid(said: Said, started: Step | null, today: string): Promise<string> {
		const { project } = this.options;
		let warning = '';
		for (let attempt = 0; attempt < 3 && said.length > 0; attempt += 1) {
			const current = await project.read(NOTES);
			if (current === null || !sameStep(openStep(current), started)) {
				break;
			}
			warning ||= await this.hideFromGit(true);
			if (await project.write(NOTES, addSaid(current, said, today), current)) {
				break;
			}
		}
		return warning;
	}

	/** Answers false when the open step was changed somewhere else in the meantime. */
	private async save(change: Change, started: Step | null, today: string): Promise<{ isSaved: boolean; warning: string }> {
		const { project } = this.options;
		let warning = '';
		for (let attempt = 0; attempt < 3; attempt += 1) {
			const current = await project.read(NOTES);
			if (!sameStep(current === null ? null : openStep(current), started)) {
				break;
			}
			warning ||= await this.hideFromGit(current !== null);
			const text = applyChange(current, change, today);
			if (await project.write(NOTES, text, current)) {
				await this.trust(openStep(text));
				return { isSaved: true, warning };
			}
		}
		return { isSaved: false, warning };
	}

	private async ask(): Promise<void> {
		if (this.shown.phase.kind === 'thinking') {
			return;
		}
		const run = this.run;
		let warning = '';
		this.show({ phase: { kind: 'thinking' }, feedback: null });
		try {
			await this.keepTalk();
			const { project, ai, canLead = false } = this.options;
			const today = dayOf(this.now());
			const system = rules(this.options.skill.replace(/\r\n/g, '\n'), { canLead });
			const facts = await project.facts();
			const { pending } = this;
			const talk = [...this.talk, ...(pending ? [{ question: pending.question, answer: answerOf(pending) }] : [])].slice(-6);
			// When the terminal saved first, the same answer is worked out again on top of the newer notes, so neither is lost.
			for (let attempt = 0; attempt < 3; attempt += 1) {
				const usable = await this.refresh();
				if (!usable) {
					// Changed by someone else while we were busy: the person has to say whether these notes are theirs first.
					throw new AiError('Your notes were changed somewhere else while I was thinking.');
				}
				const { notes } = usable;
				const started = notes === null ? null : openStep(notes);
				const raw = await ai.complete({ system, user: request({ today, time: timeOf(this.now()), project: facts, notes, talk }), schema: canLead ? SCHEMA_WITH_HOW : SCHEMA });
				if (run !== this.run) {
					return;
				}
				const reply = parseReply(raw);
				if (!reply) {
					throw new AiError('The AI gave an answer I could not use.');
				}
				const feedback: Feedback | null = reply.feedback ?? null;
				if ('question' in reply) {
					warning ||= await this.saveSaid(reply.said, started, today);
					this.talk = talk;
					this.pending = null;
					await this.refresh();
					this.show({ say: reply.say, warning, mood: 'idle', feedback, phase: { kind: 'asking', question: reply.question } });
					await this.keepTalk(reply.question);
					this.options.onNews('I have one question for you.');
					return;
				}
				const saved = await this.save(reply.change, started, today);
				warning ||= saved.warning;
				if (!saved.isSaved) {
					continue;
				}
				this.talk = [];
				this.pending = null;
				await this.keepTalk();
				await this.refresh();
				const isFirstUser = reply.change.rung >= 4 && notes !== null && rungOf(notes) < 4;
				const mood: Mood = isFirstUser ? 'win' : reply.change.outcome === 'done' ? 'happy' : 'idle';
				this.show({ say: isFirstUser ? `You have a first user! ${reply.say}`.trim() : reply.say, warning, mood, feedback, phase: { kind: 'idle' } });
				this.options.onNews(isFirstUser ? 'You have a first user! Your next step is ready.' : 'Your next step is ready.');
				return;
			}
			throw new AiError('Your notes are being changed somewhere else.');
		} catch (error) {
			if (run !== this.run) {
				return;
			}
			const reason = error instanceof AiError ? error.message : 'Something went wrong.';
			const question = this.pending?.question ?? '';
			this.show({ warning, phase: error instanceof NoAiError ? { kind: 'needsAi' } : { kind: 'failed', reason, question } });
		}
	}
}
