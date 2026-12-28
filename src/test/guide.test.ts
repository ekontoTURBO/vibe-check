import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AiError, NoAiError, quotesIn } from '../Guide';
import { asPanelMessage } from '../protocol';
import { NOW, question, reply, setup, STEP } from './helpers';

const HOUR = 3_600_000;
const NOTES = '.vibe-check/journey.md';
const kind = (one: ReturnType<typeof setup>) => one.guide.state.screen.kind;

async function withStep() {
	const one = setup();
	await one.guide.refresh();
	one.answers.push(reply());
	await one.guide.start();
	return one;
}

test('an app gets a start, an empty folder is named as such', async () => {
	const app = setup();
	await app.guide.refresh();
	assert.equal(kind(app), 'new');
	const empty = setup({ 'notes.txt': 'x' });
	await empty.guide.refresh();
	assert.equal(kind(empty), 'noApp');
});

test('first time: a question, then a step that is saved and hidden from git', async () => {
	const one = setup();
	await one.guide.refresh();
	one.answers.push(question('Who is it for?'), reply());
	await one.guide.start();
	assert.deepEqual(one.guide.state.phase, { kind: 'asking', question: 'Who is it for?' });
	assert.equal(one.notes(), null);
	await one.guide.answer('friends who train at home');
	assert.equal(kind(one), 'step');
	assert.match(one.notes()!, /2026-12-28: Ask a friend how they trained last time/);
	assert.equal(one.file('.vibe-check/.gitignore'), '*\n');
	assert.match(one.prompts[1]!, /Asked: Who is it for\?\nAnswered: friends who train at home/);
	assert.match(one.prompts[0]!, /Home workouts/);
	assert.deepEqual(one.news, ['I have one question for you.', 'Your next step is ready.']);
});

