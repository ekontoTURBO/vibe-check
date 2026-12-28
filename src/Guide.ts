// Everything that happens between "Start" and the next step, without knowing it runs in an editor.
import type { Phase, Quote, Screen, State } from './protocol';
import { IGNORE, NOTES, type ProjectFiles } from './Project';
import { parseReply, request, rules, SCHEMA } from './shared/coach';
import { addSaid, applyChange, openDate, openStep, rungOf, sameStep, type Change, type Said } from './shared/journey';
import { asNudged, nudge } from './shared/nudge';
import type { Exchange, Mood, Step } from './shared/types';

const MAX_ANSWER = 8000;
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

/** The newest things people said, for showing. Reads only lines in the form both versions write. */
export function quotesIn(notes: string): Quote[] {
	const part = /^## What people said[ \t]*\n([\s\S]*?)(?=^## |$(?![\s\S]))/im.exec(notes.replace(/\r\n?/g, '\n'))?.[1] ?? '';
	return [...part.matchAll(/^- (\d{4}-\d{2}-\d{2}), (.+)$/gm)]
		.map(([, date, text]) => ({ date: date!, text: text!.trim() }))
		.slice(-MAX_QUOTES)
		.reverse();
}

export class Guide {
	private shown: Shown = { screen: { kind: 'loading' }, phase: { kind: 'idle' }, say: '', warning: '', mood: 'idle', quotes: [] };
	private talk: Exchange[] = [];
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
		this.shown = { ...this.shown, ...change };
		this.options.onChange();
	}

	private trust(step: Step | null): PromiseLike<void> {
		return this.options.memory.set(this.key('step'), JSON.stringify(step));
	}

	/** The notes are the single source of truth: the terminal version writes the same file. */
	async refresh(): Promise<void> {
		const { project, memory } = this.options;
		let screen: Screen;
		let quotes: Quote[] = [];
		try {
			const isOff = Boolean(memory.get(this.key('off')));
			const notes = isOff ? null : await project.read(NOTES);
			if (isOff) {
				screen = { kind: 'off' };
			} else if (notes !== null) {
				const step = openStep(notes);
				const trusted = memory.get(this.key('step'));
				// Notes can arrive with a downloaded project, so nothing from notes that were not written here is shown as ours.
				if (step ? trusted === JSON.stringify(step) : trusted) {
					quotes = quotesIn(notes);
					screen = step ? { kind: 'step', step, date: openDate(notes), savedAt: await project.changedAt(NOTES) } : { kind: 'between' };
				} else {
					screen = { kind: 'unknown', step };
				}
			} else {
				screen = { kind: (await project.hasApp()) ? 'new' : 'noApp' };
			}
		} catch (error) {
			screen = { kind: 'unreadable', reason: (error as Error).message };
		}
		const before = this.shown.screen;
		const stepOf = (one: Screen) => ('step' in one ? one.step : null);
		const isNew = screen.kind !== before.kind || !sameStep(stepOf(screen), stepOf(before));
		this.show(isNew ? { screen, quotes, say: '', warning: '', mood: 'idle' } : { screen, quotes });
	}

	/** True when the notes may be used: they are ours, or there are none yet. */
	private get isAllowed(): boolean {
		return ['new', 'noApp', 'between', 'step'].includes(this.shown.screen.kind);
	}

	async start(): Promise<void> {
		await this.ask();
	}

	async answer(text: string): Promise<void> {
		const { screen, phase } = this.shown;
		if (!text.trim() || phase.kind === 'thinking') {
			return;
		}
		const question = phase.kind === 'asking' ? phase.question : screen.kind === 'step' ? `Last time: ${screen.step.text} What happened?` : '';
		if (!question) {
			return;
		}
		this.talk = [...this.talk, { question, answer: text.trim().slice(0, MAX_ANSWER) }].slice(-6);
		await this.ask();
	}

	async accept(): Promise<void> {
		if (this.shown.screen.kind === 'unknown') {
			await this.trust(this.shown.screen.step);
			await this.refresh();
		}
	}

	async setOff(isOff: boolean): Promise<void> {
		await this.options.memory.set(this.key('off'), isOff || undefined);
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

	private phase(phase: Phase): void {
		this.show({ phase });
	}

	private async hideFromGit(hadNotes: boolean): Promise<string> {
		const { project } = this.options;
		const current = await project.read(IGNORE);
		if (current?.split(/\r?\n/).some((line) => line.trim() === '*')) {
			return '';
		}
		await project.write(IGNORE, current ? `${current.trimEnd()}\n*\n` : '*\n', current);
		// The notes are private, so without this file they are not written at all.
		if (!(await project.read(IGNORE))?.split(/\r?\n/).some((line) => line.trim() === '*')) {
			throw new Error('The notes could not be hidden from git.');
		}
		return hadNotes ? GIT_WARNING : '';
	}

	/** What people said is kept at once, even when a question comes before the next step. */
	private async saveSaid(said: Said, today: string): Promise<string> {
		const { project } = this.options;
		let warning = '';
		for (let attempt = 0; attempt < 3 && said.length > 0; attempt += 1) {
			const current = await project.read(NOTES);
			if (current === null) {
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
		this.phase({ kind: 'thinking' });
		let warning = '';
		try {
			const { project, ai } = this.options;
			const today = dayOf(this.now());
			const system = rules(this.options.skill.replace(/\r\n/g, '\n'));
			const facts = await project.facts();
			// When the terminal saved first, the same answer is worked out again on top of the newer notes, so neither is lost.
			for (let attempt = 0; attempt < 3; attempt += 1) {
				await this.refresh();
				if (!this.isAllowed) {
					// Changed by someone else while we were busy: the person has to say whether these notes are theirs first.
					this.phase({ kind: 'idle' });
					return;
				}
				const notes = await project.read(NOTES);
				const reply = parseReply(await ai.complete({ system, user: request({ today, project: facts, notes, talk: this.talk }), schema: SCHEMA }));
				if (!reply) {
					throw new AiError('The AI gave an answer I could not use. Try again.');
				}
				if ('question' in reply) {
					warning ||= await this.saveSaid(reply.said, today);
					await this.refresh();
					this.show({ say: reply.say, warning, mood: 'idle', phase: { kind: 'asking', question: reply.question } });
					this.options.onNews('I have one question for you.');
					return;
				}
				const saved = await this.save(reply.change, notes === null ? null : openStep(notes), today);
				warning ||= saved.warning;
				if (!saved.isSaved) {
					continue;
				}
				this.talk = [];
				await this.refresh();
				const isFirstUser = reply.change.rung >= 4 && notes !== null && rungOf(notes) < 4;
				const mood: Mood = isFirstUser ? 'win' : reply.change.outcome === 'done' ? 'happy' : 'idle';
				this.show({ say: isFirstUser ? `You have a first user! ${reply.say}`.trim() : reply.say, warning, mood, phase: { kind: 'idle' } });
				this.options.onNews(isFirstUser ? 'You have a first user! Your next step is ready.' : 'Your next step is ready.');
				return;
			}
			throw new AiError('Your notes are being changed somewhere else. Your answer is kept here, so try again.');
		} catch (error) {
			const reason = error instanceof AiError ? error.message : 'Something went wrong. Your answer is kept here.';
			this.show({ warning, phase: error instanceof NoAiError ? { kind: 'needsAi' } : { kind: 'failed', reason } });
		}
	}
}
