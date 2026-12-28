# Privacy

**We collect nothing.** Vibe Check has no server, no account and no tracking.

## What leaves your computer, and when

Only when you press Start, send an answer or press Try again, one request goes to the AI you chose. If you choose an AI after Start asked you to, the request goes out right after that.

| In the request | Why |
|---|---|
| The start of your README, package file (such as `package.json`) and `index.html` | To understand what you built |
| `.vibe-check/journey.md` | To remember your steps and what people said |
| Your last answers | To find the next step |

It goes straight from your editor to that AI service: Copilot, Google, Anthropic or OpenAI. Their privacy terms apply. On Google's free plan, Google may use what you send to improve its products.

Your other code, `.env` files and chats are never read.

## What stays on your computer

- **Your notes,** in `.vibe-check/` inside your project. A `.gitignore` in that folder keeps them out of git. The AI is told not to write down surnames, emails, phone numbers and usernames, but check the notes before you share them.
- **Your AI key,** in your editor's safe storage. It is sent only to the service it belongs to. To remove it, run **Vibe Check: Forget My AI Keys**.
- **A few small facts,** such as which step is yours and when Glitch last reminded you, in your editor's storage.

## Earlier versions

Versions up to 0.7 could send anonymous usage data, but only if you allowed it. This version has no code for that, and it removes the random id and any unsent data from your editor. Lessons from those versions stay in your editor's storage and are not used.

Questions? [Open an issue](https://github.com/ekontoTURBO/vibe-check/issues).
