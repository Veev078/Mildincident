# Adaptive discovery pilot

The application baseline is d9b00ab on v3/visual-vault and v2/clean-room. The selected main branch contained only a blank file. No production release, database migration, paid calls or live delivery.

## What changed

The old refill had a four-record write limit, three routes and one inspected winner per route. Discover still renders four previews at a time for mobile. Wide search now requests 16 records. It tries at most 16 routes in waves of three, with a shared 13-second network deadline, up to three inspection attempts per route and a per-provider failure cutoff. Successful public metadata is cached for five minutes across up to 32 queries. Originals must still pass Studio checks. Community references remain inspiration. The system never treats a Reddit or Pinterest link as a photography license.

The existing edition snapshots and current approved Studio selections and explicit story reactions provide feedback without a second profile database. Scores use recent reviews, stronger lead weights, source and visual similarity, and additional credit for selection, cover placement and nonempty captions. Selection is a proxy for production, not evidence of export or audience response. Only matching reviewed source URLs receive that bonus. The 20×20 luminance signatures support brightness, centre contrast and edge density. These signals cannot identify people, establish context or judge cultural value. The model shrinks sparse feedback toward neutral and retains exploration. Historical votes stay intact. No changes to authentication or delivery settings.

Use **From saves → Find companion photos** on a catalogue save. The server resolves the anchor against the public catalogue. Only public subjects reach search. Review sources and open questions before building. Two frames are explicitly provisional unless the editor chooses a comparison. Three to six may form an essay. The two new studies require distinct roles in record descriptions. Existing curated topic connections remain as fallback. Raw hits are excluded from automatic assembly. Manual selections still undergo the original rights and duplicate gates. Caption editing, catalogue music verification and export reuse Studio.

## Measured outcomes

Fresh isolated queues, default mix, marking each batch passed. Network proxy returned 403 for source checks. These are reserve records, not verified downloads.

|Edition|Successive batch sizes|First batch creators / themes|Flickr / Commons|New web photos|
|---|---|---|---|---|
|Global|16, 9, 2, 0|16 / 9|4 / 12|0|
|Brasil|16, 11, 1, 0|16 / 8|9 / 7|0|

The mobile checks use 390 × 844 Chromium, intercepted previews and synthetic Studio originals. Both check the three-slide archive and citations. These are editorial hypotheses drawn from stored records. No new founder decisions, physical phone test, live music lookup, original verification or paid provider charges.

* Global follows food work across the [stall](https://commons.wikimedia.org/wiki/File:Bbq_taiwan.jpg), [carrier](https://commons.wikimedia.org/wiki/File:Dabbawalah.jpg) and [restaurant](https://commons.wikimedia.org/wiki/File:Australia_Dairy_Company_-_Ham_and_Egg_Sandwich.jpg). Compare different settings. Do not imply a single delivery route.
* Brasil compares Edifício Itália from the pavement, the [Brasília dovecote](https://www.flickr.com/photos/94852245@N00/501354350) and the view under MAC Niterói. Verify each location and viewpoint independently.

Run `npm run build`, `npm test` and `MI_CHROMIUM=/usr/bin/chromium npm run test:browser`. Reproduce the reserve benchmark with `node server/check-adaptive.ts` or include public sources with `node --use-env-proxy server/check-adaptive.ts --live`. The vault-sequences tests write mobile screenshots to .local. The fixture database is isolated and temporary.

## Design references and release decision

These references informed the design from prior knowledge. The network blocked fresh literature review.

* [Carbonell and Goldstein, MMR](https://doi.org/10.1145/290941.291025) motivates re-ranking for novelty alongside relevance.
* [Li et al., contextual bandits](https://arxiv.org/abs/1003.0146) motivates explicit exploration. The implementation uses a bounded heuristic, without fitting a contextual bandit.
* [Settles, Active Learning Literature Survey](https://minds.wisconsin.edu/handle/1793/60660) motivates collecting explicit decisions on underexplored examples.
* [Radford et al., CLIP](https://arxiv.org/abs/2103.00020) describes a possible semantic retrieval benchmark. No model weights or paid service were added.

The reserve cannot sustain a daily queue. Before rollout, retest repeated live refills, count visible unique images and eligible originals, compare blind founder preferences against the old ordering and record verified exports per source. Keep the existing Vault and Studio workflows until that test passes. No independent photographer or niche publication feed was newly verified in this run.

## Navigation review

|Area|Decision|
|---|---|
|Discover|Keep photos visible as ideas load. Put the photo grid ahead of inspiration links. Show position, previous and next controls, and a shortcut to story ideas. Keep custom research optional.|
|Vault|Keep swipe review, manual picks, notes and drafts. Add a direct return to Studio, use the workspace edition on entry and keep decision controls reachable. Preserve the standalone default for a first direct visit.|
|Studio|Add queue search, a saved-photo starting point and a Photos shortcut alongside Caption, Music and Package. Collapse research notes on Vault drafts. Remove duplicate title text and unknown metadata from the heading.|
|Archive|Keep history, reversible trash and deletion confirmation. Search by subject, title, place or preset with accent folding and a clear-filters action.|
|Intelligence|Keep publication identity and reference editing separate from daily production. Explain the purpose on entry.|
|Insights|Keep cost and output measurement separate from creative guidance. Clarify which numbers cover the whole workspace.|

The previous tablet header rendered 1,074 pixels wide at a 768-pixel viewport. The revised header uses a separate navigation row on tablets. No workflow or data store was retired. Watch for first-time confusion between the Vault lead action and the Studio build action in the next founder session.

## Visual checks

These screenshots show fixture interfaces. The geometric images stand in for remote photos, and the slide labels refer to catalogue metadata. They are not publication assets.

[Mobile Discover](v4/discover390.png) · [Desktop Discover](v4/discover1280.png) · [Vault](v4/vault390.png) · [Carousel](v4/Brasil-carousel.png)

|Global|Brasil|
|---|---|
|![Global research](v4/Global-sources.png)|![Brasil research](v4/Brasil-sources.png)|
|![Global Studio](v4/Global-studio.png)|![Brasil Studio](v4/Brasil-studio.png)|

Build passed. 190 unit and integration tests and 27 browser tests passed. Navigation was checked at 320, 390, 768, 1024 and 1280 CSS pixels. A populated Insights table previously widened the 320-pixel page to 559 pixels. It now stacks the monthly figures on phones. The separate Vault host and mix checks passed, including stale writes and cross-device draft sync. PDF tests emitted a standard font data warning.
