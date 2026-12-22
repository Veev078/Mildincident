# MILDINCIDENT V3 · Delivery plan

Branch v3/visual-vault starts at 04adc9e. The pilot is independent of the V2 build, database and hosting. No external requests, publishing or paid jobs. The branch preserves code only. The live database and backup state have not been verified.

## 1 · Review pilot built

Open index.html from disk in desktop Chrome. Run node v3/test.cjs with Playwright and Chromium installed (MI_CHROMIUM optionally selects a browser). Test data are synthetic. Verify real iPhone gestures after private HTTPS staging. Start with a single open tab. Browser data can be lost if storage is cleared or the file is moved. Each edition has a 60-photo limit including passes. Clear passed previews removes their local history. Export before cleanup if you want to retain those decisions.

## 2 · Prove sourcing next (estimated 3–5 working days)

Use two contrasting collections per edition. Try everyday design and nightlife in Brasil, style and music culture in Global. Recheck the nine prior subjects as a separate diagnostic. Compare automatic, founder-supplied and editorial picks separately. Save original record URL, creator, date/place evidence, rights evidence, inspection date, exact/contextual match and failure reason. Verify provider terms before activating each connector. Start with two sources and no paid calls. Fail fast on quotas, duplicate content or blocked providers. Measure unique visible, kept and exportable images per source and time per finished sequence. Keep links without usable previews outside the swipe deck.

First decision point: produce one coherent three-frame set in each edition with verifiable sources, distinct subjects or angles, and export eligibility. If that fails, fix the stage losing material before bulk intake. Do not build 300 records to prove this.

## 3 · Private phone pilot (3–5 days)

Verify Render service, disk, V2 database path, and size. Make a private consistent SQLite backup and test restoration on an isolated copy. Check integrity, counts by edition, image hashes, preferences, knowledge and receipts. Keep a rollback copy and record restore instructions privately. No production migration yet.

Use one authenticated web app, one isolated metadata database, and a private file store with hard ingest limits. Estimate size from real samples before selecting hosting. Keep shared Supabase untouched. No new paid service by default. Store assets once and scope reviews to edition. Track sources, assets, review events, collections and post membership. Test access control, upload limits, cross-device sync, duplicate submissions, storage ceilings and recovery. Start with a dry-run report of unused temporary files older than 14 days. Protect saved, referenced and published media. Require a recoverable quarantine before removal.

## 4 · Learning and production (5–8 days)

Group near duplicates. Compare fresh batches with and without personalization. Distinguish exposures, explicit saves, story leads, passes and undo. A pass alone should never suppress an entire topic. Preserve discovery outside established taste. Keep automated recommendations separate from founder decisions. Rank sources by distinct usable saves per review, cost and coverage. Show the connection between images, a sourced angle and missing frames. Generate copy and music from the final selection. Keep factual and export checks separate. Measure 30 reviews in five minutes on a real phone, then five founder-approved complete carousels across both editions. Check permissions and credits again at export. Buffer stays off.

## Retirement register

| V2 component | V3 decision | Removal condition |
|---|---|---|
| web/discover.tsx preset-first entry | Replace with review queue. Keep presets as optional direction. | Fresh source benchmark passes |
| web/studio.tsx and web/style.css three-column layout | Replace with photo selection then focused editing | Phone and desktop review, editing and recovery pass |
| Repeated photo searches in production flow | Reuse verified assets and retry gaps only | Regression checks prove previously retained assets survive |
| server/check-* historical verification scripts | Inventory package scripts, tests and release references. Keep useful controls. | No remaining callers and equivalent coverage |
| Two previously identified inactive n8n workflows | Leave disconnected | Confirm ownership and dependencies before archiving |
| V2 SQLite and Render disk | Preserve untouched | Verified restore, reconciled migration, rollback rehearsal and separate deletion decision |
| Muse guidance, founder choices, receipts, saved edits, permissions, accounting, renderer | Preserve and test selectively | No deletion planned |

Review this register after the sourcing trial and again before cutover. Do not deploy the pilot as a replacement for V2. Compare real results before committing to a migration.

## Pilot 02 · Acquisition and selection

Run python v3/collect.py Frevo Maracatu from an empty working directory with curl and Pillow. This experimental local tool reads direct category members, at most 35 entries per category and eight downloads each. It accepts JPEGs with at least 900 pixels on the short edge, an author and selected license metadata. It writes resized files in media/ and results.json. A local category JSON file overrides remote lookup for reproducibility. Use trusted inputs only. No automatic clearance. Category tags can be wrong.

