# CalorieBuddha

A phone-first daily meal diary built with Next.js and TypeScript.

## Run locally

Install Node.js 20.9 or later and run the following from the project directory.

```sh
npm install
npm run dev
```

Open http://localhost:3000. The diary starts on the device's local calendar date. Use Earlier and Later to move through your history or Today to return to the current date. Without Supabase configuration, the diary and memories use browser storage. With Supabase configured, sign in for private cross-device storage.

## Nutrition estimates

The diary remains usable without an API key. To use existing Claude API credits, create an API key in the Claude Console and put it in `.env.local` in the project root (see `.env.example`):

```env
NUTRITION_PROVIDER=anthropic
ANTHROPIC_API_KEY=your_api_key_here
```

The Claude backend uses `claude-haiku-5-5` through the Messages API. It caps web search at three searches per estimate to manage usage. Enable web search for the Claude API organization if needed. You can keep using the existing OpenAI backend with:

```env
NUTRITION_PROVIDER=openai
OPENAI_API_KEY=your_api_key_here
```

The OpenAI backend uses `gpt-6.1-terra` through the Responses API. With `NUTRITION_PROVIDER` unset, Claude is used when an Anthropic key is present, or OpenAI when only its key is configured. Both keys may be saved in the same file. Each estimate uses the selected provider, and errors do not trigger a paid request to the other provider. Restart the dev server after changing configuration. API usage, including product web lookups, is billed by the selected provider. Keep this prototype local until private sign-in is connected, as the estimation endpoint currently has no authentication.

- Write naturally in one diary field, including eaten meals, intended meals, corrections and updates. The AI classifies entries into eaten, planned or unclear and reconciles a planned meal later eaten to avoid counting the same serving twice. Existing notes and separately saved plans are displayed together, with prior plans marked; editing the combined diary saves it under its own date-specific key. Previous estimates remain stored and require re-estimation with the updated workflow.
- Tap Estimate to send the selected date's diary and reference data for analysis. Eaten totals include consumed food, while projected totals include both eaten and planned meals. Expand Food breakdown & assumptions to see the item-level estimates, and add any requested clarification directly in the diary. Entries whose food, quantity or status cannot be reliably estimated are excluded from totals.
- My memories accepts natural-language meals, labels and personal measurements, with optional names and aliases. The existing usual shake and saved product labels are available as initial browser memories. Use + Eaten or + Planned on a saved meal to add a natural reference to the diary, or type its name naturally.
- The backend selects relevant reference versions by names, aliases and overlapping meaningful terms, then resolves relevant ingredient labels from matched recipes. At most 12 references and 30,000 serialized characters are sent. Matching supplied labels take priority over web searching. Each estimate preserves the exact reference versions it received.
- Editing a memory appends a version. New estimates append to the day's estimate history. Earlier estimates and their original content stay available even after memory updates. A changed diary note requires re-estimation. No automatic AI calls occur while typing.
- When you correct an estimate in the diary, the next estimate can suggest reusable facts to remember, including family recipes and personal Hinglish portion terms. Confirm **Save to memory** or **Save new version** to persist a suggestion. Suggestions use English/Hinglish aliases and matching normalizes common spelling variants.
- Re-estimation reconciles the current diary against its latest saved item calculations. The backend copies unchanged nutrients, assumptions and sources exactly, including planned-to-eaten changes. New or corrected foods are estimated separately; an earlier label can be reused as a proportional calculation basis. Relevant changed memory versions invalidate reuse for affected items. Each new estimate remains a separate historical record.

### Reusable food calculation catalog

1. The nutrition route verifies the account, retrieves relevant current memory versions, and loads the selected day's latest estimate.
2. The backend normalizes diary terms and matching recipe ingredients, then calls `search_food_calculations`. PostgreSQL uses the GIN index on `food_calculations.search_terms` and the user's own rows to find overlapping terms. It checks stored memory dependencies against their current versions and only returns calculations connected to the latest estimate of an earlier date. It returns up to 32 compact candidate calculations, with no historical diary snapshots.
3. `src/lib/estimate-reuse.ts` checks whether newly relevant memories invalidate a candidate, removes duplicate same-day calculations, and sends at most 16 historical candidates (bounded to 20,000 serialized characters). Existing deployments awaiting the migration and local browser mode retain the earlier snapshot-based retrieval.
4. The AI interprets the current diary and chooses a same-day or historical candidate only when the food, recipe, preparation and amount are equivalent. It can use a previous calculation as a proportional basis for quantities that change, or estimate from scratch if the food or context changed. Earlier candidates never count as food unless the current diary records that food.
5. The server validates the candidate index and copies reused nutrient values, portion, assumptions and trusted source links exactly. It records the source estimate ID, item index and calendar date in `reusedFrom`. For new calculations, the AI returns optional structured food details and explicit IDs of contributing memories; the server resolves those IDs to the supplied immutable versions, adding conservative inferred links where appropriate. The estimate insert triggers a transactional catalog insert or reuse and an `estimate_food_calculations` link. `calculation_memory_dependencies` holds the exact versions. Generic foods may have zero dependency rows. Historical snapshots remain intact.

