# Vibe Check

**You built something. Get the one next thing to do to get your first user.**

For people who can build with AI and have never sold anything. Glitch, a little robot in your editor, gives you one small step with the message already written. You do it, tell him how it went, and get the next one.

![The Vibe Check panel in VS Code. Glitch says you know who it is for. Below is today's step, a message with a Copy button, and a place to say how it went.](media/screenshots/step.png)

## How it works

1. Open your app's folder and click the robot on the left.
2. Press **Start**. Glitch reads your README and may ask one question, such as who it is for.
3. You get one step, like asking a friend one thing, and a message you can copy.
4. Say how it went. Didn't do it? No guilt, you get a smaller step. Nobody answered? You get another person to try.

What people told you is kept, so you can see what you have learned:

![Glitch with a star in his eye says you have a first user. Below, a list of what people said.](media/screenshots/first-user.png)

Your step also sits in the bar at the bottom while you code. If it is still open the next day, Glitch may remind you: at most once every 3 hours, and no more than 4 times for one step. You can switch reminders off in the panel.

## Which AI it uses

You use your own, so there is no account and nothing to pay us.

| | What you need |
|---|---|
| **Copilot** | Copilot in VS Code. No key. |
| **Gemini** | A key from [Google AI Studio](https://aistudio.google.com/app/apikey). There is a free plan. |
| **Mistral** | A key from [Mistral](https://console.mistral.ai/api-keys). It needs credit. |
| **Claude** | An API key with credit from [Anthropic](https://platform.claude.com/settings/keys). A Claude subscription does not include one. |
| **OpenAI** | An API key with credit from [OpenAI](https://platform.openai.com/api-keys). A ChatGPT subscription does not include one. |

To change it, click **AI** at the bottom of the panel. In editors without Copilot, such as Antigravity and Cursor, use a key.

**Using Claude Code?** There is a version that lives right above its prompt and needs no key: [vibe-check-next](https://github.com/ekontoTURBO/vibe-check-next). Both share the same notes, so you can switch between them.

## Your notes and your privacy

- **Your notes are one readable file,** `.vibe-check/journey.md`, in your project. You can edit or delete it. The folder tells git to ignore it, which keeps what people told you out of your repo. If you zip or upload the project some other way, leave `.vibe-check` out.
- **We collect nothing.** There is no server and no tracking.
- **When you press Start or answer,** your README, package file, `index.html`, notes and answer go to the AI named at the bottom of the panel. Your other code and `.env` files do not.
- **You send the messages, not Glitch.** You copy the text and send it yourself.
- **Notes Glitch didn't write here?** He asks if they are yours before he uses them. They may be from your terminal, or from a project you downloaded.

More in [PRIVACY.md](PRIVACY.md).

## What happened to the quizzes?

Until version 0.7 Vibe Check quizzed you about your code. That is gone. Your old lessons are still stored in your editor, but this version does not show them. To keep the quizzes, open Vibe Check in the Extensions view, choose **Install Specific Version** and pick 0.7.0.

## Help make it better

The most useful thing you can tell us is what happened after you got a step: did you do it, and if not, why? [Open an issue](https://github.com/ekontoTURBO/vibe-check/issues), and leave out the names of the people you talked to.

[MIT](LICENSE)
