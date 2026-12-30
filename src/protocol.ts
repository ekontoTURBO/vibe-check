// What the extension sends to the side panel, and what the panel may ask for.
import type { Feedback, Mood, Step } from './shared/types';

export type Screen =
	| { kind: 'loading' }
	| { kind: 'noFolder' }
	| { kind: 'noApp' }
	| { kind: 'off' }
	| { kind: 'unreadable'; reason: string }
	| { kind: 'new' }
	| { kind: 'unknown'; step: Step | null }
	| { kind: 'between' }
	| { kind: 'step'; step: Step; date: string; savedAt: number };

export type Phase =
	| { kind: 'idle' }
	| { kind: 'thinking' }
	| { kind: 'asking'; question: string }
	| { kind: 'needsAi' }
	/** `question` is what the unsent answer was about, or "" when Start failed. */
	| { kind: 'failed'; reason: string; question: string };

export type Quote = { date: string; text: string };

export type State = {
	screen: Screen;
	phase: Phase;
	/** What Glitch says about the last answer, or "". */
	say: string;
	/** Something the person has to know, such as notes that git may hold. */
	warning: string;
	mood: Mood;
	/** Typed text of an answer that was sent but could not be used yet. It goes back into the box. */
	unsent: string;
	quotes: Quote[];
	/** On the last conversation, when the answer told how it went. */
	feedback: Feedback | null;
	hasReminders: boolean;
	/** Which AI would get the next request, or "" when there is none yet. */
	ai: string;
};

export const PANEL_ACTIONS = [
	'ready', 'start', 'retry', 'sent', 'notDone', 'other', 'copy', 'mine', 'ignore', 'turnOff', 'turnOn', 'chooseAi', 'toggleReminders', 'openNotes', 'openFolder',
] as const;

export type PanelAction = (typeof PANEL_ACTIONS)[number];
/** Every message may carry what is typed in the box, so a quick button does not lose it. */
export type PanelMessage = { type: PanelAction | 'answer'; text: string };

/** The panel only shows text, but what comes out of it is still checked. */
export function asPanelMessage(value: unknown): PanelMessage | null {
	const one = value as { type?: unknown; text?: unknown } | null | undefined;
	if (typeof one?.text !== 'string' || !['answer', ...PANEL_ACTIONS].includes(one.type as string)) {
		return null;
	}
	return { type: one.type as PanelMessage['type'], text: one.text };
}
