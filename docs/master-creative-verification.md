# Creative discovery and visual sourcing verification

The release keeps the existing Studio, SQLite database, Render service, publishing credentials and 512 MiB plan. The database update adds an Archive purge ledger. Local cleanup requires explicit confirmation and keeps the minimum records needed for verified receipts and duplicate prevention. The verification uses a separate, short-lived database.

## What changed

- Discover scouts up to 30 lightweight leads through several cultural and visual routes. It filters repeated subjects, develops a subset, reviews the factual and editorial case independently, and checks the originals for a shortlist. The bounded selection step gives different beats and source families room to survive.
- Studio uses source metadata to rank visual leads and select higher-resolution originals. An image index never supplies reuse evidence. The photo report shows file retrieval, exact or contextual matches, resolution, rights and eligible assets separately. Private creator grants are tied to the actual verified file, named recipient, use scope and expiry.
- Creative Profile applies a shared editorial foundation across presets. Searchable PDFs can be turned into a private, editable profile revision. The saved outline keeps observations, experiments and limitations separate. The uploaded reports were processed locally to validate extraction and identify the duplicate. Their contents and original files are outside the repository.
- Photo-aware captions carry the originating item, creator and date as separate fields. A regression covers the case where a date from a related object leaks into the pictured object's caption. Apple catalogue editions are labeled separately from original recording dates.

## Local checks

The prior build passed 90 automated tests and 10 Chromium tests. A controlled discovery test started with 30 leads, retained 28 distinct leads, independently reviewed 12 pitches and returned five. Isolated Archive tests permanently deleted test stories and verified that receipt metadata and duplicate protection survived. No existing Archive content was deleted.

[Research profile fixture](screenshots/master-research-profile-fixture.jpg) · [Archive confirmation fixture](screenshots/master-archive-confirmation-fixture.jpg)

## Live baseline

The preceding release reported 186.5 MiB maximum container memory across its checks. It had one fresh, verified single-image Art & Design package. The founder’s more recent arcade and funk searches produced 56 records, downloaded 15 files, found three exact matches before deduplication and cleared zero assets for publication. These samples use different subjects from the current verification.

The `8f37070` hosted run shortlisted 14 ideas across six briefs. Only Strange History reached four to six. Two Brazil runs each had six independently approved pitches and returned two. The strict era cap and selection rules contributed to that gap. In another brief, independent review held five pitches, a separate sourcing problem.

Nine photo runs found 165 records and decoded 47 files. Seventeen were undersized. Vision inspected 30 and confirmed five exact and one contextual matches. All six verified matches lacked adequate reuse evidence. No new package reached draft readiness in that run.

The run used 111 OpenAI requests and recorded 89 billable web searches, with a $1.9009 estimate and eight responses missing token usage. The provider returned HTTP 429 during the last comparison runs and again 88 minutes later. Those logs retained no recognized upstream error code, so they cannot establish whether the account exhausted credits or hit another limit.
