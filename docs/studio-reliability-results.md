# Studio reliability and creative quality

## Incident baseline

On December 5 at 10:30:19 a.m. Eastern, Render recorded an out-of-memory termination against the service's 512 MiB limit. Its one-minute memory series rose from 97.6 MiB at 10:25 to 412.3 MiB at 10:30. The instance became available again eight seconds after the termination. The application logs did not establish why subsequent Studio opens failed.

The photo pipeline ran several candidate downloads and decodes at once, decoded inputs up to 40 megapixels, and retained complete photo batches through scoring and persistence. Multiple Discover covers could perform the same work in parallel. Deduplication, cropping and draft preparation also loaded more SQLite image data than they needed. A separate navigation issue let Discover lose track of a decision whose response was interrupted after the server saved it.

The earlier Recife photo search recorded 14 leads, eight downloads, six vision checks, two exact matches and zero assets with verified reuse terms. Previous live broad batches also accepted six pitches as excellent in two separate selection runs before either yielded a usable cover.

## Local verification

The application build, 62 automated tests and six Chromium browser tests passed. Browser coverage includes an interrupted approval response, a failed Studio read with recovery, an out-of-date candidate, exact Archive navigation, and an unscheduled fixture draft read back from the fixture provider. The workspace used for browser screenshots contains synthetic fixture data.

[Discover](screenshots/reliability-discover-fixture.jpg) · [Studio and photo research](screenshots/reliability-photo-research-fixture.jpg) · [Mobile Archive](screenshots/reliability-archive-mobile-fixture.jpg) · [Source review](screenshots/reliability-quick-source-fixture.jpg) · [Creative reference](screenshots/reliability-reference-fixture.jpg)

The live check uses authenticated routes in the Render Node process with a temporary workspace. It measures process RSS, external allocations, buffers and cgroup memory where available. Its coverage includes repeated photo searches, concurrent activity, approval replay, archive navigation, source intake and post preparation. The check's Buffer transport is disabled.
