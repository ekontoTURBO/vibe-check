// What the extension sends to the side panel, and what the panel may ask for.
import type { Mood, Step } from './shared/types';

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
	| { kind: 'failed'; reason: string };

export type Quote = { date: string; text: string };

export type State = {
	screen: Screen;
	phase: Phase;
	/** What Glitch says about the last answer, or "". */
	say: string;
	/** Something the person has to know, such as notes that git may hold. */
	warning: string;
	mood: Mood;
	quotes: Quote[];
	hasReminders: boolean;
	/** Which AI would get the next request, or "" when there is none yet. */
	ai: string;
};

export const PANEL_ACTIONS = [
	'ready', 'start', 'retry', 'sent', 'notDone', 'other', 'copy', 'mine', 'ignore', 'turnOff', 'turnOn', 'chooseAi', 'toggleReminders', 'openNotes', 'openFolder',
] as const;

export type PanelAction = (typeof PANEL_ACTIONS)[number];
export type PanelMessage = { type: PanelAction } | { type: 'answer'; text: string };

/** The panel only shows text, but what comes out of it is still checked. */
export function asPanelMessage(value: unknown): PanelMessage | null {
	const one = value as { type?: unknown; text?: unknown } | null | undefined;
	if (one?.type === 'answer') {
		return typeof one.text === 'string' ? { type: 'answer', text: one.text } : null;
	}
	return PANEL_ACTIONS.includes(one?.type as PanelAction) ? { type: one?.type as PanelAction } : null;
}
