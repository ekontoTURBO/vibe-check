// The side panel: a page without access to anything. It gets text to show and sends back which button was pressed.
import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { asPanelMessage, type PanelMessage, type State } from './protocol';

export class Panel implements vscode.WebviewViewProvider {
	static readonly id = 'vibeCheck.sidebar';
	private view: vscode.WebviewView | undefined;
	private state: State | undefined;

	constructor(private readonly media: vscode.Uri, private readonly onMessage: (message: PanelMessage) => void) {}

	get isVisible(): boolean {
		return this.view?.visible ?? false;
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		view.webview.options = { enableScripts: true, localResourceRoots: [this.media] };
		view.webview.onDidReceiveMessage((raw) => {
			const message = asPanelMessage(raw);
			if (message?.type === 'ready') {
				this.send();
			}
			if (message) {
				this.onMessage(message);
			}
		});
		view.onDidDispose(() => (this.view = undefined));
		view.webview.html = this.html(view.webview);
	}

	show(state: State): void {
		this.state = state;
		this.send();
	}

	private send(): void {
		if (this.state) {
			void this.view?.webview.postMessage(this.state);
		}
	}

	private html(webview: vscode.Webview): string {
		const nonce = randomBytes(16).toString('hex');
		const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.media, name));
		const rules = `default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}'`;
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${rules}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${file('panel.css')}">
<title>Vibe Check</title>
</head>
<body>
<main id="app"></main>
<script nonce="${nonce}" src="${file('panel.js')}"></script>
</body>
</html>`;
	}
}
