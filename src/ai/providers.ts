// One request to the AI service whose key the person gave us. Keys go only to that service, in a header, never in a web address.
import { AiError } from '../Guide';

export type KeyedId = 'gemini' | 'anthropic' | 'openai' | 'mistral';
export type Prompt = { system: string; user: string; schema: object };

type Service = {
	/** The name people know. */
	name: string;
	/** Where a key is made. */
	keyUrl: string;
	defaultModel: string;
	detail: string;
	request(prompt: Prompt, model: string, key: string): { url: string; headers: Record<string, string>; body: object };
	/** The answer, or null when it was refused or cut off. */
	read(reply: any): string | null;
};

/** Room for the thinking these models do before they answer. */
const MAX_TOKENS = 8000;
const TIMEOUT = 90_000;

export const SERVICES: Record<KeyedId, Service> = {
	gemini: {
		name: 'Gemini',
		keyUrl: 'https://aistudio.google.com/app/apikey',
		defaultModel: 'gemini-3.8-flash',
		detail: 'Google has a free plan. On it, Google may use what you send to improve its products.',
		request: (prompt, model, key) => ({
			url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
			headers: { 'x-goog-api-key': key },
			body: {
				systemInstruction: { parts: [{ text: prompt.system }] },
				contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
				generationConfig: { maxOutputTokens: MAX_TOKENS, responseMimeType: 'application/json', responseJsonSchema: prompt.schema },
			},
		}),
		read: (reply) => {
			const [one] = reply.candidates ?? [];
			if (one?.finishReason !== 'STOP') {
				return null;
			}
			return (one.content?.parts ?? []).filter((part: { thought?: boolean }) => !part.thought).map((part: { text?: string }) => part.text ?? '').join('');
		},
	},
	anthropic: {
		name: 'Claude',
		keyUrl: 'https://platform.claude.com/settings/keys',
		defaultModel: 'claude-sonnet-5-6',
		detail: 'Needs an API key with credit. A Claude subscription is a different thing.',
		request: (prompt, model, key) => ({
			url: 'https://api.anthropic.com/v1/messages',
			headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21' },
			body: {
				model,
				max_tokens: MAX_TOKENS,
				system: prompt.system,
				messages: [{ role: 'user', content: prompt.user }],
				output_config: { format: { type: 'json_schema', schema: prompt.schema } },
			},
		}),
		read: (reply) => reply.stop_reason === 'end_turn'
			? (reply.content ?? []).filter((part: { type: string }) => part.type === 'text').map((part: { text: string }) => part.text).join('')
			: null,
	},
	openai: {
		name: 'OpenAI',
		keyUrl: 'https://platform.openai.com/api-keys',
		defaultModel: 'gpt-6.1-terra',
		detail: 'Needs an API key with credit. A ChatGPT subscription is a different thing.',
		request: (prompt, model, key) => ({
			url: 'https://api.openai.com/v1/chat/completions',
			headers: { Authorization: `Bearer ${key}` },
			body: {
				model,
				max_completion_tokens: MAX_TOKENS,
				messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
				response_format: { type: 'json_schema', json_schema: { name: 'next_step', strict: true, schema: prompt.schema } },
			},
		}),
		read: (reply) => {
			const [one] = reply.choices ?? [];
			return one?.finish_reason === 'stop' ? one.message?.content ?? null : null;
		},
	},
	mistral: {
		name: 'Mistral',
		keyUrl: 'https://console.mistral.ai/api-keys',
		defaultModel: 'mistral-5-flash',
		detail: 'A French company. Needs an API key with credit.',
		request: (prompt, model, key) => ({
			url: 'https://api.mistral.ai/v1/chat/completions',
			headers: { Authorization: `Bearer ${key}` },
			body: {
				model,
				max_tokens: MAX_TOKENS,
				reasoning_effort: 'low',
				messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
				response_format: { type: 'json_schema', json_schema: { name: 'next_step', strict: true, schema: prompt.schema } },
			},
		}),
		read: (reply) => {
			const [one] = reply.choices ?? [];
			const content = one?.message?.content;
			if (one?.finish_reason !== 'stop') {
				return null;
			}
			// With thinking on, the answer comes as parts, and only the text parts are the answer.
			return typeof content === 'string' ? content : (content ?? []).filter((part: { type: string }) => part.type === 'text').map((part: { text?: string }) => part.text ?? '').join('');
		},
	},
};

function explain(name: string, status: number, text: string): string {
	if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(text))) {
		return `${name} did not accept the key. Choose your AI again and paste a new one.`;
	}
	if (status === 402 || status === 429 || /quota|credit|billing/i.test(text)) {
		return `Your ${name} account has reached its limit or has no credit left. Wait a little, or choose another AI.`;
	}
	if (status === 404) {
		return `${name} does not know that model. Clear "Vibe Check: Model" in the settings.`;
	}
	if (status >= 500) {
		return `${name} is having trouble right now. Try again in a minute.`;
	}
	return `${name} refused the request (error ${status}).`;
}

export async function askService(id: KeyedId, prompt: Prompt, key: string, model: string, send: typeof fetch = fetch): Promise<string> {
	const service = SERVICES[id];
	const { url, headers, body } = service.request(prompt, model || service.defaultModel, key);
	let response: Response;
	let text: string;
	try {
		response = await send(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify(body),
			redirect: 'error',
			signal: AbortSignal.timeout(TIMEOUT),
		});
		text = await response.text();
	} catch (error) {
		throw new AiError((error as Error).name === 'TimeoutError'
			? `${service.name} took too long. Try again.`
			: `Could not reach ${service.name}. Check your internet connection.`);
	}
	if (!response.ok) {
		throw new AiError(explain(service.name, response.status, text));
	}
	let answer: string | null = null;
	try {
		answer = service.read(JSON.parse(text));
	} catch {
		// Handled below: an answer that cannot be read is no answer.
	}
	if (!answer) {
		throw new AiError(`${service.name} did not finish its answer. Try again.`);
	}
	return answer;
}
