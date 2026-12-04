# MILDINCIDENT V2

A private editorial workspace for source-backed culture stories and Instagram carousels. Discover leads, build the post in Studio, and approve one version for delivery as an unscheduled Buffer draft. Archive lists V2 stories. Insights shows an empty state until there are observations.

The clean-room implementation and fixture workflow are working. Live account/channel reads succeeded. See the remaining staging and provider blockers in the [verification report](docs/verification.md) and the [photo evaluation](docs/photo-evaluation.md).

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
| OPENAI_API_KEY, MI_REASONING_MODEL, MI_VISION_MODEL | Responses API for discovery, sourced photo leads, inspection of original image bytes and caption refinement. The model IDs default to gpt-5.4-mini. Without a key, the editor can start from a cited source, edit directly and add original images. |
| MI_SOURCE_HOSTS, MI_SOURCE_CONTACT | Public original page and CDN hosts required when outbound access uses a proxy, and an identifier sent with source requests. Allow these hosts in the runtime network policy as well. API hostnames from the installed source adapters are recognized in the app. |
| MI_BRANDS_JSON, BUFFER_ACCESS_TOKEN, MI_ENABLE_BUFFER_DRAFTS | Server-side per-brand organization/channel ID and handle. Enable drafts explicitly after verifying API access. The token needs the permissions for channel and post reads, draft creation and asset uploads. |
| MI_PROVIDER_LOG | Set to 1 for outcome codes and operation durations. Provider request bodies, credentials and editorial text are excluded from these logs. |

The account binding belongs to the brand. Presets control research direction without selecting a publishing channel. The app checks the bound channel before each handoff. Buffer stores the exact JPEGs produced by the carousel renderer, so the app needs no separate public media host. The upload path uses uploads.buffer.com and the GraphQL path uses api.buffer.com. The first version uses one app and SQLite with no n8n workflow.

Photo research starts with exact subjects, local aliases and cited original sources. Openverse helps locate original item pages. The policy derives eligibility from item-level records and keeps three visible states. Eligible CC BY images receive creator, source, license and crop details in the final caption. Unknown evidence, named restrictions and other exceptions stay out of external drafts.

## Verify

```sh
npm test
npx playwright install chromium
npm run test:browser
npm run check:buffer
```

Build before running the browser test. Set MI_CHROMIUM to use a system Chromium and MI_CAPTURE_DIR to save screenshots. The browser suite chooses a separate new fixture database automatically. MI_FIXTURE_MODE=1 also opens the isolated fixture workspace for local exploration and uses only the test draft provider. The read-only Buffer check requires a real server-side target binding and token.

[Assignment](AGENTS.md) · [Acceptance scenarios](docs/acceptance.md) · [Editorial presets](config/presets.json)
