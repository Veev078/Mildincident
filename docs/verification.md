# First milestone verification

December 4, 2026. The implementation is on the V2 clean-room branch, based on assignment revision 8aa9052. The live story-to-Buffer milestone remains incomplete.

| Check | Observed result |
| --- | --- |
| Clean database | Migrations created only configuration and schema. Stories, images, decisions and draft receipts all started empty. A non-V2 database and opposite run mode were refused. |
| Production client build | TypeScript and Vite build passed. |
| Automated tests | Twelve unit, API integration and provider contract tests passed. They include distinct preset and brand scopes, original-image evidence, crop byte equality, automatic credits, and timeout reconciliation without a second mutation. |
| Chromium | The application started with an empty isolated fixture database. The test signed in, discovered, selected a story, handled a no-results search, chose and replaced photos, reordered and cropped the carousel, edited and saved the caption, tested reload and mobile sizing, and approved a single unscheduled fixture draft. |
| Buffer API from the runtime | The configured credential returned HTTP 200 for the account query. The application adapter independently matched the expected Instagram handle, organization and channel ID and confirmed the channel was connected and unlocked. Read-only. |
| Buffer media and post | The TUS uploader and GraphQL creation/read-back passed transport contract tests. The runtime proxy denied access to uploads.buffer.com. Upload permission and live draft creation/read-back remain unverified. No real Buffer mutation was attempted. |
| Research and vision | The runtime has no OPENAI_API_KEY binding. Proxy CONNECT returned 403 for api.openai.com, api.openverse.org, api.artic.edu and www.loc.gov. The earlier request to expand research egress was declined. Original-source rules and model request contracts passed tests. |
| Hosting | Built and exercised inside the selected Cloud runtime. The selected environment listed zero HTTP or SSH preview portals. A separate persistent hosted staging instance was unavailable. |

The fixture read-back independently checked the draft ID, Instagram channel, exact credited caption, ordered Buffer media IDs and alt text, and confirmed a null scheduled time. The approval revision and resulting receipt survived reload. A separate contract test simulated losing the create response after the provider saved the draft. A specific-ID read reconciled that attempt without a second write.

## Remaining live verification

A private V2 staging instance needs a persistent writable volume. Give its runtime access to OpenAI, the configured public original page and direct-image hosts, and Buffer's uploads service. Securely bind an existing OpenAI key and verify the Buffer token has media upload and draft write access. Bind the exact intended Instagram channel server-side. One final approval of the actual eligible revision is required in Studio before creating a live draft.

The screenshots show the real Chromium-rendered application in fixture mode. They contain synthetic stories, test images and a simulated receipt. [Discover](screenshots/discover-fixture.jpg) · [Studio](screenshots/studio-fixture.jpg) · [Mobile Studio](screenshots/studio-mobile-fixture.jpg) · [Fixture receipt](screenshots/draft-fixture.jpg)

Provider specifications used for the adapters. [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search) · [OpenAI vision](https://developers.openai.com/api/docs/guides/images-vision) · [Openverse media fields](https://docs.openverse.org/meta/media_properties/api.html) · [Art Institute API](https://api.artic.edu/docs/) · [LoC JSON API](https://www.loc.gov/apis/json-and-yaml/requests/) · [Buffer media uploads](https://developers.buffer.com/guides/hosting-media.html) · [Buffer draft mutation](https://developers.buffer.com/examples/create-draft-post.html)