Inspect images and source records. For the offline pack, keep unique handpicked rows from results.json, assign edition Brasil or Global and save as selected.json. Run python v3/build.py selected.json. Review.html contains the previews, creator credits and links. Never commit runtime files. For pilot 02 the browser storage key is fixed per edition. Use a fresh browser profile for a different pack. Use node v3/deck-test.cjs for the 12-per-edition pilot (first theme must contain three frames), node v3/test.cjs for uploads and node v3/experiment.cjs for a synthetic control. Browser-local imports without tags stay neutral.

### Results and limits

46 downloaded candidates from eight handpicked Commons categories, 24 editorial picks across eight themes. No other provider or live production route tested. Three-frame proposals group a lead with two saved theme peers in deck order. They require editorial review of place, date, identity, sequencing and publication rights. An image in the same category is not evidence of the same event.

Rank within each edition using (2 + sum of decision weights)/(4 + reviewed count per theme). Pass 0.4, save 0.75, lead 1. Subtract 0.12 per repeat in the last two decisions. Every fourth decision favors least reviewed topics. Undo and removing passed records recompute from remaining choices. These are experimental settings. No model training, cross-edition transfer, performance ingestion or automatic learning from recommendations. 

Simulation with 10 items each in three grouped themes and an artificial reviewer favoring theme 1. First 12 in source order 111111111122. Adaptive 123112131112. More coverage cost three preferred slots. The simulation tests behavior only. Compare with balanced random ordering on fresh unseen batches, randomizing which queue comes first across sessions. Record exposures, saves, complete usable sequences per 30 reviews, source concentration and time separately per edition before tuning. Never count suggested sequences as approvals.

Research inspiration
- Carbonell and Goldstein, relevance and novelty https://www.cs.cmu.edu/afs/cs/Web/People/jgc/publication/MMR_DiversityBased_Reranking_SIGIR_1998.pdf
- Li et al., randomized evaluation https://arxiv.org/abs/1003.5956
- Commons reuse guidance https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia

## Pilot 03 · Discovery outside Commons

From a fresh private directory run python /path/to/v3/flickr.py ipanema harajuku. Alternatively stage trusted Openverse search results as query-ipanema.json and query-harajuku.json. Keep queries to eight or fewer per run, respect provider quotas and stop on throttling. Each query requests 15 Flickr hits, tests at most eight, and caps each creator at three per query. The collector checks Flickr page ID against its preview and requires a linked CC BY 2.0 license. This is a shortlist for human review. Creator names come from the index. Check original credit, other rights, dates and full size before any external use. No auto-export to publishing tools.

Run python /path/to/v3/feeds.py to produce leads.json from four publisher RSS feeds. Publisher links are ranked by topic keywords and kept outside the photo library. After manual review and edition assignment use python /path/to/v3/build.py selected.json leads.json. Use node /path/to/v3/refs-test.cjs and node /path/to/v3/deck-test.cjs from the output directory. The deck test expects 12 photos in each edition and three or more in each opening theme. Pack 03 has its own browser namespace. Saved reference URLs are private and included in JSON exports.

Pilot results: 75 Flickr records attempted across ten searches, 66 preview candidates, 24 selected from 19 accounts. Separate editorial referrals include Tokyo Fashion, Benoit Fournier, Vincent Rosenblatt and Jenn Park. Six additional links came from four publisher feeds. No direct social-platform fetching. The baile funk search produced no selected photographs. A Build or two retained photos by one creator now suggest revisiting their portfolio. Track verified sequences per creator and diversity on fresh material before automatically expanding collections.

Next: trace saved references to actual shoots, compare creator-level discovery with topic queries, and test persistence across batches. Future editing handoff should carry selected asset IDs, order, crop instructions, source credits and allowed edits. Evaluate Skydive and Canva capabilities before integration. No account tokens or external uploads in this pilot.

## Pilot 04 · Mixed review

Build with the same script as 03. Each selected row needs a topic, shoot and angles (an array of editorial questions shared by related photos). For a renamed topic retain previousTopic. For this pilot shoot is a proxy from credit and source category. A human reviewed the final deck. Different credits can cover the same event. Each edition uses 25 subjects grouped by seven editorial questions. The first run uses a mix of new Commons material and earlier Commons and Flickr previews. Openverse returned 429, so no new Openverse material was included.

Ranking favors unseen subjects and delays repeated shoot IDs and recently seen creators. Prior explicit topic choices and shared angles influence the order. An exposure or a suggested idea is never treated as acceptance. Replaying saved decisions is optional. Import reads a same-edition export, restores matching IDs on undecided frames only and retains up to 500 unmatched topic decisions. It does not restore external files, saved links or event timestamps. Use one browser tab. Imported decisions can be undone on matching frames. Storage is local per pilot and publication.