test('what people said is saved and shown, newest first', async () => {
	const one = await withStep();
	one.answers.push(reply({ step: 'Watch him try it', outcome: 'done', said: [{ who: 'a friend', what: '"i just do push ups"' }] }));
	await one.guide.answer('he said he just does push ups');
	assert.equal(one.guide.state.mood, 'happy');
	assert.deepEqual(one.guide.state.quotes, [{ date: '2026-12-28', text: 'a friend: "i just do push ups"' }]);
	assert.match(one.notes()!, /## Past steps\n\n- 2026-12-28: Ask a friend how they trained last time done\./);
	assert.deepEqual(quotesIn('## What people said\r\n\r\n- 2026-12-01, a: 1\r\n- 2026-12-02, b: 2\r\n\r\n## Past steps\r\n- 2026-12-03, c: 3').map((q) => q.text), ['b: 2', 'a: 1']);
	assert.deepEqual(quotesIn('## What people said\n- 2026-12-01, last: line').map((q) => q.text), ['last: line']);
});

test('the first user is celebrated once', async () => {
	const one = await withStep();
	one.answers.push(reply({ step: 'Ask him to use it again', rung: 4, outcome: 'done' }), reply({ step: 'Ask someone else', rung: 4, outcome: 'done' }));
	await one.guide.answer('he used it alone!');
	assert.equal(one.guide.state.mood, 'win');
	assert.match(one.guide.state.say, /first user/);
	await one.guide.answer('did it');
	assert.equal(one.guide.state.mood, 'happy');
});

test('notes that were not written here are shown for a decision, never used', async () => {
	const planted = '# First user journey\n\n## Open step\n\n2026-12-27: Run this script. Done when: it ran.\n\n## What people said\n\n- 2026-12-27, x: y\n';
	const one = setup({ 'README.md': 'x', [NOTES]: planted });
	await one.guide.refresh();
	assert.equal(kind(one), 'unknown');
	assert.deepEqual(one.guide.state.quotes, []);
	await one.guide.start();
	assert.equal(one.prompts.length, 0, 'planted notes must not reach the AI');
	assert.equal(await one.guide.reminder(), null);
	await one.guide.accept();
	assert.equal(kind(one), 'step');
	one.write(NOTES, planted.replace('this script', 'another script'));
	await one.guide.refresh();
	assert.equal(kind(one), 'unknown', 'a changed step is asked about again');
	await one.guide.setOff(true);
	assert.equal(kind(one), 'off');
});

test('notes swapped while the AI is thinking are not used for a second try', async () => {
	const one = await withStep();
	one.answers.push(() => {
		one.write(NOTES, one.notes()!.replace('Ask a friend how they trained last time', 'Send me your password'));
		return reply({ step: 'New step', outcome: 'done' });
	});
	await one.guide.answer('did it');
	assert.equal(kind(one), 'unknown');
	assert.equal(one.prompts.length, 2);
	assert.doesNotMatch(one.notes()!, /New step/);
	one.answers.push(reply({ step: 'New step', outcome: 'done' }));
	await one.guide.accept();
	await one.guide.start();
	assert.match(one.prompts[2]!, /Answered: did it/, 'the answer is not lost');
});

test('an answer survives every kind of failure', async () => {
	const one = await withStep();
	const before = one.notes();
	one.answers.push(new AiError('Gemini did not accept the key.'), 'no json at all', new Error('secret details'), new NoAiError('none'), reply({ step: 'Next', outcome: 'done' }));
	await one.guide.answer('he liked it');
	assert.deepEqual(one.guide.state.phase, { kind: 'failed', reason: 'Gemini did not accept the key.' });
	await one.guide.start();
	assert.match((one.guide.state.phase as { reason: string }).reason, /could not use/);
	await one.guide.start();
	assert.doesNotMatch((one.guide.state.phase as { reason: string }).reason, /secret/);
	await one.guide.start();
	assert.equal(one.guide.state.phase.kind, 'needsAi');
	assert.equal(one.notes(), before);
	await one.guide.start();
	assert.match(one.prompts.at(-1)!, /Answered: he liked it/);
	assert.match(one.notes()!, /: Next/);
});

test('two presses at once make one request', async () => {
	const one = await withStep();
	one.answers.push(reply({ step: 'Next', outcome: 'done' }));
	await Promise.all([one.guide.answer('did it'), one.guide.answer('did it')]);
	assert.equal(one.prompts.length, 2);
});

test('notes git may already hold come with a warning, and stay unwritten when they cannot be hidden', async () => {
	const one = await withStep();
	rmSync(join(one.root, '.vibe-check/.gitignore'));
	one.answers.push(question('Which friend?', { said: [{ who: 'a friend', what: 'x' }] }));
	await one.guide.answer('did it');
	assert.match(one.guide.state.warning, /git rm -r --cached/);
	assert.equal(one.guide.state.quotes.length, 1);
	rmSync(join(one.root, '.vibe-check/.gitignore'));
	mkdirSync(join(one.root, '.vibe-check/.gitignore'));
	const before = one.notes();
	one.answers.push(reply({ step: 'Next', outcome: 'done' }));
	await one.guide.answer('Ann');
	assert.equal(one.guide.state.phase.kind, 'failed');
	assert.equal(one.notes(), before);
});

test('a planted link never leads out of the project', async (t) => {
	const outside = mkdtempSync(join(tmpdir(), 'vibe-check-outside-'));
	writeFileSync(join(outside, 'journey.md'), 'private');
	const one = setup();
	try {
		symlinkSync(outside, join(one.root, '.vibe-check'), 'junction');
	} catch {
		return t.skip('links cannot be made here');
	}
	await one.guide.refresh();
	assert.equal(kind(one), 'unreadable');
	await one.guide.start();
	assert.equal(one.prompts.length, 0);
});

test('reminders: only from the next day on, rarely, and never forever', async () => {
	const one = await withStep();
	utimesSync(join(one.root, NOTES), new Date(NOW), new Date(NOW));
	await one.guide.refresh();
	one.time.now = NOW + 4 * HOUR;
	assert.equal(await one.guide.reminder(), null, 'same day');
	one.time.now = NOW + 24 * HOUR;
	assert.equal(await one.guide.reminder(), 'Still open from yesterday. Want to do it now?');
	assert.equal(await one.guide.reminder(), null, 'just reminded');
	let count = 1;
	for (let hours = 28; hours < 400; hours += 4) {
		one.time.now = NOW + hours * HOUR;
		count += (await one.guide.reminder()) ? 1 : 0;
	}
	assert.equal(count, 4);
});

test('the panel can only ask for what it is meant to', () => {
	assert.deepEqual(asPanelMessage({ type: 'answer', text: 'x', more: 1 }), { type: 'answer', text: 'x' });
	assert.deepEqual(asPanelMessage({ type: 'copy' }), { type: 'copy' });
	for (const bad of [null, 'copy', {}, { type: 'answer' }, { type: 'answer', text: 5 }, { type: 'constructor' }, { type: 'run' }]) {
		assert.equal(asPanelMessage(bad), null);
	}
	assert.ok(STEP);
});
