# MILDINCIDENT V2

A private editorial workspace for source-backed culture stories and Instagram carousels. Build a reusable editorial preset, choose a story, then curate photographs, write the caption and choose a track in Studio. Prepare post fills missing pieces and keeps saved choices. Approve the assembled post once to send an unscheduled Buffer draft.

Sprint 2 includes independent research and writing languages, catalogue-verified music recommendations and a manual Instagram finishing step for carousel music. The connected fixture workflow passes. Live Buffer channel reads succeeded. [Sprint 2 verification](docs/sprint-2-results.md) · [Real post package](docs/real-post-sprint-2.md) · [Render staging](docs/render-staging.md)

## Run locally

Use Node 24.10 or later. Copy .env.example to .env and set MI_STUDIO_PASSWORD and MI_SESSION_KEY privately. Use MI_SECURE_COOKIES=0 for local HTTP only.

```sh
npm ci
npm run migrate
npm run build
npm start
```

Open http://127.0.0.1:3000/discover. The migration also runs at startup. Mount a private persistent directory at MI_DB_PATH in staging and serve Studio through HTTPS with secure cookies. The SQLite file holds stories, provenance, image bytes, choices and Buffer receipts. Back it up with SQLite's online backup mechanism or after stopping the app.

## Provider configuration

| Variable | Purpose |
| --- | --- |
| MI_DB_PATH, MI_STUDIO_PASSWORD, MI_SESSION_KEY, MI_SECURE_COOKIES | V2 storage and single-editor access. Use a distinct database per workspace and a session key of at least 32 characters. |
| OPENAI_API_KEY, MI_REASONING_MODEL, MI_VISION_MODEL | Responses API for discovery, sourced photo leads, inspection of original image bytes, caption refinement and music curation. The model IDs default to gpt-5.4-mini. Without a key, start from a cited source, edit directly, add original images and enter a track. |
| MI_SOURCE_HOSTS, MI_SOURCE_CONTACT | Public original page and CDN hosts required when outbound access uses a proxy, and an identifier sent with source requests. Allow these hosts in the runtime network policy as well. API hostnames from the installed source adapters are recognized in the app. |
| MI_IMAGE_SEARCH_PROVIDER, SERPAPI_API_KEY | Optional dedicated image search. Set `MI_IMAGE_SEARCH_PROVIDER=serpapi` and add a Free-plan `SERPAPI_API_KEY` in server secrets. The default caps are eight searches per Eastern day and 160 over a rolling 31-day window. |
| BRAVE_SEARCH_API_KEY, MI_BRAVE_AI_CONTRACT | Set `MI_IMAGE_SEARCH_PROVIDER=brave` and `MI_BRAVE_AI_CONTRACT=1` only if a separate Brave agreement permits Studio’s AI use and source benchmarking. Brave’s public terms restrict using results to evaluate or improve AI services. |
| MI_BRANDS_JSON, BUFFER_ACCESS_TOKEN, MI_ENABLE_BUFFER_DRAFTS | Server-side per-brand organization/channel ID and handle. Enable drafts explicitly after verifying API access. The token needs the permissions for channel and post reads, draft creation and asset uploads. |
| MI_PROVIDER_LOG | Set to 1 for outcome codes and operation durations. Provider request bodies, credentials and editorial text are excluded from these logs. |

The account binding belongs to the brand. Each story records its original preset and one-off direction. The app checks the bound channel before handoff and sends the exact JPEGs produced by the renderer. Buffer media uploads use uploads.buffer.com and GraphQL uses api.buffer.com. Music verification uses musicbrainz.org and retains the approved track in Studio.

Visual research starts with exact subjects, local aliases and cited original sources. Openverse and optional dedicated indexes help locate original item pages. Studio keeps ready visuals, permission requests, research references and unavailable sources easy to find. Eligible CC BY images receive creator, source, license and framing details in the final caption. Unknown evidence, named restrictions and other exceptions stay out of external drafts.

## Verify

```sh
npm test
npx playwright install chromium
npm run test:browser
npm run check:buffer
```

Build before running the browser test. Set MI_CHROMIUM to use a system Chromium and MI_CAPTURE_DIR to save screenshots. The browser suite chooses a separate new fixture database automatically. MI_FIXTURE_MODE=1 also opens the isolated fixture workspace for local exploration and uses only the test draft provider. The read-only Buffer check requires a real server-side target binding and token.

`npm run check:visual` compares Openverse, specialist catalogues and explicitly labeled original-source controls across ten fixed subjects. The benchmark opens original records and decodes sample files without a vision model. For an approved dedicated index, pass `-- --configured-index` with `MI_DB_PATH` set to the active workspace so the same quota is enforced. The benchmark uses identical search text across enabled indexes. Use its search and transfer measurements separately from live editorial verification.

The app uses dedicated-index results transiently and stores independently verified original-source records. The dedicated-index limits are configurable with `MI_IMAGE_SEARCH_DAILY_LIMIT` and `MI_IMAGE_SEARCH_MONTHLY_LIMIT`. SerpApi reports a 31-day default retention period for search data. [SerpApi pricing](https://serpapi.com/pricing) · [SerpApi legal documents](https://serpapi.com/legal) · [Brave pricing](https://api-dashboard.search.brave.com/documentation/pricing) · [Brave Search API terms](https://api-dashboard.search.brave.com/documentation/resources/terms-of-service)

[Assignment](AGENTS.md) · [Acceptance scenarios](docs/acceptance.md) · [Editorial presets](config/presets.json)

## API Usage

Insights records OpenAI usage on the private SQLite disk. Set daily and monthly USD limits there. Limits start unset. The app counts reported cost, active reservations and conservative allowances for unconfirmed requests. Windows use Eastern time and the operation start date. The guard runs before each OpenAI request, including retries. Provider cost or model usage can differ from the estimate. Operations with missing usage or unknown pricing are flagged, and unknown-priced requests are blocked when a limit is configured. Earlier usage and charges from outside this app are outside the ledger.

OpenAI's [organization usage and costs endpoints](https://platform.openai.com/docs/api-reference/usage) require an organization Admin API key. Reconciliation is optional and the application does not use that credential. Development verification with a configured database uses the same ledger.
