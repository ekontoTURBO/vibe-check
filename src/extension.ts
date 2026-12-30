import * as vscode from 'vscode';
import { AiChoice } from './ai/AiChoice';
import { Guide } from './Guide';
import { Panel } from './Panel';
import { NOTES, Project } from './Project';
import type { PanelMessage, State } from './protocol';
import { cut } from './cut';
import SKILL from './shared/SKILL.md';

const HAS_MET = 'vibeCheck.hasMetGlitch';
/** Things only the quiz versions saved. Lessons and progress stay; what was kept for sending usage data goes. */
const QUIZ_MARKS = ['vibeCheck.progress.v3', 'vibeCheck.firstRunActivated.v1', 'vibeCheck.welcomeShown.v2'];
const USAGE_DATA = ['vibeCheck.telemetry.queue.v1', 'vibeCheck.telemetry.anonId.v1', 'vibeCheck.telemetry.consent.v1'];
const EMPTY: ReturnType<typeof noFolder> = noFolder();

function noFolder() {
	return { screen: { kind: 'noFolder' as const }, phase: { kind: 'idle' as const }, say: '', warning: '', mood: 'idle' as const, unsent: '', quotes: [], feedback: null };
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
	const ai = new AiChoice(context.secrets);
	const config = () => vscode.workspace.getConfiguration('vibeCheck');
	const hasReminders = () => config().get('reminders', true);
	let guide: Guide | undefined;
	/** Kept when folders change, so a running request and its answer are not lost. */
	const guides = new Map<string, Guide>();
	let folder: vscode.WorkspaceFolder | undefined;
	let watcher: vscode.Disposable | undefined;
	let aiName = '';

	const bar = vscode.window.createStatusBarItem('vibeCheck.step', vscode.StatusBarAlignment.Left, 0);
	bar.name = 'Vibe Check: your step';
	bar.command = 'vibeCheck.open';

	const panel = new Panel(vscode.Uri.joinPath(context.extensionUri, 'media'), (message) => void act(message).catch(report));

	function draw(): void {
		const shown = guide?.state ?? EMPTY;
		const state: State = { ...shown, hasReminders: hasReminders(), ai: aiName };
		panel.show(state);
		const { screen, phase } = state;
		const text = phase.kind === 'thinking'
			? '$(sync~spin) Finding your next step'
			: phase.kind === 'asking'
				? '$(comment) Vibe Check has one question'
				// "$(" starts an icon in this bar, and the step is plain text.
				: screen.kind === 'step' ? `Today: ${cut(screen.step.text, 48).replaceAll('$(', '$ (')}` : '';
		bar.text = text;
		bar.tooltip = screen.kind === 'step' ? `${screen.step.text}\n\nClick to open it.` : 'Open Vibe Check';
		if (text) {
			bar.show();
		} else {
			bar.hide();
		}
	}

	function report(error: unknown): void {
		void vscode.window.showErrorMessage(`Vibe Check: ${(error as Error).message}`);
	}

	const open = () => vscode.commands.executeCommand(`${Panel.id}.focus`);

	async function tell(text: string, button: string): Promise<void> {
		if ((await vscode.window.showInformationMessage(text, button)) === button) {
			await open();
		}
	}

	async function remind(): Promise<void> {
		if (!hasReminders() || panel.isVisible) {
			return;
		}
		const text = await guide?.reminder();
		if (text) {
			await tell(`Glitch: ${text}`, 'Open step');
		}
	}

	async function refresh(): Promise<void> {
		aiName = await ai.name();
		await guide?.refresh();
		draw();
	}

	/** The folder that already has notes, else the first one that looks like an app. Folders where it is switched off come last. */
	async function findFolder(): Promise<vscode.WorkspaceFolder | undefined> {
		const all = vscode.workspace.workspaceFolders?.filter((one) => one.uri.scheme === 'file') ?? [];
		const looks = await Promise.all(all.map(async (one) => {
			const project = new Project(one.uri.fsPath);
			return context.globalState.get(`off:${one.uri.fsPath}`) ? -1 : (await project.changedAt(NOTES).catch(() => 0)) ? 2 : (await project.hasApp()) ? 1 : 0;
		}));
		return all[Math.max(0, looks.indexOf(Math.max(...looks) as -1 | 0 | 1 | 2))];
	}

	async function openProject(): Promise<void> {
		watcher?.dispose();
		watcher = undefined;
		guide = undefined;
		folder = await findFolder();
		if (folder) {
			const root = folder.uri.fsPath;
			guide = guides.get(root) ?? new Guide({
				project: new Project(root),
				memory: { get: (key) => context.globalState.get(key), set: (key, value) => context.globalState.update(key, value) },
				ai,
				skill: SKILL,
				onChange: draw,
				onNews: (text) => {
					if (!panel.isVisible && guide === guides.get(root)) {
						void tell(`Glitch: ${text}`, 'Open').then(undefined, report);
					}
				},
			});
			guides.set(root, guide);
			const notes = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '.vibe-check/journey.md'));
			const again = () => void refresh().catch(report);
			watcher = vscode.Disposable.from(notes, notes.onDidChange(again), notes.onDidCreate(again), notes.onDidDelete(again));
		}
		await refresh();
	}

	async function chooseAi(): Promise<boolean> {
		const isReady = await ai.choose();
		aiName = await ai.name();
		draw();
		return isReady;
	}

	async function act(message: PanelMessage): Promise<void> {
		switch (message.type) {
			case 'ready': return refresh();
			case 'openFolder': return void (await vscode.commands.executeCommand('vscode.openFolder'));
			case 'chooseAi': {
				const wasStuck = ['needsAi', 'failed'].includes(guide?.state.phase.kind ?? '');
				return (await chooseAi()) && wasStuck ? guide?.retry(message.text) : undefined;
			}
			case 'toggleReminders': return void (await config().update('reminders', !hasReminders(), vscode.ConfigurationTarget.Global));
			case 'start': return guide?.start();
			case 'retry': return guide?.retry(message.text);
			case 'answer': return guide?.answer(message.text);
			case 'sent': return guide?.answer(message.text, 'I did it, no answer yet.');
			case 'notDone': return guide?.answer(message.text, "I didn't do it.");
			case 'other': return guide?.answer(message.text, 'I want to skip this one. Give me a different step.');
			case 'mine': return guide?.accept();
			case 'ignore':
			case 'turnOff': return guide?.setOff(true);
			case 'turnOn': return guide?.setOff(false);
			case 'copy': {
				const screen = guide?.state.screen;
				if (screen?.kind === 'step') {
					await vscode.env.clipboard.writeText(screen.step.message);
					vscode.window.setStatusBarMessage('Copied. Now send it.', 4000);
				}
				return;
			}
			case 'openNotes': {
				if (folder) {
					await vscode.window.showTextDocument(vscode.Uri.joinPath(folder.uri, '.vibe-check', 'journey.md'));
				}
			}
		}
	}

	async function greet(): Promise<void> {
		const { globalState } = context;
		if (globalState.get(HAS_MET)) {
			return;
		}
		const hadQuizzes = QUIZ_MARKS.some((key) => globalState.get(key) !== undefined);
		await Promise.all(USAGE_DATA.map((key) => globalState.update(key, undefined)));
		if (hadQuizzes) {
			await globalState.update(HAS_MET, true);
			await tell('Vibe Check has changed. The quizzes are gone: Glitch now helps you get your first user, one small step at a time.', 'Show me');
		} else if (guide?.state.screen.kind === 'new') {
			await globalState.update(HAS_MET, true);
			await tell("Hi, I'm Glitch! Built something? I'll help you find your first user.", 'Show me');
		}
	}

	context.subscriptions.push(
		bar,
		{ dispose: () => watcher?.dispose() },
		vscode.window.registerWebviewViewProvider(Panel.id, panel),
		vscode.commands.registerCommand('vibeCheck.open', open),
		vscode.commands.registerCommand('vibeCheck.chooseAi', () => chooseAi()),
		vscode.commands.registerCommand('vibeCheck.forgetKeys', async () => {
			await ai.forgetKeys();
			await refresh();
			void vscode.window.showInformationMessage('Vibe Check forgot your AI keys.');
		}),
		// Copilot often starts later than we do. Some editors do not have this at all.
		vscode.lm?.onDidChangeChatModels?.(() => void refresh().catch(report)) ?? { dispose() {} },
		vscode.workspace.onDidChangeWorkspaceFolders(() => void openProject().catch(report)),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration('vibeCheck')) {
				void refresh().catch(report);
			}
		}),
		vscode.window.onDidChangeWindowState((window) => {
			if (window.focused) {
				void refresh().then(remind).catch(report);
			}
		})
	);
	await openProject();
	void greet().then(remind).catch(report);
}