The [calculation catalog migration](supabase/migrations/202612200001_food_calculations.sql) creates the three tables and indexed search function, and backfills each previously calculated item from existing estimate snapshots without updating or deleting diary or estimate rows. Earlier snapshots only recorded estimate-level memories, so their dependency provenance is labeled `inferred`; ambiguous or missing historical references are conservatively excluded from reuse when recognized. New calculations carry item-level dependencies. A fingerprint includes the calculation inputs and values so different old results remain distinct; exact reuse links the existing calculation ID directly.

```sh
npm run lint
npm run typecheck
npm run build
```

## Connect Supabase

1. Create a project in the [Supabase dashboard](https://supabase.com/dashboard/projects).
2. Open the project's SQL Editor, paste and run [`supabase/migrations/202612190001_persistent_memory.sql`](supabase/migrations/202612190001_persistent_memory.sql) once, followed by [`supabase/migrations/202612200001_food_calculations.sql`](supabase/migrations/202612200001_food_calculations.sql) once. Existing projects that already applied the first migration need only the second. Both preserve account isolation with row-level security.
3. Enable email/password authentication and configure the Auth Site URL and redirect URLs for `http://localhost:3000` (and your eventual deployed URL). Email confirmation can remain enabled.
4. Copy the project URL and publishable key from your project's Connect or API Keys settings into `.env.local` alongside your existing AI configuration:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your_publishable_key
```

5. Create your account in Supabase Authentication, or temporarily set `NEXT_PUBLIC_ALLOW_SIGNUP=true` if self-registration is enabled for this project. Restart the dev server and sign in. Use **Account and browser data → Import browser data** on the device where you used the original diary. The import adds missing dates and immutable records while leaving existing account diary dates and original browser data intact. It can be retried.

Supabase's publishable key is meant for browser use; database passwords and privileged service keys are never needed in the app. Authenticated requests use row-level security, and the nutrition API verifies the session before reading memories or calling the model. Browser drafts are scoped to the signed-in user's ID; revisions detect conflicting edits from other devices, with an explicit choice of which note to keep. If neither Supabase environment setting is configured, local mode remains available for development; keep that mode local because the AI route has no sign-in requirement there.

Keep dates as local calendar dates throughout so entries stay attached to the intended day.

## Private Vercel deployment

Use the Next.js preset and your personal Vercel Hobby project. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NUTRITION_PROVIDER=anthropic`, and `ANTHROPIC_API_KEY` in the project's Production environment before deploying. Keep the Anthropic key server-side. Self-registration is hidden by default; turn off **Allow new users to sign up** in the Supabase Auth settings to enforce this on the backend. Use the Supabase Authentication dashboard to provision approved accounts.

Set the Supabase Auth Site URL to the deployed HTTPS address and retain `http://localhost:3000` in the redirect allowlist for local development. Existing Supabase users can sign in with their usual credentials. The existing PostgreSQL project remains the source of diary data and estimates.

The GitHub repository is connected to Vercel, with `main` as the production branch. Push changes to `main` to trigger a new production deployment. Review the build and deployment status in the Vercel dashboard. Keep `.env.local` out of Git and manage production credentials through Vercel's Environment Variables settings.

## Voice notes

Set `GROQ_API_KEY` in `.env.local` for local testing and in the appropriate Vercel environment for hosted use. Signed-in users can tap **Voice note**, record up to 90 seconds and stop to add the transcription to the diary. Existing text is preserved, and only the resulting diary text is saved. Nutrition estimation remains manual. The transcription endpoint uses `whisper-large-v3-turbo` by default, configurable with `GROQ_TRANSCRIPTION_MODEL`.
