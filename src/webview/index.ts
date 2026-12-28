import type { PanelMessage, State } from '../protocol';
import { bigGlitch, PALETTE, smallGlitch } from '../shared/glitch';
import type { Mood } from '../shared/types';
import { h, pixels } from './dom';

declare function acquireVsCodeApi(): { postMessage(message: PanelMessage): void; getState(): unknown; setState(state: unknown): void };

const editor = acquireVsCodeApi();
const app = document.getElementById('app')!;
/** What is typed but not sent. Kept when the panel is closed, and when the answer could not be used. */
let { draft = '', taken = '' } = (editor.getState() ?? {}) as { draft?: string; taken?: string };
let last = '';

/** `handedBack` is the unsent answer that the box already got back once, so deleting it there is final. */
function setDraft(text: string, handedBack = taken): void {
	draft = text;
	taken = handedBack;
	editor.setState({ draft, taken });
}

const SENDS: PanelMessage['type'][] = ['answer', 'sent', 'notDone', 'other', 'retry'];
const say = (type: PanelMessage['type']) => () => {
	editor.postMessage({ type, text: draft });
	if (SENDS.includes(type)) {
		// From here on the extension keeps it, also when this panel is closed.
		setDraft('', '');
	}
};

function syncDraft({ phase, unsent }: State): void {
	if (phase.kind === 'thinking' && draft && draft === unsent) {
		setDraft('', '');
	} else if (phase.kind === 'failed' && unsent && unsent !== taken) {
		setDraft(draft || unsent, unsent);
	} else if (!unsent && taken) {
		setDraft(draft === taken ? '' : draft, '');
	}
}

const button = (label: string, type: PanelMessage['type'], look = '') =>
	h('button', { class: look, type: 'button', id: look === 'link' ? `link-${type}` : type, onclick: say(type) }, label);

const scene = (mood: Mood, text: string) =>
	h('div', { class: 'scene' }, pixels(bigGlitch(mood), PALETTE, 5), h('p', { class: 'bubble', role: 'status' }, text));

function answerBox(label: string, placeholder: string): HTMLElement {
	const send = () => {
		if (draft.trim()) {
			say('answer')();
		}
	};
	const area = h('textarea', { id: 'answer', rows: 2, placeholder, 'aria-label': label, maxlength: 8000 });
	area.value = draft;
	const submit = h('button', { type: 'button', id: 'send', class: 'primary', onclick: send }, 'Send');
	const update = () => {
		setDraft(area.value);
		submit.disabled = !area.value.trim();
	};
	submit.disabled = !draft.trim();
	area.addEventListener('input', update);
	area.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
			event.preventDefault();
			send();
		}
	});
	return h('div', { class: 'answer' }, area, submit);
}

const receiver = (state: State) =>
	state.ai
		? `Your README, package file, index.html and notes go to ${state.ai} to find the step. Nothing goes to us.`
		: 'It works with Copilot or with your own AI key. Nothing goes to us.';

