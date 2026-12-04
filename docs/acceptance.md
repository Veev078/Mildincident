# Acceptance — first working vertical slice

Run tests against a new, empty database. Test fixtures must be labeled and separate from editorial records. The real provider smoke test is a separate, authorized action.

| Scenario | Pass condition |
| --- | --- |
| Clean start | Zero stories, assets, prior decisions and analytics; starter preset configuration only. |
| Preset switching | Forgotten Pop Culture and Brazil produce separately scoped research requests; no cross-brand post target. |
| Discover | Real research evidence supports the exact subject; unavailable search returns an explicit error, not generated facts. |
| Approval | Approving one candidate opens the same persistent story in Studio; declining never schedules anything. |
| Photo research | Candidate page and image evidence match the specific story, not just the noun or visual aesthetic. Reject duplicates, generic matches and unverifiable originals. |
| Editing | User can edit caption, reorder photos, replace assets and reload without losing approved work. |
| Preview | Actual ordered final images and current caption are visible; no fake previews. |
| Rights | Unknown/restricted use prevents external handoff; source evidence and attribution stay attached. |
| Buffer | Explicitly authorized draft only, correct bound channel, exact approved caption and ordered media. Independently verify draft status and no scheduled time. |
| Retry | Timeout or ambiguous provider result does not create another draft; surface reconciliation. |
| Isolation | No reads/writes to V1 data stores; no production service changes; no credentials in client or source control. |
| Failure | Missing API configuration is visible and recoverable; other independent features remain usable. |

## Photo relevance evaluation
- Specific artwork: exact documented installation, not a generic image of a similar object.
- Historical event: exact event/date/location, not an unrelated image from the same era.
- Music or fashion archive: exact documented collection, artist or performance, not arbitrary aesthetic imagery.
- A case with no credible available photos: return no verified results and support manual research.

For each evaluation, record source URLs, direct image evidence, relevance classification, reason for rejection, resolution and separate rights status. A lack of publishable photos is a valid research outcome, not a reason to invent one.

## Definition of done
One newly researched story goes through the actual deployed/staging UI from selection to independently confirmed unscheduled Buffer draft, with no manual backend transfer. Until that happens, describe the system as incomplete, even if the UI and mock tests work.
