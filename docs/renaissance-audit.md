# Renaissance release audit

## Findings

| Confidence and impact | Evidence | Change or decision |
| --- | --- | --- |
| Confirmed, high | The asset-led queue marked a page attempted before the first file succeeded. A single page keyed a single asset. | Deduplicate files, give other sources a first pass, return to galleries and attach independently matched companions to one reviewed pitch. |
| Confirmed, high | A cover could be called ready after the retention budget declined its bytes. | Require retained material, check it again on insertion and keep authorized previews separate. |
| Confirmed, high | A rejected scout could fall through to paid vision. The old hosted workflow shared an envelope across discovery and unrelated regressions. | Suspend blocked work, expose the failed reservation, preflight both periods and protect the finishing budget. A missing receipt stops the next publication. |
| Confirmed, high | Paid frame inspection was lost after a later review failure. | Short-lived, two-entry retry cache keyed by complete scoped brief. Studio saves each asset independently. Cache does not survive process restarts. |
| Confirmed, medium | A successful HTTP envelope concealed a busy catalogue backend. | Rest text search and use exact category metadata. Respect transport throttling. |
| Confirmed, medium | The editor's automatic choices became observed founder preferences. A pass about a weak cover penalized its story format. | Separate automatic selections and recognize explicit craft feedback. Send relevant sections of the active guidance to each stage. |
| Confirmed, medium | The fixed portrait crop divided a paired subject. Working and eligible sequences could appear alike. | Score initial frame fit across selected photographs. Preserve wide scene edges, show proposed order and keep research previews out of export. |
| Confirmed, medium | Insights counted provisional or outdated copy and partial roundups. | Check saved images, commissioned subjects, caption state, credits and final length. This is a readiness estimate, not proof of delivery. |
| Hypothesis | A stronger critic may help with ambiguous subjects and aesthetic comparisons. | Compare blind editor rankings on matched, permitted frames before changing providers or model costs. |

## Boundaries

Keep the React interface, same-origin authenticated Express service, single persistent SQLite database and bounded Sharp workers. No schema migration, additional service or new credential is needed. Publication-scoped storage and destination bindings remain independent. Global guidance can be shared explicitly. Knowledge, scoped profile revisions and reaction history remain separate. The original project and legacy automation are outside the release.

The creative board may use private previews where authorized. Item rights, named work, resolution, attribution and modification restrictions still apply at export. ShareAlike and unclear third-party grants require evidence covering the intended use. A match, caption, attribution or public link alone cannot confer permission. Catalogues verify recordings only.

## Model policy

Use deterministic normalization, exact identifiers, credit rules, similarity and geometric sequencing locally. Keep the configured mini model for search directions, commissioning, structured independent review, source-grounded copy, music leads and approved profile synthesis. Use the vision configuration for actual image evidence and aesthetic observations. Use low reasoning for search, none for routine structured work. Prefer cached evidence, compact scoped guidance and measured cached-token receipts. Do not assume prefix caching, model access, identical pricing or better editorial judgment.

The official [model types](https://github.com/openai/openai-node/blob/master/src/resources/shared.ts) and [Responses interface](https://github.com/openai/openai-node/blob/master/src/resources/responses/responses.ts) document image inputs, structured outputs and tool accounting. The application price table only covers its current mini family. A new model needs confirmed account availability, pricing, bounded reservations and an approved evaluation.

## Next decisions

1. Measure extra usable files per source, editor-kept alternatives, time and cost per completed package, separately for each publication. Treat isolated renderer studies as evidence for editing only.
2. If inspection losses persist across restarts, consider an expiring, scoped on-disk cache with an explicit retention budget. Avoid persisting extra source files without a reuse basis.
3. Compare a stronger visual critic only where the current model and a human editor disagree. Expand creator outreach only with authorization.
