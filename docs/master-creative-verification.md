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

## Targeted follow-up

Deployed `5ff29a15986d984d31eb57f7d5d0d19721c489de` on the existing Render instance. The build, 95 automated tests and 10 Chromium tests passed. Covered the exact-file reuse gate, public-channel intake, the documented caption date regression, PDF import and cross-preset visibility, navigation recovery, and Archive purge in isolated data. A fixture hosted-check equivalent applied one synthetic PDF and two older references to a universal revision. The checks preserved the configured database and the unguided control profile.

Shortlisting now retains more separately approved stories when several share an era, while rewarding source and subject diversity. Two distinct scouting lanes replace three parallel web requests. Original excerpts are pulled before development and reused in independent review. Web search is optional when the app already has sufficient source material. The shared provider gate stops duplicate requests after a verified restriction. A narrowly matched visual catalogue adds a few candidates only where original sources lack a strong reusable image. Exact identification or confirmed scene context, native resolution and asset-specific reuse remain separate checks.

On the deployed app, OpenAI returned HTTP 429 for a plain request with no search tool. Its response identified a project or account usage restriction. The release check stopped after one OpenAI request and recorded no token usage or web searches. Credit balance and the specific account setting were outside the runtime’s access. This blocked new generation, model-based PDF synthesis and photo inspection for the release.

Render retrieved and decoded a 975 × 1600 image from the originating Rijksmuseum item record. The record identified a Public Domain Mark. This was an existing file used to verify transport, with no new publication-ready asset claimed. Container memory peaked at 126.1 MiB against 512 MiB during the short check. The check did not reach a sustained workload. [Rijksmuseum item](https://www.rijksmuseum.nl/en/collection/object/Design-for-a-Cake-Server--40714125105e6bf4e04b02c98071e380)

The previous hosted run generated a book made from another book’s offcuts, a reporting angle on shutdowns in a São Paulo funk circuit, and a history of how a compact color-screen phone reached the market. A new live shortlist and eligible-image yield remain unmeasured on this revision until the linked OpenAI project accepts requests again. [Creative Boom](https://www.creativeboom.com/inspiration/how-joana-machado-made-a-book-from-the-offcuts-of-another-book-and-it-has-a-hole-through-the-middle/) · [Brasil de Fato](https://www.brasildefato.com.br/2025/07/23/violencia-policial-fecha-bailes-funk-em-paraisopolis-maior-favela-de-sao-paulo/) · [Mobile Phone Museum](https://www.mobilephonemuseum.com/phone-detail/siemens-s10)

The existing Buffer binding passed a read-only verification. Draft delivery remains disabled, and no external post was created or updated.
