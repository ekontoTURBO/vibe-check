# Working on Vibe Check

## 1 · Start

```bash
npm install
npm run build
```

Open the folder in VS Code and press F5. A second window opens with the extension in it. Open a folder with a README there.

## 2 · Checks

```bash
npm run package     # types, lint and the small build that ships
npm test            # quick tests, free, need Node 22 or newer
npm run test:live   # real conversations with GEMINI_API_KEY, ANTHROPIC_API_KEY or OPENAI_API_KEY, costs a little
```

## 3 · How it fits together

| File | What it does |
|---|---|
| `src/extension.ts` | Connects the editor to everything else: bottom bar, messages, commands |
| `src/Guide.ts` | What happens between Start and the next step. Knows nothing about VS Code, so the tests run it directly |
| `src/Project.ts` | The only file that reads and writes the project |
| `src/ai/providers.ts` | One request to Gemini, Claude or OpenAI, and what their errors mean |
| `src/ai/AiChoice.ts` | Copilot, and choosing an AI |
| `src/Panel.ts`, `src/webview/` | The side panel |
| `src/shared/` | Copied from [vibe-check-next](https://github.com/ekontoTURBO/vibe-check-next) with `node scripts/sync-shared.mjs <path to it>`. Change it there, not here |

Rules worth keeping:

- **`.vibe-check/journey.md` is the truth.** The Claude Code version writes the same file, so it is read again before every change, and never overwritten when something else changed it.
- **Notes can come from a stranger.** A downloaded project may contain them. They are not sent to the AI and no step from them is shown as ours until the person says they are theirs.
- **An answer is never lost.** After any failure it is still in the box, and Try again sends it.
- **The panel shows text only.** Nothing from the notes or the AI becomes HTML.
- **The AI is only asked after a press.** Never on start or on a timer.

## 4 · Stored values

| Where | Key | What |
|---|---|---|
| Safe storage | `vibeCheck.apiKey.<gemini, anthropic, openai>` | Keys, same names as before 1.0 |
| `globalState` | `step:<folder>`, `nudge:<folder>`, `off:<folder>` | Which step is ours, last reminder, switched off |
| `globalState` | `talk:<folder>` | Open question and an answer that was not used yet. Empty after each step |
| `globalState` | `vibeCheck.hasMetGlitch` | The hello was shown |
| `globalState` | `vibeCheck.cards.v3`, `.modules.v3`, `.progress.v3` | Lessons from before 1.0. Left alone |

## 5 · Publishing

### One-time setup
1. GitHub repo created and pushed
2. Eclipse Foundation account at [open-vsx.org](https://open-vsx.org/) via GitHub login
3. ECA signed at [accounts.eclipse.org/user/eca](https://accounts.eclipse.org/user/eca)
4. Namespace created at open-vsx.org/user-settings/namespaces
5. Access token generated at open-vsx.org/user-settings/tokens — **save it in your password manager**
6. `npm install -g @vscode/vsce ovsx`
7. `package.json` `publisher` field matches the namespace exactly

### Per-release flow
```bash
# 1. Bump version in package.json (or use vsce package patch / minor / major)
#    e.g. "version": "1.0.0"

# 2. Build & verify
npm run package && npm test && npm run test:live

# 3. Package locally
vsce package
# produces vibe-check-1.0.0.vsix at repo root

# 4. (Optional but strongly recommended) sideload-test in clean profile
code --profile=vibecheck-test --install-extension vibe-check-1.0.0.vsix
# press Start, answer the question, get a step, say how it went

# 5. Publish
ovsx publish vibe-check-1.0.0.vsix -p <your-token>

# 6. Tag the release in git
git tag v1.0.0
git push --tags

# 7. Verify on https://open-vsx.org/extension/<your-namespace>/vibe-check
```

### If `ovsx publish` errors

| Error | Fix |
|---|---|
| `Namespace not found` | `package.json` `publisher` field doesn't match your Open VSX namespace exactly (case-sensitive) |
| `Version already published` | Bump `version` in `package.json` — Open VSX never lets you overwrite a version |
| `Could not validate license` | Check `LICENSE` file exists at repo root, manifest `license` field matches |
| `Missing repository field` | Add `repository.url` to `package.json` |
| `User is missing the publisher rights for this namespace` | Token doesn't belong to a member of the namespace, or namespace not yet created |

### VS Code Marketplace — and the two-name reality ⚠️

We ship to **both** registries, and they carry **different, permanent extension ids**:

| Registry | Package `name` | Extension id | Used by |
|---|---|---|---|
| Open VSX | `vibe-check` | `cognitra.vibe-check` | Antigravity, Cursor, Windsurf, VSCodium |
| VS Code Marketplace | `vibe-check-cognitra` | `cognitra.vibe-check-cognitra` | official VS Code |

An extension id is `publisher.name` and **cannot be renamed once published** — that's why the two listings diverged (the Marketplace upload used `vibe-check-cognitra`). The code no longer hard-codes the id: the **same source behaves correctly under either name**.

The catch: a registry matches updates by the id baked into the `.vsix`, so **each store needs its own package `name` at package time.** The committed default is `vibe-check` (Open VSX). For a Marketplace release you must temporarily flip the name.

**Open VSX release** (default name — no change needed):
```bash
vsce package                       # vibe-check-X.Y.Z.vsix  (id: cognitra.vibe-check)
ovsx publish vibe-check-X.Y.Z.vsix -p <ovsx-token>
```

**Marketplace release** (flip name → package → publish → restore):
```bash
# temporarily set "name": "vibe-check-cognitra" in package.json
vsce package                       # vibe-check-cognitra-X.Y.Z.vsix (id: cognitra.vibe-check-cognitra)
vsce publish                       # (after: vsce login cognitra)
git checkout -- package.json       # restore the committed name
```
Do NOT publish a `vibe-check`-named vsix to the Marketplace or a `vibe-check-cognitra`-named vsix to Open VSX — that creates a *third*/*fourth* orphaned listing.

Marketplace one-time setup: Azure DevOps org at [aex.dev.azure.com/me](https://aex.dev.azure.com/me) → PAT (scopes: Marketplace → Manage) → publisher `cognitra` at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) → `vsce login cognitra`.
