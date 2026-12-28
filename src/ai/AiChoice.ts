// Decides which AI gets the request, and asks the person for one when there is none.
import * as vscode from 'vscode';
import { AiError, NoAiError, type Ai } from '../Guide';
import { askService, SERVICES, type KeyedId, type Prompt } from './providers';

type AiId = 'copilot' | KeyedId;
const KEYED = Object.keys(SERVICES) as KeyedId[];
const PLUGIN_PAGE = 'https://github.com/ekontoTURBO/vibe-check-next#claude-code';
/** The same names earlier versions used, so nobody has to paste a key again. */
const secretOf = (id: KeyedId) => `vibeCheck.apiKey.${id}`;
const OLD_SECRETS = ['vibeCheck.apiKey.openrouter', 'vibeCheck.apiKey.antigravity'];
const config = () => vscode.workspace.getConfiguration('vibeCheck');

export class AiChoice implements Ai {
	/** The AI named in the panel, so a request never goes to another one unseen. */
	private shown: AiId | null = null;

	constructor(private readonly secrets: vscode.SecretStorage) {}

	private async builtIn(): Promise<vscode.LanguageModelChat | null> {
		const wanted = config().get('model', '').trim();
		const models = await vscode.lm?.selectChatModels({ vendor: 'copilot' }).then((found) => found, () => []) ?? [];
		return models.find((one) => wanted && (one.id === wanted || one.family === wanted))
			?? models.find((one) => one.id === 'auto' || one.family === 'auto')
			?? models.find((one) => /sonnet/i.test(one.family))
			?? models[0]
			?? null;
	}

	private async isReady(id: AiId): Promise<boolean> {
		return id === 'copilot' ? (await this.builtIn()) !== null : Boolean(await this.secrets.get(secretOf(id)));
	}

	/** The person's choice, or the first one that works. A chosen AI is never swapped for another without asking. */
	private async current(): Promise<AiId | null> {
		const chosen = config().get<string>('modelProvider', 'auto');
		const all: AiId[] = ['copilot', ...KEYED];
		if (all.includes(chosen as AiId)) {
			return (await this.isReady(chosen as AiId)) ? (chosen as AiId) : null;
		}
		for (const id of all) {
			if (await this.isReady(id)) {
				return id;
			}
		}
		return null;
	}

	async name(): Promise<string> {
		const id = await this.current();
		this.shown = id;
		return id === null ? '' : id === 'copilot' ? 'Copilot' : SERVICES[id].name;
	}

	async complete(prompt: Prompt): Promise<string> {
		const id = await this.current();
		if (id === null) {
			throw new NoAiError('No AI is set up yet.');
		}
		if (id !== this.shown) {
			this.shown = id;
			throw new AiError(`Your AI is now ${id === 'copilot' ? 'Copilot' : SERVICES[id].name}. Press Try again to use it.`);
		}
		if (id === 'copilot') {
			return this.askCopilot(prompt);
		}
		const key = await this.secrets.get(secretOf(id));
		return askService(id, prompt, key ?? '', config().get('model', '').trim());
	}

	private async askCopilot(prompt: Prompt): Promise<string> {
		const model = await this.builtIn();
		if (!model) {
			throw new NoAiError('Copilot is not available.');
		}
		const stop = new vscode.CancellationTokenSource();
		const timer = setTimeout(() => stop.cancel(), 90_000);
		try {
			const text = `${prompt.system}\n\nThe JSON schema of your answer:\n${JSON.stringify(prompt.schema)}\n\n${prompt.user}`;
			const response = await model.sendRequest(
				[vscode.LanguageModelChatMessage.User(text)],
				{ justification: 'To find your next step to a first user.' },
				stop.token
			);
			let answer = '';
			for await (const part of response.text) {
				answer += part;
			}
			return answer;
		} catch (error) {
			if (stop.token.isCancellationRequested) {
				throw new AiError('Copilot took too long. Try again.');
			}
			const code = error instanceof vscode.LanguageModelError ? error.code : '';
			if (code === vscode.LanguageModelError.NoPermissions.name) {
				throw new AiError('VS Code asked if Vibe Check may use Copilot, and the answer was no. Try again to be asked once more, or choose another AI.');
			}
			if (code === vscode.LanguageModelError.Blocked.name) {
				throw new AiError('Copilot has reached its limit for now. Wait a little, or choose another AI.');
			}
			throw new AiError('Copilot did not answer. Try again, or choose another AI.');
		} finally {
			clearTimeout(timer);
			stop.dispose();
		}
	}

	/** Answers true when an AI is ready to use afterwards. */
	async choose(): Promise<boolean> {
		type Item = vscode.QuickPickItem & { id: AiId | 'claude-code' };
		const hasCopilot = await this.isReady('copilot');
		const items: Item[] = [
			...(hasCopilot ? [{ id: 'copilot' as const, label: 'Copilot', detail: 'Ready to use, no key needed.' }] : []),
			...KEYED.map((id) => ({ id, label: `${SERVICES[id].name} with your own key`, detail: SERVICES[id].detail })),
			{ id: 'claude-code', label: 'I use Claude Code', detail: 'Get the Vibe Check add-on that runs inside Claude Code instead. No key needed.' },
		];
		const picked = await vscode.window.showQuickPick(items, { title: 'Which AI should find your next step?', ignoreFocusOut: true });
		if (!picked) {
			return false;
		}
		if (picked.id === 'claude-code') {
			await vscode.env.openExternal(vscode.Uri.parse(PLUGIN_PAGE));
			return false;
		}
		if (picked.id !== 'copilot' && !(await this.askForKey(picked.id))) {
			return false;
		}
		if (config().get('modelProvider') !== picked.id) {
			// A model name belongs to one service, so it does not move along to another.
			await config().update('model', undefined, vscode.ConfigurationTarget.Global);
			await config().update('modelProvider', picked.id, vscode.ConfigurationTarget.Global);
		}
		return true;
	}

	private async askForKey(id: KeyedId): Promise<boolean> {
		const { name, keyUrl } = SERVICES[id];
		const saved = await this.secrets.get(secretOf(id));
		const options = [
			...(saved ? [{ id: 'keep', label: `Use the ${name} key you saved` }] : []),
			{ id: 'paste', label: `Paste a ${name} key` },
			{ id: 'get', label: `Get a ${name} key`, detail: `Opens ${new URL(keyUrl).host} in your browser. Come back here to paste it.` },
		];
		const picked = await vscode.window.showQuickPick(options, { title: `${name} key`, ignoreFocusOut: true });
		if (!picked) {
			return false;
		}
		if (picked.id === 'keep') {
			return true;
		}
		if (picked.id === 'get') {
			await vscode.env.openExternal(vscode.Uri.parse(keyUrl));
		}
		const key = await vscode.window.showInputBox({
			title: `Your ${name} key`,
			prompt: `Kept in your editor's safe storage on this computer and sent only to ${name}.`,
			password: true,
			ignoreFocusOut: true,
			validateInput: (value) => (/^[\x21-\x7e]{15,}$/.test(value.trim()) ? undefined : 'Paste the whole key, without spaces or special characters.'),
		});
		if (!key) {
			return false;
		}
		await this.secrets.store(secretOf(id), key.trim());
		return true;
	}

	async forgetKeys(): Promise<void> {
		await Promise.all([...KEYED.map(secretOf), ...OLD_SECRETS].map((name) => this.secrets.delete(name)));
	}
}
