# Studio reliability and creative quality

## Incident baseline

On December 5 at 10:30:19 a.m. Eastern, Render recorded an out-of-memory termination against the service's 512 MiB limit. Its one-minute memory series rose from 97.6 MiB at 10:25 to 412.3 MiB at 10:30. The instance became available again eight seconds after the termination. The application logs did not establish why subsequent Studio opens failed.

The photo pipeline ran several candidate downloads and decodes at once, decoded inputs up to 40 megapixels, and retained complete photo batches through scoring and persistence. Multiple Discover covers could perform the same work in parallel. Deduplication, cropping and draft preparation also loaded more SQLite image data than they needed. A separate navigation issue let Discover lose track of a decision whose response was interrupted after the server saved it.

The earlier Recife photo search recorded 14 leads, eight downloads, six vision checks, two exact matches and zero assets with verified reuse terms. Previous live broad batches also accepted six pitches as excellent in two separate selection runs before either yielded a usable cover.

## Local verification

The application build, 62 automated tests and six Chromium browser tests passed. Browser coverage includes an interrupted approval response, a failed Studio read with recovery, an out-of-date candidate, exact Archive navigation, and an unscheduled fixture draft read back from the fixture provider. The workspace used for browser screenshots contains synthetic fixture data.

[Discover](screenshots/reliability-discover-fixture.jpg) · [Studio and photo research](screenshots/reliability-photo-research-fixture.jpg) · [Mobile Archive](screenshots/reliability-archive-mobile-fixture.jpg) · [Source review](screenshots/reliability-quick-source-fixture.jpg) · [Creative reference](screenshots/reliability-reference-fixture.jpg)

The live check uses authenticated routes in the Render Node process with a temporary workspace. It measures process RSS, external allocations, buffers and cgroup memory where available. Its coverage includes repeated photo searches, concurrent activity, approval replay, archive navigation, source intake and post preparation. The check's Buffer transport is disabled.

## First live run on December 6

Commit `6bd6abb` generated four reviewed ideas across Brazil (Portuguese), Forgotten Pop Culture and Art & Design. Each opened in Studio and could be read back after an approval replay. The Mobile Mania reproduction also opened. Four real photo searches completed, including two concurrent searches. The four searches decoded 14 files. None met publication eligibility, and none had permission to serve a verified Studio thumbnail. A separate, documented Met control yielded one usable public-domain image, a rendered preview and a saved photo-aware caption. Automatic music selection did not complete for that package.

| Memory measurement | Incident, December 5 | First release check, December 6 |
| --- | ---: | ---: |
| Render limit | 512 MiB | 512 MiB |
| Highest one-minute Render sample | 412.3 MiB before termination | 281.0 MiB |
| Kernel cgroup peak | Unavailable | 300.7 MiB |
| Kernel process RSS peak | Unavailable | 329.9 MiB |
| Highest observed V8 external allocations | Unavailable | 23.8 MiB |

Render reported no restart or out-of-memory event during the check. The highest cgroup use during the concurrent photo stage was 273.5 MiB. The release was exercised through authenticated API routes because the Cloud workspace's proxy rejected a direct request to the hosted URL.

The Brazil and Forgotten Pop Culture discovery runs returned one idea each. Art & Design returned two. The initial run also exposed a `422 intake_evidence` in quick source intake. The follow-up selects a numbered evidence passage from the actual source, keeps eligible editorial alternatives available across a widening pass, and inspects format-appropriate digital image candidates within the existing image budget.

## Second live run on December 6

Commit `08d71b4` completed three live discovery batches, four generated-story opens, scoped reference activation and the quick source draft that had failed in the first run. Brazil returned three ideas across design, performance and sport, using three distinct source origins and two eras. Forgotten Pop Culture and Art & Design each returned one reviewed idea.

All four photo searches completed. Mobile Mania improved from one decoded file and no vision checks to seven decoded files, seven vision checks and five exact results before deduplication. The source did not establish suitable reuse or thumbnail permission. The narrow test package used a provisional caption, and MusicBrainz verification failed. The known-rights control was deferred after Node RSS hit 320.1 MiB while the container used 290.2 MiB. The kernel container peak for the run was 305.0 MiB and the Node RSS peak was 334.9 MiB. The revised image guard uses kernel container usage on the 512 MiB service and reserves 180 MiB for the next image operation and other app work, with an RSS fallback where the kernel measurement is unavailable.
