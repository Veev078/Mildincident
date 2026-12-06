# Living editorial taste and production

The private Creative profile sits inside Creative reference. It has Universal taste, Brand voice and preset layers. The editor can review a distilled draft, change any of the four fields, apply or pause it, and review a previous revision. A pass cites the active references it has processed. Later passes use the prior compact profile and the next group of active references. The model receives editorial patterns, with headline and caption length changes, chosen cover viewpoints and music texture represented as observations. Story reactions are reversible. Opening a story records workflow state.

Studio opens to a production queue. Returning a post to Discover preserves its assets and saved edits. A tab can recover unsaved caption and carousel changes. Archive Trash is reversible and retains receipt and duplicate-protection records. Existing verified previews supply the tiles.

Photo discovery assembles a shot list from the brief and searches it separately from factual sources. It requires original-page corroboration and file inspection. A contextual asset can qualify for a broad practice when the place and activity are corroborated and image reuse is documented. The credit identifies the context. Specific works and named events still require exact correspondence. An independent recording check can use the Apple catalogue if MusicBrainz does not return an exact record. The workspace links to the recording without retrieving audio.

The existing image concurrency, decode and cgroup safeguards stay in use. The app limits native allocator arenas at startup to reduce retained memory on the existing Linux instance, and removes layout-heavy markup before parsing source text. The one-time live verification runs in the existing Render process with scratch editorial data. It checks the real Buffer binding read-only if one is configured and disables draft delivery in the scratch app.

## December 6, 2026 live verification

The production build passed. All 72 automated tests and eight Chromium browser tests passed on the deployed revision. Browser regressions cover recovery from navigation and save interruptions, Archive Trash restoration, the profile revision controls, and a verified unscheduled draft through the fixture provider.

The first Render run on `5ef8bdb` used the existing service, credentials and 512 MiB plan. In 5 minutes 53 seconds, it commissioned five reviewed ideas across three presets and opened all five in Studio, including an approval replay and Archive read-back. The individual discovery batches took 82, 83 and 105 seconds. The 15 grounded pitches narrowed to eight editorial passes and five shortlisted ideas across everyday life, film, digital culture, design and photography. Before the second preset, the test turned two references and one explicit Like into revision 1 of the universal profile in the same running deployment. The revision emphasized an ordinary object or habit and one unexpected, visible detail. An automated integration test captured the newly activated guidance in the next preset’s editorial provider request. The live sample is too small to isolate its effect on taste.

| Photo search | Files decoded | Vision checks | Exact before deduplication | Ready |
| --- | ---: | ---: | ---: | ---: |
| Brazil and the acarajé stand | 1 | 1 | 0 | 0 |
| Mobile Mania digital artifact reproduction | 8 | 8 | 5 | 0 |
| Forgotten Pop Culture and unidentified movie stills | 4 | 1 | 0 | 0 |
| Art & Design and furniture from surfboard offcuts | 4 | 4 | 0 | 0 |

The preceding São Paulo neighborhood football run decoded seven files, inspected three and returned zero exact and zero ready images. The new Mobile Mania reproduction retained four exact records after deduplication. Its originals still lacked a suitable reuse grant or were too small. The three fresh stories yielded no authenticated thumbnails or usable images in this run. The sample does not establish better yield across unrelated subjects.

Container memory peaked at 172 MiB by the kernel counter and 168 MiB by the process’s sampler. Kernel peak Node RSS was 204.7 MiB. Two image jobs overlapped and the memory guard rejected zero operations. Render recorded no container failure during the check.

