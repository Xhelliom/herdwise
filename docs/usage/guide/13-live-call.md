# Live call with an agent

**Status:** ✅ decided — 2026-12-19.

Needs your own OpenAI key (paid): [Dictation](./10-dictation-read-aloud.md), “OpenAI (paid)”.

## Use
1. Open the orchestrator's view, or any agent's, and tap **Talk live**. The voice says “Hi”, then listens.
2. Ask. Two kinds of answers:
   - **At once**, from the board's state: lots in progress, agents at work, blocked or stopped cards and why, latest deliveries, what waits for your decision or review.
   - **Through the agent**, for everything else and for any action: why, how, the code, “launch the next lot”. If it takes research, you first hear one sentence with what is already known, then the result.
3. Say goodbye, or tap the cross. The voice says goodbye and the call closes three seconds later; speak in the meantime and it stays open. If an answer is still due, it tells you it will be on the screen. When in doubt, it asks first.

From a card's agent, the voice only knows that card and its lot.

## What leaves your machine
During a call, OpenAI receives the audio, your latest exchanges with that agent, its answers, and **the board's state: card and lot titles of that project**, their progress, why a card is blocked, open decisions. Never a file, a diff or another project. Don't put in a title what must not leave.

## Where the time goes
**Settings → Voice → Call journal**: open a call. Each request shows its steps: small model, typed to the agent, agent, handed to the voice (or to the phone, when Herdwise lost its own line to the call). Kept on this machine for 7 days.

**Traps**
- The answer reaches the voice even with the page hidden, as long as your phone keeps the call's sound and microphone running in the background.
- “What can I test?” goes through the agent: the Testing page is not in the board's state.
