import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askService, SERVICES, type KeyedId } from '../ai/providers';

const KEY = 'test-key-that-is-long-enough';
const prompt = { system: 'rules', user: 'notes', schema: { type: 'object' } };
const good: Record<KeyedId, object> = {
	gemini: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking', thought: true }, { text: '{"a":1}' }] } }] },
	anthropic: { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '{"a":1}' }] },
	openai: { choices: [{ finish_reason: 'stop', message: { content: '{"a":1}' } }] },
	mistral: { choices: [{ finish_reason: 'stop', message: { content: [{ type: 'thinking', thinking: [] }, { type: 'text', text: '{"a":1}' }] } }] },
};
const cutOff: Record<KeyedId, object> = {
	gemini: { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"a"' }] } }] },
	anthropic: { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"a"' }] },
	openai: { choices: [{ finish_reason: 'length', message: { content: '{"a"' } }] },
	mistral: { choices: [{ finish_reason: 'length', message: { content: '{"a"' } }] },
};
const send = (status: number, body: unknown, seen: { url?: string; init?: RequestInit } = {}) =>
	(async (url: string, init: RequestInit) => {
		Object.assign(seen, { url, init });
		return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
	}) as unknown as typeof fetch;

for (const id of Object.keys(SERVICES) as KeyedId[]) {
	test(`${id}: sends the key in a header only and reads the answer`, async () => {
		const seen: { url?: string; init?: RequestInit } = {};
		assert.equal(await askService(id, prompt, KEY, '', send(200, good[id], seen)), '{"a":1}');
		assert.ok(!seen.url!.includes(KEY) && !String(seen.init!.body).includes(KEY));
		assert.ok(Object.values(seen.init!.headers as object).some((value) => value.includes(KEY)));
		assert.equal(seen.init!.redirect, 'error');
		assert.ok((seen.url! + seen.init!.body).includes(SERVICES[id].defaultModel));
		await askService(id, prompt, KEY, 'my-model', send(200, good[id], seen));
		assert.ok((seen.url! + seen.init!.body).includes('my-model'));
	});

	test(`${id}: failures become sentences without the key or raw replies`, async () => {
		const cases: [number, unknown, RegExp][] = [
			[401, `bad ${KEY}`, /did not accept the key/], [429, 'x', /limit/], [404, 'x', /model/], [503, 'x', /trouble/], [418, `raw ${KEY}`, /error 418/],
			[200, cutOff[id], /did not finish/], [200, 'not json', /did not finish/], [200, {}, /did not finish/],
		];
		for (const [status, body, expected] of cases) {
			await assert.rejects(askService(id, prompt, KEY, '', send(status, body)), (error: Error) => expected.test(error.message) && !error.message.includes(KEY));
		}
		const offline = (async () => { throw new TypeError(`fetch failed ${KEY}`); }) as unknown as typeof fetch;
		await assert.rejects(askService(id, prompt, KEY, '', offline), (error: Error) => /internet/.test(error.message) && !error.message.includes(KEY));
	});
}
