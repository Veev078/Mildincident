# Activate separate V2 staging

The checked-in [Blueprint](../render.yaml) prepares one web service named mildincident-v2-editorial-staging from v2/clean-room, one instance, a 1 GB persistent disk at /var/data, secure Studio cookies and a public health endpoint that reveals only readiness. Render requires a paid compute plan for persistent disks. The service and disk need approval in the intended workspace before any resources are created. [Render Blueprint reference](https://render.com/docs/blueprint-spec) · [Persistent disks](https://render.com/docs/disks) · [Compute plans](https://render.com/docs/compute-plans)

1. In the intended Render workspace, create a new Blueprint from Veev078/Mildincident, branch v2/clean-room, and render.yaml. Select creation of separate resources and disable automatic Blueprint syncing. Review the proposed service, disk, and cost before applying. [Render Dashboard](https://dashboard.render.com/blueprints)
2. Set MI_STUDIO_PASSWORD privately in Render and let Render generate MI_SESSION_KEY. Set OPENAI_API_KEY to a project key authorized for the configured reasoning and vision models. Set BUFFER_ACCESS_TOKEN to a token with channel and post reads, draft creation and assets:write. Set MI_BRANDS_JSON to the authorized Instagram organization, channel ID and exact handle. Use the template in .env.example. [Render secret configuration](https://render.com/docs/configure-environment-variables)
3. Keep MI_ENABLE_BUFFER_DRAFTS at 0 during initial verification. After approving the staging cost and applying the separate plan, verify /healthz, sign in to /discover, and confirm the blank V2 store appears. Confirm that a saved test setting persists across a restart. The app starts only in editorial mode with its database below /var/data, and applies migrations on startup.
4. Verify model calls, original image downloads, MusicBrainz lookups and read-only Buffer channel binding. Verify the Buffer token is usable at uploads.buffer.com. Enable MI_ENABLE_BUFFER_DRAFTS only after the staging target and permissions are confirmed. Review the actual carousel and credited caption in Studio before the single final approval. Use the verified independent receipt to confirm that the Buffer post is an unscheduled draft.

MusicBrainz offers its public API free for non-commercial use. Confirm catalogue access with MetaBrainz before using it commercially. Studio supports manually entered tracks while catalogue access is unavailable. [MusicBrainz API terms and rate limits](https://musicbrainz.org/doc/MusicBrainz_API)

## Codex runtime access for a live smoke test

Use secure environment bindings to add OPENAI_API_KEY for api.openai.com. Grant outbound access to the applicable source hosts for the selected story, along with api.openverse.org, musicbrainz.org, and uploads.buffer.com. The Art & Design sample requires collectionapi.metmuseum.org and its original image hosts. Add uploads.buffer.com to the existing Buffer token's allowed domains as well as to egress. For a proxied runtime, list any additional approved original page and image CDN hosts in MI_SOURCE_HOSTS. Current Cloud access was verified for api.buffer.com only among these live publishing prerequisites.

Run the migration and checks locally with Node 24.19.0.

```sh
npm ci
npm run migrate
npm run build
npm test
npm run check:buffer
```

Render CLI v2.7+ can validate the Blueprint with `render blueprints validate render.yaml` in the confirmed workspace once the Render API is reachable. That validation submits the YAML for checking and creates no service. The current Cloud runtime could not reach that endpoint.

## Release verification on the running Studio

An authorized deployment can opt in with the exact Git commit trailer `Editorial-Runtime: mildincident-studio`. The existing build script arms the matching Render service and commit. Studio starts normally, then claims that commit once on the existing persistent disk so an automatic restart cannot replay the check. Ordinary deploys skip it. No Render settings or credentials need to change.

Filter the service runtime logs for `editorial_runtime`. The check runs in Studio’s Node process through the same authenticated routes on a temporary private socket and scratch SQLite database. It uses the deployed provider configuration for three editorial briefs, the public Mobile Mania case, repeated photo searches including two simultaneous requests, archive and preview reads, and a persistent caption edit in the scratch workspace. The real editorial database and Buffer remain outside this workload.

The reports include actual photo availability and eligibility, caption excerpts from public research, process RSS, V8 external allocations, the image queue’s high-water marks and cgroup data where available. A check stops starting new work when memory headroom is low. The summary reports a missing draft-ready package independently of route or provider failures.
