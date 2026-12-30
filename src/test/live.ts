// Real conversations with a real AI. Uses your key and costs a little: npm run test:live
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askService, SERVICES, type KeyedId } from '../ai/providers';
import { Guide } from '../Guide';
import { Project } from '../Project';
import SKILL from '../shared/SKILL.md';
import { setup } from './helpers';

const KEYS: Record<KeyedId, string | undefined> = { gemini: process.env.GEMINI_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY, mistral: process.env.MISTRAL_API_KEY };

for (const id of Object.keys(KEYS) as KeyedId[]) {
	test(`${SERVICES[id].name}: start, answer, come back`, { skip: !KEYS[id] && 'no key', concurrency: true }, async () => {
		const { root, memory, notes } = setup({ 'README.md': '# RepBuddy\n\nA web app that builds a 15 minute home workout from the gear you own.\n' });
		const guide = new Guide({
			project: new Project(root), skill: SKILL, onChange() {}, onNews() {},
			memory: { get: (key) => memory.get(key), set: async (key, value) => void memory.set(key, value) },
			ai: { complete: (prompt) => askService(id, prompt, KEYS[id]!, '') },
		});
		const log = () => console.log(`[${id}]`, JSON.stringify({ phase: guide.state.phase, say: guide.state.say, step: 'step' in guide.state.screen ? guide.state.screen.step : null, quotes: guide.state.quotes }));
		await guide.refresh();
		await guide.start();
		log();
		assert.notEqual(guide.state.phase.kind, 'failed');
		for (let turn = 0; guide.state.phase.kind === 'asking' && turn < 3; turn += 1) {
			await guide.answer('people who train at home. a couple of my friends do');
			log();
		}
		assert.equal(guide.state.screen.kind, 'step');
		await guide.answer('i asked my friend, he said "i never know what to do with one dumbbell"');
		log();
		assert.match(notes()!, /one dumbbell/);
		assert.equal(guide.state.quotes.length, 1);
	});
}