Fresh stories included the space an acarajé vendor’s whole stand occupies, the colored paper that made Alessi’s steel reflect in camera, and a video game museum’s collection of the paper press kits that preceded the trailer. [Iphan](https://bibliotecadigital.iphan.gov.br/items/313f670e-2258-4a43-9104-71c52f6c00d7/full) · [It’s Nice That](https://www.itsnicethat.com/articles/sam-nicklin-chrome-and-colour-alessi-photography-project-040826) · [Video Game History Foundation](https://gamehistory.org/media-assets/)

Prepare Post saved a provisional Portuguese caption and selected Dorival Caymmi’s “Oração De Mãe Menininha.” The first caption inferred props and actions that the verified material did not establish. The follow-up removes imagined shots from caption inputs and asks for every concrete detail to be supported by source text or selected image evidence.

## Image-first follow-up

The `647dd06` run returned seven distinct ideas and opened five of them. Its five photo searches decoded 29 files and performed 21 vision checks. Five file matches passed the exact-subject check before deduplication, four from the digital-artifact reproduction and one from Nintendo’s 1989 Handsfree Controller. None qualified for reuse. The original Portuguese batch broadened from one pitch in the first run to three about music, fashion and everyday design. The other preset samples were still thin.

The image-first brief surfaced Mathieu Lauweriks’s 1913 drawing, “A cake server drawn like a geometry problem.” The originating item explicitly identifies the public-domain mark, but the generic extractor supplied four files below editorial resolution and could not inspect the drawing. The follow-up resolves the stable museum identifier through its Linked Art records and requests a bounded IIIF derivative of the original. It checks the item’s copyright field separately. [Originating item](https://www.rijksmuseum.nl/en/collection/object/Design-for-a-Cake-Server--40714125105e6bf4e04b02c98071e380) · [Rijksmuseum image documentation](https://data.rijksmuseum.nl/tutorials/iiif/)

The revised caption run saved a provisional draft about umbrellas as part of funk choreography and selected “Evoluiu” by MC Kevin O Chris. The English caption about the Handsfree Controller stayed with the press release, demonstration and order form rather than inventing a scene. The Portuguese caption still had an awkward English borrowing. [USP](https://www.fflch.usp.br/170540) · [The Strong National Museum of Play](https://www.museumofplay.org/blog/nintendos-1989-handsfree-controller-a-corporate-chapter-in-a-longer-accessibility-story/)

The second run took 7 minutes 46 seconds. Its kernel peak was 186.5 MiB in the 512 MiB container and 216.6 MiB of Node RSS, with two overlapping image jobs and zero memory admissions rejected. No container failure was recorded.

On `ef14e82`, a live replay of the newly discovered cake-server story retrieved one 975 × 1600 image in 12 seconds. Vision confirmed the exact drawing, the originating record established public-domain reuse, and Studio generated a thumbnail. The photo preflight passed with no failed fetch, undersized image or duplicate. [Original object record](https://www.rijksmuseum.nl/en/collection/object/Design-for-a-Cake-Server--40714125105e6bf4e04b02c98071e380) · [Recorded reuse terms](https://creativecommons.org/publicdomain/mark/1.0/deed.en)

## Deployed revision and draft-readiness result

The existing Render service deployed `ef14e825f9adb865406e9136e61c7883e1915182` at 2:19 p.m. Eastern. The live run took 6 minutes 52 seconds. It generated five fresh ideas across the three presets and opened five from those batches. The six photo searches decoded 23 files, ran 18 vision checks and found two eligible assets, including the cake-server replay. Kernel peak container memory was 175.9 MiB of the 512 MiB limit and peak Node RSS was 209 MiB. The guard rejected zero jobs during two overlapping searches. The highest kernel container peak across all three runs was 186.5 MiB. Render recorded no restart or failure during verification.

A new image-first brief discovered **“A Delft teapot chasing Chinese porcelain.”** Studio retrieved two files, confirmed one exact 1600 × 1600 image with documented public-domain reuse, rendered a 187,754-byte post preview, saved a photo-aware caption and its edit, and selected Erik Satie’s **“Gymnopedie No.1”** for the Instagram finishing step. Prepare Post reported all three components ready after 8 seconds. This was a fresh, independently reviewed idea in the final run. The verified package contains one slide. [Pictured teapot](https://www.rijksmuseum.nl/en/collection/object/Teapot--718e6aa89e321a83dc802b7d16a957e9) · [Related source teapot](https://www.rijksmuseum.nl/en/collection/object/Teapot--474514dad1fbb6e641d296bdaadfd013)

The caption’s opening described a small Delft faience teapot painted with flowers and leaves. It then used the broader date range from the second teapot. The pictured De Grieksche A item dates to about 1705–1720. The separate anonymous item establishes the Chinese porcelain influence. Those facts need to stay attached to their respective objects in the final copy. [Pictured teapot](https://www.rijksmuseum.nl/en/collection/object/Teapot--718e6aa89e321a83dc802b7d16a957e9) · [Related source teapot](https://www.rijksmuseum.nl/en/collection/object/Teapot--474514dad1fbb6e641d296bdaadfd013)

The workflow reached technical draft readiness for a fresh image-first story. Contemporary photo yield and the breadth of some batches remain inconsistent. The final Brazil run shortlisted one idea and found no confirmed image. The multi-slide and actual Buffer handoff remain unverified with live content.

The credential and exact Instagram channel binding passed real Buffer reads. The service’s `MI_ENABLE_BUFFER_DRAFTS` flag is disabled. Its configuration was preserved. The live media upload and draft write remain unverified. No drafts, schedules or publications were created during verification.

[Creative profile screenshot](screenshots/living-creative-profile-fixture.jpg) · [Studio queue screenshot](screenshots/living-studio-queue-fixture.jpg). These show the actual browser UI with fixture data.
