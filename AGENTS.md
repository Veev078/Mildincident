# Codex assignment — MILDINCIDENT V2

## Mission
Build a usable clean-room editorial application, not a collection of disconnected demos. Deliver the first complete vertical slice before improving individual features. Work autonomously through implementation and tests, then provide evidence of what actually works and what is blocked. Keep working when a nonessential dependency is missing; never pretend a mocked integration is live.

## Boundaries
- New code, database, records and editorial preferences. Do not import or read legacy stories, captions, media, tables, brand memory, approval history or creative research. Do not copy old dashboard code.
- Existing provider accounts and credential bindings may be reused through secure runtime configuration, not committed secrets. Existing public repository: no private records, identifiers, credentials, logs or user data in Git.
- Develop on this branch or a descendant. Do not alter legacy branches, Render deployment, n8n workflows/tables or other projects. Use a separately configured V2 staging service and datastore. Do not provision paid services or expose private assets without explicit authorization.
- No automatic Instagram posting. Live Buffer verification must use an explicitly approved unscheduled draft, correctly targeted channel and rights-cleared assets. If live write authorization/configuration is unavailable, run contract tests and report the live blocker. Never schedule, publish or delete existing posts.
- Verify current official API documentation and actual credential availability before choosing models, search, image hosting or Buffer API implementations. ChatGPT connector access does not imply Codex/runtime credentials.

## Product
Four areas: Discover, Studio, Archive, Insights. Only Discover and Studio need full functionality for the first milestone. Archive lists V2 stories; Insights can honestly show no observations yet. Mobile-friendly, polished editorial design with a calm, visual-first interface; prioritize a single editable story workspace.

1. Select a brand/preset or enter a custom direction. Presets are independent of publishing-channel binding; keep separate brand data and avoid accidental cross-account publishing.
2. Generate a small set of real, source-linked ideas on demand. Include exact names, places, dates, source evidence and visual potential; no invented historical events. Approve, decline, regenerate or edit.
3. Approved story opens in the Studio; all operations update one persistent record. Find Photos and Generate Caption can be run independently and retried without losing edits. Show progress, actionable errors and saved state.
4. Research photos using exact entities, aliases and event context; find original archives and source pages before broad image queries. Inspect actual bytes with vision where available. Compare image and source evidence, reject lookalikes, deduplicate, check resolution, preserve source URL/creator/date/rights evidence. Never infer license from search availability. Distinguish exact, contextual, uncertain and rejected; never silently substitute generic imagery. Support manual URL/upload and a truthful no-results state. Show only verified actual image previews, not invented references.
5. Edit caption, improve selectively with AI, inspect factual sources, select/reorder/crop photos, preview the actual final carousel. Preserve manual edits unless explicitly replaced. Music recommendations may start as verified track suggestions; never claim native music was attached when it was not.
6. Send an approved version to Buffer as an unscheduled draft. Use publicly retrievable rights-cleared media only, keep credentials server-side, validate exact channel and content, save the returned ID, independently read back draft state, prevent duplicates, distinguish uncertainty from failure. One explicit final approval, not repeated approval screens.

## Architecture
Start with a single small web app and one authoritative persistent database. Node/TypeScript or another well-supported stack is acceptable; choose based on simplicity and testability. Use migrations, stable IDs and structured provider adapters. Keep application state, auth, approval and publishing receipt in the application. n8n is optional for bounded external jobs, not a second source of state. At most use separate workflows for discovery, photo research, media delivery/handoff and later analytics if needed. Do not create an AI agent hierarchy or dozens of tables.

Minimum data concepts: brand/preset, story (including sources and revision), asset (including provenance and use status), publication receipt, preference event. Store new editorial data only. Use explicit schema and validated API input. Use private persistent storage in staging, not ephemeral disk. Authenticate the Studio and all write APIs, isolate brands, prevent arbitrary URL fetching/SSRF, restrict upload types/sizes, and avoid exposing source credentials or raw error payloads.

Use current supported reasoning/search and vision models with configurable model IDs, structured outputs and bounded retries/costs. Prefer small deterministic code over unnecessary agent calls. Track provider errors and timings, without sensitive logs.

## Execution order
A. Build and test the complete app path with labeled deterministic test fixtures; make a real provider adapter contract for each dependency. Establish one brand with an empty content store and at least two selectable presets.
B. Verify providers independently, then run newly discovered source-backed content through the same UI. Aim for a real unscheduled Buffer draft before expanding scope; do not call an integration live if not verified. If blocked, document exact missing configuration or approval and keep the full draft-ready preview working.
C. Improve photographic relevance using the acceptance scenarios. Produce a small evaluation report with sources and accepted/rejected results. No generic substitutes.
D. Polish the responsive Studio and ensure retries, editing and persistence work across reloads. Make normal editorial use fast and easy.
E. Only after the real vertical slice is demonstrated, add analytics and feedback learning, music refinement, and Muse reference intake. Start with empty memory. Learn from V2 approvals, declines, edits and V2 post metrics; no old content imports. Muse later accepts new user-supplied references, identifies reusable creative patterns, and avoids copying.
F. Report deployment status and handoff. Run automated unit/integration/browser tests, provide screenshots of actual UI where possible, and link commits. Include environment variable names (not values), migration/run commands, failed checks and remaining blockers.

## Stop conditions
No fake API success, fake source citations, phantom posts, hidden legacy imports, destructive cleanup, production rollout, or automatic publishing. If a live action is not authorized, stop at the boundary, not the rest of the implementation. Keep documentation short and code runnable.
