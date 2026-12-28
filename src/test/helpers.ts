import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Guide, type Ai } from '../Guide';
import { Project } from '../Project';
import SKILL from '../shared/SKILL.md';

export const NOW = new Date(2026, 11, 28, 12).getTime();
export const STEP = { step: 'Ask a friend how they trained last time', message: 'Hey, how did you train last time?', doneWhen: 'the message is sent.' };

export function reply(change: object = {}): string {
	return JSON.stringify({
		say: 'Nice.', question: '', built: 'RepBuddy', audience: 'people who train at home', rung: 1, rungReason: 'knows who it is for',
		outcome: 'none', outcomeNote: '', said: [], ...STEP, ...change,
	});
}
export const question = (text: string, change: object = {}) => reply({ question: text, step: '', message: '', doneWhen: '', ...change });

export function setup(files: Record<string, string> = { 'README.md': '# RepBuddy\nHome workouts.' }, shared?: { root: string; memory: Map<string, unknown> }) {
	const root = shared?.root ?? mkdtempSync(join(tmpdir(), 'vibe-check-test-'));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, name)), { recursive: true });
		writeFileSync(join(root, name), text);
	}
	const memory = shared?.memory ?? new Map<string, unknown>();
	const answers: (string | Error | (() => string | Promise<string>))[] = [];
	const prompts: string[] = [];
	const news: string[] = [];
	const time = { now: NOW };
	const ai: Ai = {
		async complete({ user }) {
			prompts.push(user);
			const next = answers.shift();
			if (next === undefined || next instanceof Error) {
				throw next ?? new Error('no answer prepared');
			}
			return typeof next === 'function' ? next() : next;
		},
	};
	const guide = new Guide({
		project: new Project(root), ai, skill: SKILL, now: () => time.now, onChange() {}, onNews: (text) => news.push(text),
		memory: { get: (key) => memory.get(key), set: async (key, value) => void (value === undefined ? memory.delete(key) : memory.set(key, value)) },
	});
	const file = (name: string) => (existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : null);
	return { root, memory, answers, prompts, news, time, guide, file, write: (name: string, text: string) => writeFileSync(join(root, name), text), notes: () => file('.vibe-check/journey.md') };
}