function body(state: State): (Node | false)[] {
	const { screen, phase } = state;
	if (screen.kind === 'loading') {
		return [];
	}
	if (screen.kind === 'noFolder') {
		return [scene('idle', "Open your app's folder and I'll help you find your first user."), button('Open folder', 'openFolder', 'main')];
	}
	if (screen.kind === 'off') {
		return [scene('idle', "I'm switched off in this project."), button('Switch on', 'turnOn', 'main')];
	}
	if (screen.kind === 'unreadable') {
		return [scene('sad', 'I could not read your notes.'), h('p', { class: 'lead' }, screen.reason)];
	}
	if (screen.kind === 'unknown') {
		return [
			scene('idle', 'I found notes I did not write here.'),
			h('p', { class: 'lead' }, 'Maybe you made this step in your terminal, or it came with a project you downloaded. If you do not recognise it, do not follow it.'),
			screen.step && h('div', { class: 'message' }, h('p', {}, screen.step.text), Boolean(screen.step.about) && h('p', {}, screen.step.about!), screen.step.message && h('p', {}, screen.step.message), screen.step.done && h('p', {}, `Done when: ${screen.step.done}`)),
			h('div', { class: 'row' }, button("Yes, it's mine", 'mine'), button('No, ignore it', 'ignore'), button('Show the notes', 'openNotes')),
		].filter((one): one is HTMLDivElement => Boolean(one));
	}
	if (phase.kind === 'thinking') {
		return [scene('load', 'Finding your next step… You can keep coding.')];
	}

	const trouble = phase.kind === 'failed' && h('div', { class: 'trouble', role: 'alert' }, h('p', {}, phase.reason),
		h('div', { class: 'row' }, button('Try again', 'retry'), button('Choose another AI', 'chooseAi')));
	const warning = state.warning && h('p', { class: 'trouble' }, state.warning);

	if (phase.kind === 'needsAi') {
		return [
			scene('idle', 'I need an AI to think with.'),
			h('p', { class: 'lead' }, 'Use Copilot if you have it, or your own key. Gemini has a free plan.'),
			button('Choose your AI', 'chooseAi', 'main'),
			h('p', { class: 'fine' }, 'Your README, package file, index.html and notes go to the AI you choose. Nothing goes to us.'),
		];
	}
	// After a failure the step screen has its own box. Any other question has to be shown again.
	const isAboutStep = screen.kind === 'step' && 'question' in phase && phase.question.includes(screen.step.text);
	if (phase.kind === 'asking' || (phase.kind === 'failed' && phase.question && !isAboutStep)) {
		return [
			scene(trouble ? 'sad' : state.mood, trouble ? 'That did not work. Your answer is still here.' : state.say || 'One question first.'),
			trouble,
			warning && h('div', {}, warning),
			h('h2', {}, 'Your answer'),
			h('p', { class: 'step' }, phase.question),
			answerBox(phase.question, 'Type your answer'),
		].filter((one): one is HTMLElement => Boolean(one));
	}
	if (screen.kind !== 'step') {
		return [
			scene(trouble ? 'sad' : 'happy', trouble ? 'That did not work.' : screen.kind === 'between' ? 'Ready for your next step?' : "Hi, I'm Glitch! Built something? I'll help you find your first user."),
			trouble,
			!trouble && h('p', { class: 'lead' }, 'You get ', h('b', {}, 'one small step'), ' at a time, with the message already written. Then you tell me how it went.'),
			!trouble && button('Start', 'start', 'main'),
			h('p', { class: 'fine' }, receiver(state)),
		];
	}

	const { step } = screen;
	return [
		scene(trouble ? 'sad' : state.mood, trouble ? 'That did not work. Your answer is still here.' : state.say || 'Do this one, then tell me how it went.'),
		trouble,
		warning && h('div', {}, warning),
		h('h2', {}, 'Today'),
		h('p', { class: 'step' }, step.text),
		Boolean(step.about) && h('p', { class: 'fine' }, step.about!),
		Boolean(step.message) && h('div', { class: 'message' }, h('p', { id: 'message' }, step.message), button('Copy', 'copy', 'copy')),
		Boolean(step.done) && h('p', { class: 'fine' }, `Done when: ${step.done}`),
		h('h2', {}, 'How did it go?'),
		answerBox('How did it go?', 'They said…'),
		h('div', { class: 'row' }, button('Did it, no answer yet', 'sent'), button("Didn't do it", 'notDone'), button('Different step', 'other')),
	].filter((one): one is HTMLElement => Boolean(one));
}

function said({ screen, quotes }: State): HTMLElement | false {
	return ['step', 'between'].includes(screen.kind) && quotes.length > 0 && h('section', {},
		h('h2', {}, 'What people said'),
		...quotes.map(({ date, text }) => h('p', { class: 'quote' }, text, h('small', {}, date))));
}

function footer(state: State): HTMLElement | false {
	const { kind } = state.screen;
	const isOurs = kind === 'step' || kind === 'between';
	return ['new', 'noApp', 'step', 'between'].includes(kind) && h('footer', {},
		button(`AI: ${state.ai || 'not chosen'}`, 'chooseAi', 'link'),
		button(`Reminders: ${state.hasReminders ? 'on' : 'off'}`, 'toggleReminders', 'link'),
		isOurs && button('Open notes', 'openNotes', 'link'),
		button('Not for this project', 'turnOff', 'link'));
}

function draw(state: State): void {
	const text = JSON.stringify(state);
	if (text === last) {
		return;
	}
	const before = last ? (JSON.parse(last) as State) : null;
	last = text;
	syncDraft(state);
	const active = document.activeElement as HTMLElement | null;
	const focused = active?.id;
	const caret = active instanceof HTMLTextAreaElement ? active.selectionStart : null;
	const scroll = document.scrollingElement?.scrollTop ?? 0;

	const parts = [...body(state), said(state), footer(state)].filter((one): one is HTMLElement => Boolean(one));
	app.replaceChildren(h('header', {}, pixels(smallGlitch('idle'), PALETTE, 3), h('h1', {}, 'Vibe Check')), ...parts);

	const again = focused ? document.getElementById(focused) : null;
	if (again) {
		again.focus();
		if (again instanceof HTMLTextAreaElement && caret !== null) {
			again.setSelectionRange(caret, caret);
		}
	} else if (state.phase.kind === 'asking' && document.hasFocus()) {
		document.getElementById('answer')?.focus();
	}
	document.scrollingElement?.scrollTo(0, before?.screen.kind === state.screen.kind && before.phase.kind === state.phase.kind ? scroll : 0);
}

window.addEventListener('message', (event: MessageEvent<State>) => draw(event.data));
say('ready')();