Two distinct saved subjects sharing an angle make an idea. Build prioritizes the opening frame. Each sequence excludes repeated topic, credit and shoot. It has up to three frames. These are guided editorial juxtapositions. They imply no relationship in time or place. Exports contain angle and ordered IDs with corresponding item-level provenance. An approved post still needs factual and image rights checks, writing, framing and review.

Run node v3/mix-test.cjs and node v3/experiment.cjs from the repository, plus the browser scripts from the pack directory. Pilot 04 supersedes the earlier same-theme Leads UI. The original packs remain independently usable. Avoid clearing their data before exporting decisions.

## Pilot 05 · Screen and street

Build as in 04. Rows may include kind (source context), line (original editorial text) and episode (link for further viewing). Preserve distinctions between film frames, promotional stills, staged performances and documentary coverage. The line toggle is a display preference only. It neither mutates the source nor affects ranking.

In Ideas, Start draft pins the current 2–3 frame selection per question. Swaps set the opening and order. Save draft records a private working note. Releasing the draft restores dynamic suggestions. Draft frames survive clearing passed previews. Matching same-edition imports restore eligible drafts and line choices without replacing existing drafts. Pick exports contain metadata and private notes. Use the same local browser for ongoing work and keep exports private.

Run node ../v3/drafts-test.cjs from the compiled Pilot 05 deck directory alongside the earlier browser checks. The deck stays outside Git.

## Pilot 06 · Scout

Run python ../v3/feeds.py from a private pack directory to refresh research links before building Review.html with selected.json and leads.json. For replay pass an XML directory with hostname.xml snapshots. Refresh is manual. A failed request is never a vote. Keep the private pack out of Git.

Link votes are per domain and separate from photo votes. Keep link allows a local permitted upload with a photographer, original URL and editorial question. Attached photos share a shoot key per article and rate its domain. Other pack images rate their creator page or supplied credit, which may be ambiguous. A saved draft and a displayed frame have no independent voting weight. Clearing passed previews retains up to 500 compact topic and source signals. Import matching edition picks to carry over link votes, photo decisions and eligible drafts. Original uploads remain local. Draft briefs contain notes and ordered credits only.

Ranking uses a (saves + 2)/(reviews + 4) estimate, a small positive related-title boost, domain rotation and preference for less sampled choices every fourth slot. At five reviews and below 20 percent saved, reduce priority reversibly. Photo evidence supersedes link cooldown at five rated attached images. These are testable starting choices. The system does not automatically deactivate feeds. With sparse activity most credits have too few observations for cooldown. Track distinct sources, keeper share, verified originals and completed drafts before changing thresholds. Inspect overlap across sources manually.

Design references include Meta's staged retrieval and ranking (https://engineering.fb.com/2023/08/09/ml-applications/scaling-instagram-explore-recommendations-system/) and Li et al. on exploration (https://www.microsoft.com/en-us/research/publication/a-contextual-bandit-approach-to-personalized-news-article-recommendation-3/). This pilot is deterministic. Run scout-test.cjs, deck-test.cjs, refs-test.cjs and drafts-test.cjs from the compiled directory. Test evidence uses simulated ratings.

## Hosted Vault

Open /vault on the existing service. The public login screen uses the existing Studio session endpoint. The catalog contains public source metadata, without images, founder choices or drafts. Thumbnails are loaded by the authenticated browser from the credited hosts with no referrer. Network failures can be skipped without rating a photo. Article leads are a snapshot. No scheduled discovery, model requests or publishing.

Authenticated changes use the existing action header and a per-edition revision. The single-server process writes a bounded 5 MiB JSON snapshot under visual-vault-v1 beside the configured database, with one prior copy (.bak). This includes small uploaded previews. It does not archive external images or full originals. Wait for Synced before closing or switching devices. Reopen to get a newer session. An outdated tab receives a conflict and can export metadata before reopening. Do not use this storage implementation across multiple instances. The prior copy is not disaster recovery. For manual recovery stop writes, preserve the current snapshot, validate the previous JSON and replace the corresponding edition snapshot atomically with a fresh revision. Keep all copies private. No V2 migration. Roll back by redeploying the preceding Studio commit, retaining the side directory.

Run MI_CHROMIUM=/path/to/chromium node v3/host-test.cjs from the repository root. Uses a temporary fixture and blocks all external images.
