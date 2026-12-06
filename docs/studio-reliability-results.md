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

## Deployed revision and final live check

Render marked `6988b59` live at 9:15 a.m. Eastern on December 6. The build, 65 automated tests and six Chromium regressions passed for this revision. The three live runs together generated 14 reviewed ideas, reopened 13 generated stories and three reproductions of the Mobile Mania brief, and returned results from 12 photo searches, including six in concurrent pairs. Quick source intake and explicit preset-level reference activation passed on both follow-up releases. The last run sampled five ideas across all three presets, reopened and read back all five, and generated and edited real captions. The isolated workspace and Buffer-disabled test configuration were used for all live runs.

The final kernel cgroup peak was 335.4 MiB of 512 MiB, about 66% of the limit. The kernel process RSS peaked at 364.2 MiB and V8 external allocations at 24.3 MiB. Render's one-minute memory series peaked at 331.9 MiB, compared with 412.3 MiB before the December 5 termination. There were no unplanned restarts or out-of-memory events in the three checks.

The final run admitted image work after process RSS crossed the old 320 MiB ceiling. After several discovery and image operations, container use stayed around 334 MiB for the remaining stages and the guard deferred eight image operations. Several original-page requests also failed in that run. The final run saved a provisional caption and did not produce a ready carousel. Organic searches returned no publication-ready assets across the three runs. The first run's separate Met control did produce a draft-ready package containing one documented public-domain image and a verified carousel preview. Automatic tracks could not be verified through MusicBrainz in the final run. No Buffer writes occurred.

### Examples from the deployed revision

- **Paredões que viraram a paisagem do baile.** The pitch opens on the sound systems themselves and follows the physical effect of stacks reported to reach almost six metres at São Paulo funk events. The provisional caption opens with “Em São Paulo, o paredão de som ergue a festa antes mesmo do primeiro verso”. [Folha de S.Paulo](https://www1.folha.uol.com.br/ilustrada/2019/02/paredoes-dominam-bailes-de-sao-paulo-com-luzes-e-sons-de-dilacerar-os-timpanos.shtml)
- **O VAR também chegou à várzea.** A community football competition in Castro Alves, Bahia, brought video review to its amateur matches. [ge](https://ge.globo.com/ba/noticia/2024/03/05/moradores-adotam-arbitro-de-video-em-torneio-no-interior-da-bahia-e-viralizam-nosso-varzea.ghtml)
- **Drawing polaroids without a camera.** Edward Cushenberry uses a Polaroid frame as a constraint for drawing. [It’s Nice That](https://www.itsnicethat.com/articles/edward-cushenberry-illustration-art-discover-080925)

Brazil moved from a single photography-led pitch to a mix of beats on both follow-up releases. Forgotten Pop Culture returned one idea on each run. This small sample shows the engine can broaden a batch, with shortlist size and organic image yield still inconsistent.
