# Private Voice Coach

Only the separate Android Voice Test package opts into these tools. The main app keeps its pre-existing owner workout pilot. The private Home and workout controls share a single microphone and session. The private pilot requires the owner’s live session, the existing admin preview check and a normal account view. The planner repeats the identity and admin check on every model request. There is no public announcement, tour or member rollout.

## Data flow

- One tap captures one local utterance. Android WebViews use the existing opt-in English recognition download. No audio is sent to the planner. Hands-free workout coaching is still separate.
- The Netlify function `balance-voice` sends the transcript, relevant exercise names, last completed set, pending confirmation and up to five recent exchanges to OpenAI with `store: false`. The app clears conversation context on exit, sign-out, Stop or five minutes of inactivity. Server credentials and user tokens stay outside model input. The deployment uses the existing OpenAI configuration and supports `OPENAI_MODEL_CHAIN_VOICE` (first model).
- The model chooses one strict function call. Add new tools to `netlify/functions/_lib/balance-voice.js` and implement a narrow handler in `js/dashboard/voice-tools.js` or the workout player. Never accept a model-supplied database query, owner, storage path, arbitrary route or executable string. Return a receipt derived from the app.
- Reads and saves use the signed-in Supabase client. Story storage access lists metadata in the owner's stories folder. It never retrieves the media. Food analysis uses Balance’s text analyser. Nutrition values are estimates.
- Identical descriptions in the same meal slot on the same local date map to one diary ID. Use the manual diary for a genuinely separate identical meal. A different existing daily weigh-in requires confirmation. Weight and meal dates support today and yesterday.
- Sets remain editable until Finish. The private workout backup and retry queue preserve row IDs for readback after a lost acknowledgement. Unchanged prefilled rows are excluded from voice sessions. The original offline workout controls remain available when planning is unavailable.

## Private evaluation

For `private_v1`, test whether one-shot speech completes more common tasks without manual navigation. On 9 January 2027 review successful end-to-end fixture scenarios and owner feedback. Track the proportion of supported scenarios with verified results, clarification count and duplicate attempts. Treat any cross-account access, duplicate row or false success as a release blocker. `voice_coach_plan` records only variant and tool category, never inputs or results.

Run `node --test tests/balance-voice.test.js tests/workout-pilot-recovery.test.js tests/workout-talk.test.js tests/workout-report.test.js tests/workout-swipe-player.test.js tests/workout-voice-preview.test.js` and `python tests/voice-pilot-browser.py` with Chrome configured through `CHROME`. Browser requests are intercepted and persistence is synthetic.
