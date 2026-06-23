import * as vscode from 'vscode';
import * as path from 'path';
import { EnvironmentDetector } from './EnvironmentDetector';
import { LLMService } from './LLMService';
import { TeacherProvider } from './TeacherProvider';
import { FSRSManager } from './FSRSManager';
import { PulseObserver, PulseEvent } from './PulseObserver';
import { SidebarView } from './SidebarView';
import { ContextGatherer } from './ContextGatherer';
import { ProviderSecrets } from './providers/secrets';
import { ProviderRegistry } from './providers/registry';
import { registerProviderCommands } from './providers/commands';
import { PROVIDER_LABELS } from './providers/types';
import { pickMixedTopics, sizeForContext } from './TeacherProvider';
import { Telemetry } from './telemetry/Telemetry';
import { maybePromptForConsent, showTelemetrySettings } from './telemetry/firstRun';
import { runFirstRunOnboarding, enableAutoModeFlow, getUserName } from './onboarding';
import {
	Question,
	QuizSession,
	Topic,
	TOPICS,
	Track,
	TRACKS,
} from './types';

const QUIZ_COOLDOWN_MS = 30_000;

export function activate(context: vscode.ExtensionContext) {
	const env = EnvironmentDetector.detect();
	const host = EnvironmentDetector.host();
	console.log(`[VibeCheck] Activated in ${env} (host=${host})`);

	// Derive the walkthrough id from THIS extension's runtime id rather than
	// hard-coding the publisher.name. The package `name` differs per registry
	// (Open VSX: `vibe-check` → `cognitra.vibe-check`; VS Code Marketplace:
	// `vibe-check-cognitra` → `cognitra.vibe-check-cognitra`). A hard-coded id
	// silently breaks the walkthrough on whichever build doesn't match.
	const walkthroughId = `${context.extension.id}#vibeCheck.gettingStarted`;

	const telemetry = Telemetry.init(context);
	const FIRST_RUN_KEY = 'vibeCheck.firstRunActivated.v1';
	const isFirstRun = !context.globalState.get<boolean>(FIRST_RUN_KEY);
	if (isFirstRun) {
		void context.globalState.update(FIRST_RUN_KEY, true);
	}
	const lastActivationAt = context.globalState.get<number>('vibeCheck.lastActivationAt') ?? 0;
	void context.globalState.update('vibeCheck.lastActivationAt', Date.now());
	telemetry.track('extension.activated', {
		firstRun: isFirstRun,
		secondsSinceLastActivation: lastActivationAt
			? Math.floor((Date.now() - lastActivationAt) / 1000)
			: undefined,
	});
	telemetry.track('host.detected', { host, appName: vscode.env.appName ?? '' });

	// Fire the consent prompt asynchronously after a short delay so it
	// doesn't fight the welcome walkthrough for screen real-estate.
	void (async () => {
		await new Promise((r) => setTimeout(r, 2500));
		await maybePromptForConsent(telemetry);
	})();

	const secrets = new ProviderSecrets(context);
	const registry = new ProviderRegistry(secrets);
	registerProviderCommands(context, registry);

	// One-time migration of plain-text api keys (if any) into SecretStorage.
	void (async () => {
		const { migrated } = await secrets.migrateFromSettings();
		if (migrated.length > 0) {
			vscode.window.showInformationMessage(
				`Vibe Check: moved ${migrated.length} API key${migrated.length > 1 ? 's' : ''} into encrypted SecretStorage (${migrated.map((id) => PROVIDER_LABELS[id]).join(', ')}). Plain-settings entries cleared.`
			);
		}
	})();

	const llm = new LLMService(registry);
	const teacher = new TeacherProvider(llm);
	const fsrs = new FSRSManager(context, telemetry);
	const pulse = new PulseObserver();
	const gatherer = new ContextGatherer();
	const sidebar = new SidebarView(context.extensionUri, fsrs, telemetry, getUserName(context));

	// Guard so our own programmatic autoQuiz writes don't re-trigger the warning prompt.
	let suppressAutoQuizWatcher = false;
	let lastAutoQuiz = vscode.workspace.getConfiguration('vibeCheck').get<boolean>('autoQuiz', false);

	// First-run flow: ask the user's name + auto-mode preference (default OFF, with a
	// token-burn warning before enabling), THEN open the provider walkthrough. Runs
	// asynchronously so it never holds up activation.
	void (async () => {
		// Let the workbench settle before throwing modals at the user.
		await new Promise((r) => setTimeout(r, 1200));
		try {
			suppressAutoQuizWatcher = true;
			await runFirstRunOnboarding(context);
		} catch (err) {
			console.warn('[VibeCheck] onboarding failed (non-fatal):', err);
		} finally {
			lastAutoQuiz = vscode.workspace.getConfiguration('vibeCheck').get<boolean>('autoQuiz', false);
			suppressAutoQuizWatcher = false;
		}
		sidebar.setUserName(getUserName(context));

		const FLAG_KEY = 'vibeCheck.welcomeShown.v2';
		if (context.globalState.get<boolean>(FLAG_KEY)) {
			return;
		}
		void context.globalState.update(FLAG_KEY, true);
		try {
			await vscode.commands.executeCommand(
				'workbench.action.openWalkthrough',
				{
					category: walkthroughId,
					step: `${walkthroughId}#setup-provider`,
				},
				false
			);
		} catch (err) {
			// Walkthrough API not supported by this host — fall back to the toast.
			console.warn('[VibeCheck] openWalkthrough failed, falling back to toast:', err);
			const choice = await vscode.window.showInformationMessage(
				'Welcome to Vibe Check! Set up an AI provider to start generating quizzes.',
				'Set up now',
				'Later'
			);
			if (choice === 'Set up now') {
				await vscode.commands.executeCommand('vibeCheck.configureProvider');
			}
		}
	})();

	context.subscriptions.push(
		llm,
		pulse,
		sidebar,
		vscode.window.registerWebviewViewProvider(SidebarView.viewType, sidebar),
		vscode.window.onDidChangeActiveTextEditor(() => sidebar.refresh()),
		vscode.workspace.onDidChangeWorkspaceFolders(() => sidebar.refresh()),
		// When the user flips Auto-quiz ON via the Settings UI, surface the token-burn
		// warning + frequency picker — same flow as onboarding, so they can't enable it
		// by accident without understanding the cost.
		vscode.workspace.onDidChangeConfiguration((e) => {
			if (!e.affectsConfiguration('vibeCheck.autoQuiz')) {
				return;
			}
			const newVal = vscode.workspace
				.getConfiguration('vibeCheck')
				.get<boolean>('autoQuiz', false);
			const turnedOn = newVal === true && lastAutoQuiz === false;
			lastAutoQuiz = newVal;
			if (suppressAutoQuizWatcher || !turnedOn) {
				return;
			}
			suppressAutoQuizWatcher = true;
			void enableAutoModeFlow(context, 'settings').finally(() => {
				lastAutoQuiz = vscode.workspace
					.getConfiguration('vibeCheck')
					.get<boolean>('autoQuiz', false);
				suppressAutoQuizWatcher = false;
			});
		})
	);

	let lastModuleAt = 0;
	let inFlight = false;
	let currentToken: { cancelled: boolean } | null = null;

	sidebar.setCancelGenerationHandler(() => {
		if (!inFlight || !currentToken) {
			return;
		}
		currentToken.cancelled = true;
		telemetry.track('module.generation_cancelled', {});
		inFlight = false;
		sidebar.setGenerating(false);
		sidebar.notifyError('Generation cancelled.');
	});

	const generateModule = async (
		topic: Topic,
		opts?: {
			explicitCode?: string;
			explicitFile?: string;
			explicitRange?: { start: number; end: number };
			/** Lines within explicitCode/file the questions should center on (e.g. an AI insertion). */
			focusRange?: { start: number; end: number };
			/** Auto-fired modules quiz the same code from multiple angles (one topic per lesson). */
			mixed?: boolean;
			/** 'tour' forces a multi-file codebase tour; 'file' just the active file; default 'auto'. */
			scope?: 'auto' | 'tour' | 'file';
		}
	): Promise<void> => {
		if (inFlight) {
			vscode.window.showInformationMessage('Vibe Check is already generating.');
			return;
		}
		const track = fsrs.getProgress().activeTrack;
		inFlight = true;
		const token = { cancelled: false };
		currentToken = token;
		sidebar.setGenerating(true, topic);

		const startedAt = Date.now();
		try {
			// For code modules with no explicit selection, steer away from files we
			// just quizzed so successive modules tour the codebase instead of looping.
			const avoidFiles =
				topic === 'code' && !opts?.explicitCode ? fsrs.recentSourceFiles(8) : undefined;
			const ctx = await gatherer.gather(topic, {
				explicitCode: opts?.explicitCode,
				explicitFile: opts?.explicitFile,
				explicitRange: opts?.explicitRange,
				focusRange: opts?.focusRange,
				scope: opts?.scope,
				avoidFiles,
			});
			if (token.cancelled) {
				return;
			}
			const contextChars = ctx.segments.reduce((n, s) => n + s.content.length, 0);
			const isTour = ctx.segments.length > 1;
			// Tour modules vary by file already; mixed-angle only applies to a single chunk.
			const topicMix =
				opts?.mixed && !isTour
					? pickMixedTopics(sizeForContext(contextChars).lessons)
					: undefined;
			const source: 'manual' | 'auto-pulse' | 'selection' =
				opts?.mixed ? 'auto-pulse' : opts?.explicitCode ? 'selection' : 'manual';
			telemetry.track('module.generation_started', {
				topic,
				track,
				source,
				mixed: !!opts?.mixed,
				contextChars,
				segments: ctx.segments.length,
				lessonCount: isTour ? ctx.segments.length : sizeForContext(contextChars).lessons,
				questionsPerLesson: sizeForContext(contextChars).questionsPerLesson,
			});
			const module = await teacher.generateModuleSkeleton({
				topic,
				track,
				segments: ctx.segments,
				topicMix,
			});
			if (token.cancelled) {
				// Discard the in-flight result — user backed out while the LLM was still thinking.
				return;
			}
			// Generate lesson 1's questions while the overlay is still up, so the
			// module opens instantly playable instead of hitting a second LLM wait
			// on first click. Non-fatal — on failure the lazy path takes over.
			try {
				const firstLesson = module.lessons[0];
				if (firstLesson) {
					firstLesson.questions = await teacher.generateLessonQuestions(module, firstLesson);
				}
			} catch (err) {
				console.warn('[VibeCheck] Lesson-1 pre-generation failed (will generate lazily):', err);
			}
			if (token.cancelled) {
				return;
			}
			fsrs.addModule(module);
			const firstLesson = module.lessons[0];
			if (firstLesson?.questions?.length) {
				// addModule persisted the questions inside the module; mirror them
				// into the FSRS card pool the same way the lazy path does.
				fsrs.saveLessonQuestions(module.id, firstLesson.id, firstLesson.questions);
			}
			lastModuleAt = Date.now();
			telemetry.track('module.generation_completed', {
				topic,
				track,
				durationMs: Date.now() - startedAt,
				lessons: module.lessons.length,
			});
			sidebar.openModule(module.id);
			vscode.window.showInformationMessage(
				`Vibe Check: created module "${module.title}" with ${module.lessons.length} lesson${module.lessons.length === 1 ? '' : 's'}.`
			);
		} catch (err) {
			if (token.cancelled) {
				return;
			}
			const msg = (err as Error).message;
			console.error('[VibeCheck] Module generation failed:', err);
			let providerLabel = 'unknown';
			try {
				providerLabel = (await registry.resolveActive()).provider.id;
			} catch {
				// resolveActive can throw before any provider is configured — fine.
			}
			telemetry.track('module.generation_failed', {
				topic,
				track,
				provider: providerLabel,
				errorClass: (err as Error).constructor?.name ?? 'Error',
			});
			sidebar.notifyError(`Module generation failed: ${msg}`);
			vscode.window.showWarningMessage(`Vibe Check: ${msg}`);
		} finally {
			if (currentToken === token) {
				currentToken = null;
				if (!token.cancelled) {
					inFlight = false;
					sidebar.setGenerating(false);
				}
			}
		}
	};

	sidebar.setTrackChangeHandler(async (track: Track) => {
		if (!TRACKS.includes(track)) {
			return;
		}
		await fsrs.setActiveTrack(track);
	});

	sidebar.setGenerateHandler(async (topic: Topic, genOpts) => {
		if (!TOPICS.includes(topic)) {
			return;
		}
		await generateModule(topic, { scope: genOpts?.scope });
	});

	sidebar.setPickFileHandler(async () => {
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			vscode.window.showInformationMessage('Vibe Check: open a workspace folder to pick a file.');
			return;
		}
		const root = folders[0].uri;
		const include = new vscode.RelativePattern(
			root,
			'**/*.{ts,tsx,js,jsx,mjs,cjs,py,rs,go,java,kt,kts,cs,cpp,cc,cxx,c,h,hpp,rb,php,swift,dart,ex,exs,hs,scala,clj,lua,sh,bash,zsh}'
		);
		const exclude =
			'**/{node_modules,dist,out,build,.next,.nuxt,.svelte-kit,.turbo,.cache,vendor,target,coverage,__pycache__,.venv,venv,env,bin,obj,.gradle,Pods,DerivedData}/**';
		const uris = await vscode.workspace.findFiles(include, exclude, 500);
		if (uris.length === 0) {
			vscode.window.showInformationMessage('Vibe Check: no source files found to quiz on.');
			return;
		}
		const items = uris
			.map((uri) => ({
				label: path.basename(uri.fsPath),
				description: vscode.workspace.asRelativePath(uri),
				uri,
			}))
			.sort((a, b) => a.description.localeCompare(b.description));
		const choice = await vscode.window.showQuickPick(items, {
			placeHolder: 'Pick a file to quiz on',
			matchOnDescription: true,
		});
		if (!choice) {
			return;
		}
		let content = '';
		try {
			content = new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(choice.uri));
		} catch {
			vscode.window.showWarningMessage(`Vibe Check: couldn't read ${choice.label}.`);
			return;
		}
		if (content.trim().length < 40) {
			vscode.window.showInformationMessage('Vibe Check: that file is too small to quiz on.');
			return;
		}
		await generateModule('code', {
			explicitCode: content,
			explicitFile: choice.uri.fsPath,
			explicitRange: { start: 0, end: Math.max(0, content.split('\n').length - 1) },
			scope: 'file',
		});
	});

	sidebar.setLessonStartHandler(async (moduleId, lessonId): Promise<QuizSession | null> => {
		const found = fsrs.getLesson(moduleId, lessonId);
		if (!found) {
			return null;
		}
		const { module, lesson } = found;
		if (lesson.state === 'locked') {
			sidebar.notifyError('This lesson is locked. Pass the previous one first.');
			return null;
		}

		let questions = lesson.questions;
		// Treat lessons with < 2 questions as stale (older builds let single-question lessons through,
		// which causes the lesson to immediately complete after one answer). Regenerate.
		const needsRegen = !questions || questions.length < 2;
		if (needsRegen) {
			sidebar.setGenerating(true, module.topic);
			try {
				questions = await teacher.generateLessonQuestions(module, lesson);
				fsrs.saveLessonQuestions(module.id, lesson.id, questions);
			} catch (err) {
				const msg = (err as Error).message;
				console.error('[VibeCheck] Lesson question generation failed:', err);
				sidebar.notifyError(`Couldn't generate lesson: ${msg}`);
				return null;
			} finally {
				sidebar.setGenerating(false);
			}
		}

		// Prefetch next lesson's questions in the background — by the time the user passes,
		// the next lesson is already loaded so unlocking is instant.
		const nextLesson = module.lessons[lesson.index + 1];
		if (nextLesson && (!nextLesson.questions || nextLesson.questions.length === 0)) {
			void (async () => {
				try {
					const prefetchStart = Date.now();
					const next = await teacher.generateLessonQuestions(module, nextLesson);
					fsrs.saveLessonQuestions(module.id, nextLesson.id, next);
					telemetry.track('lesson.prefetch_completed', {
						lessonIndex: nextLesson.index,
						durationMs: Date.now() - prefetchStart,
					});
				} catch (err) {
					// Silent failure — user will see the normal generation when they reach the lesson.
					console.warn('[VibeCheck] Lesson prefetch failed (non-fatal):', err);
				}
			})();
		}

		if (!questions || questions.length === 0) {
			return null;
		}

		return {
			moduleId: module.id,
			lessonId: lesson.id,
			title: `${module.title} · ${lesson.title}`,
			topic: module.topic,
			track: module.track,
			questions,
			currentIndex: 0,
			startedAt: Date.now(),
			isReview: false,
		};
	});

	sidebar.setReviewStartHandler(async (): Promise<QuizSession | null> => {
		const track = fsrs.getProgress().activeTrack;
		const due = fsrs.dueCards();
		if (due.length === 0) {
			return null;
		}
		const questions = due.slice(0, 5).map((c) => c.question);
		return {
			moduleId: 'review',
			lessonId: `review-${Date.now()}`,
			title: `Review (${questions.length})`,
			topic: questions[0].topic,
			track,
			questions,
			currentIndex: 0,
			startedAt: Date.now(),
			isReview: true,
		};
	});

	sidebar.setSessionFinishHandler(async (session, correctCount) => {
		if (session.isReview) {
			return { passed: correctCount >= Math.ceil(session.questions.length * 0.8) };
		}
		return fsrs.recordLessonResult(
			session.moduleId,
			session.lessonId,
			correctCount,
			session.questions.length
		);
	});

	sidebar.setWrongFeedbackHandler(async (questionId, userAnswerText) => {
		const session = sidebar.currentSession();
		const q = session?.questions.find((qq) => qq.id === questionId);
		if (!q) {
			return 'Question expired.';
		}
		try {
			return await teacher.explainWrongAnswer(q, userAnswerText, describeCorrectAnswer(q));
		} catch (err) {
			console.error('[VibeCheck] Personalized explanation failed:', err);
			return q.explanation;
		}
	});

	sidebar.setFinalizeHandler(async (questionId, outcome) => {
		try {
			await fsrs.grade(questionId, outcome === 'correct');
		} catch (err) {
			// Card can be gone mid-session (e.g. module deleted in another view).
			// Grading failure must never break lesson advancement.
			console.warn('[VibeCheck] grade failed (non-fatal):', err);
		}
	});

	pulse.onPulse(async (ev: PulseEvent) => {
		if (inFlight) {
			return;
		}
		if (ev.insertedText.trim().length < 40) {
			return;
		}

		const lineCount = ev.insertedText.split('\n').length;
		const charCount = ev.insertedText.length;
		// Always show the non-blocking pulse card — it has a "VIBE CHECK ME" button so
		// the user can generate manually whenever they like, without auto-mode spending tokens.
		sidebar.notifyPulse({ chars: charCount, lines: lineCount });

		const cfg = vscode.workspace.getConfiguration('vibeCheck');
		const autoQuiz = cfg.get<boolean>('autoQuiz', false);
		telemetry.track('pulse.observed', { chars: charCount, lines: lineCount, autoQuiz });

		// Manual is the base: when auto-mode is off we DON'T nag with a modal and we DON'T
		// spend any tokens. The sidebar pulse card is the (free) invitation to generate.
		if (!autoQuiz) {
			return;
		}

		// Never auto-fire while a lesson is in progress — generating a module the
		// user didn't ask for mid-question burns tokens and steals attention.
		// The pulse card above still invites a manual generation afterwards.
		if (sidebar.hasActiveSession()) {
			return;
		}

		// Auto-mode is on — honour the configured throttle so we don't burn tokens on
		// every insertion. Effective gap = max(hard cooldown, user's frequency setting).
		const throttleMin = cfg.get<number>('autoQuizThrottleMinutes', 60);
		const throttleMs = Math.max(QUIZ_COOLDOWN_MS, throttleMin * 60_000);
		if (Date.now() - lastModuleAt < throttleMs) {
			return;
		}

		telemetry.track('pulse.auto_fired', { chars: charCount, lines: lineCount });
		vscode.window.setStatusBarMessage(
			`$(mortar-board) Vibe Check: quizzing ${lineCount} lines…`,
			6000
		);

		// Quiz the WHOLE enclosing file, with the inserted lines marked as the
		// focus — so the learner understands how the AI's code fits its
		// surroundings, not just N orphaned lines. makeSegment windows large files
		// around the focus so the inserted block is never the part that gets cut.
		const fileText = ev.document.getText();
		// Auto-fire = mix topic angles (code → security → architecture → tools → code-deep)
		await generateModule('code', {
			explicitCode: fileText,
			explicitFile: ev.document.fileName,
			explicitRange: { start: 0, end: Math.max(0, ev.document.lineCount - 1) },
			focusRange: ev.lineRange,
			mixed: true,
		});
	});

	context.subscriptions.push(
		vscode.commands.registerCommand('vibeCheck.startReview', async () => {
			telemetry.track('command.invoked', { command: 'vibeCheck.startReview' });
			const track = fsrs.getProgress().activeTrack;
			const due = fsrs.dueCards();
			if (due.length === 0) {
				telemetry.track('review.empty', { track });
				vscode.window.showInformationMessage(
					'Vibe Check: nothing due for review right now.'
				);
				return;
			}
			sidebar.startSession({
				moduleId: 'review',
				lessonId: `review-${Date.now()}`,
				title: `Review (${Math.min(5, due.length)})`,
				topic: due[0].question.topic,
				track,
				questions: due.slice(0, 5).map((c) => c.question),
				currentIndex: 0,
				startedAt: Date.now(),
				isReview: true,
			});
		}),
		vscode.commands.registerCommand('vibeCheck.newModule', async () => {
			telemetry.track('command.invoked', { command: 'vibeCheck.newModule' });
			sidebar.openPicker();
		}),
		vscode.commands.registerCommand('vibeCheck.quizSelection', async () => {
			telemetry.track('command.invoked', { command: 'vibeCheck.quizSelection' });
			const editor = vscode.window.activeTextEditor;
			if (!editor || editor.selection.isEmpty) {
				vscode.window.showInformationMessage(
					'Vibe Check: select code first, then run this command.'
				);
				return;
			}
			const code = editor.document.getText(editor.selection);
			await generateModule('code', {
				explicitCode: code,
				explicitFile: editor.document.fileName,
				explicitRange: {
					start: editor.selection.start.line,
					end: editor.selection.end.line,
				},
			});
		}),
		vscode.commands.registerCommand('vibeCheck.setTrack', async () => {
			telemetry.track('command.invoked', { command: 'vibeCheck.setTrack' });
			const choice = await vscode.window.showQuickPick(
				TRACKS.map((t) => ({ label: t })),
				{ placeHolder: 'Select your active track' }
			);
			if (!choice) {
				return;
			}
			await fsrs.setActiveTrack(choice.label as Track);
			sidebar.refresh();
		}),
		vscode.commands.registerCommand('vibeCheck.openWalkthrough', async () => {
			telemetry.track('command.invoked', { command: 'vibeCheck.openWalkthrough' });
			telemetry.track('walkthrough.opened', { source: 'command' });
			await vscode.commands.executeCommand(
				'workbench.action.openWalkthrough',
				walkthroughId,
				false
			);
		}),
		vscode.commands.registerCommand('vibeCheck.runSetup', async () => {
			telemetry.track('command.invoked', { command: 'vibeCheck.runSetup' });
			suppressAutoQuizWatcher = true;
			try {
				await runFirstRunOnboarding(context, { force: true });
			} finally {
				lastAutoQuiz = vscode.workspace
					.getConfiguration('vibeCheck')
					.get<boolean>('autoQuiz', false);
				suppressAutoQuizWatcher = false;
			}
			sidebar.setUserName(getUserName(context));
			sidebar.refresh();
		}),
		vscode.commands.registerCommand('vibeCheck.resetProgress', async () => {
			telemetry.track('command.invoked', { command: 'vibeCheck.resetProgress' });
			const choice = await vscode.window.showWarningMessage(
				'Reset all Vibe Check progress (XP, streaks, modules, due cards)?',
				{ modal: true },
				'Reset'
			);
			if (choice === 'Reset') {
				telemetry.track('progress.reset', {});
				await fsrs.resetAll();
				sidebar.refresh();
				vscode.window.showInformationMessage('Vibe Check: progress reset.');
			}
		}),
		vscode.commands.registerCommand('vibeCheck.toggleTelemetry', async () => {
			telemetry.track('command.invoked', { command: 'vibeCheck.toggleTelemetry' });
			await showTelemetrySettings(telemetry);
		})
	);
}

export async function deactivate(): Promise<void> {
	try {
		await Telemetry.get().dispose();
	} catch {
		// Telemetry was never initialized — fine.
	}
}

function describeCorrectAnswer(q: Question): string {
	if (q.type === 'multiple-choice' || q.type === 'fill-blank') {
		return q.options[q.correctIndex];
	}
	return q.correctSequence.map((l, i) => `${i + 1}. ${l}`).join('\n');
}
