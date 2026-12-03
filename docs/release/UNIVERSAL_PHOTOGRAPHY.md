# Universal photography release

## How Build works

Find more photos uses one story-scoped job for existing posts, Discover results, and stories started manually in Discover. The job uses the title, subject, saved direction and recorded sources. Search options can add custom terms or the filename, caption, credit and source of a chosen private photograph. Search does not upload pixels to a search provider.

NASA Image Library and JPL Photojournal, Wikimedia Commons, Library of Congress, Art Institute of Chicago, Openverse and recorded publisher or maker pages run independently. Openverse provides discovery leads. Studio can acquire a file from an archive’s original-file record or an explicit full-size link attached to the corresponding publisher image. Social cards and responsive variants alone are insufficient evidence for acquisition. The app pages through search results and can continue acquiring eligible files from prior pages.

Build shows Saved photographs, Saved to inspect, and References. Open a blocked source or attach an accessible original from the reference’s inspector. Upload originals also accepts a batch of up to 12 files. Retrieved originals and uploads share Studio’s private content-addressed image store. Source evidence, reported dates, exact original SHA-256, decoded dimensions and usage status remain available on the image record. A relevance decision or uploaded file leaves publication clearance to the existing approval process.

A single background job processes at most four searches and two downloads at a time. Each pass checks at most 28 source tasks and attempts up to eight original files. Jobs retain completed steps on cancellation or restart. Only transient reads retry automatically, once per step, and a provider's rate limit pauses that provider. Successful searches can be reused from the private cache for 24 hours. Automatic retrieval uses DNS-pinned HTTPS with a 20 MB file limit. Uploads allow still JPG, PNG, WebP and TIFF up to 25 MiB and 40 megapixels. The existing image store counts unique blobs toward a 2 GiB library limit and preserves at least 512 MiB of free space for new writes. Expired cache entries and abandoned staging files can be cleaned up without deleting saved photographs or their histories.

## Release and rollback

The existing Render service is [mildincident-studio](https://dashboard.render.com/web/srv-dbih0du1egvs73er26kg). Render reported automatic deploys off, one Node instance and disk `dsk-dbih0e61egvs73er27e0` mounted at `/var/data`. The live deployment is `dep-dc30a2s9v7es73f0qfgg` at `f0ac3eabe8ebe046899ad6a9d231c7b9c0a45932`.

1. After deployment authorization, use Studio tools to download the current private backup. Verify the archive manifest and hashes. Record the existing service, live commit, disk and private storage root.
2. On that service, choose **Manual Deploy → Deploy a specific commit** and paste the full SHA of the coordinated release commit containing this document. Keep the existing disk, runtime settings, credentials and single instance. The app creates its additive SQLite tables and indexes at startup.
3. Wait for the exact deploy to be marked live. Check `GET /healthz` for 200 and the unauthenticated workspace and original-file APIs for 401. Sign in securely, confirm the known story IDs are present and compare the existing caption, selection, source and approval records with the pre-release observations.
4. Run the five hosted cases below before approving the release. If the new version fails the core checks, deploy the verified baseline SHA on the same service. Keep the disk and new receipt tables so work done during acceptance can be recovered. Use a disk restore only with separate approval after preserving the current data.

[Render manual deployments](https://render.com/docs/deploys#deploying-a-specific-commit) · [Render rollback behavior](https://render.com/docs/rollbacks)

## Hosted acceptance

Capture the deployed SHA and deployment ID with the evidence. Use the authenticated Build route and keep acceptance work private. Snapshot existing captions and slide order first. Use a new private story for persistent cover and order edits.

| Case | Hosted action and evidence |
| --- | --- |
| A. Cassini and Saturn | Open `CON-261019SPR2-03` and run Find more photos. Verify that PIA08329, *In Saturn’s Shadow*, is the September 15, 2006 capture published in October 2006. Search for `The Day the Earth Smiled PIA17172` as a custom direction and independently verify the July 19, 2013 capture. Keep the 2013 result identifiable as a different year on the 2006 story. Verify the file offered by each official record. For PIA17172 the official JPEG is within the acquisition limit and the 90 MB TIFF exceeds it. [2006 Photojournal record](https://science.nasa.gov/photojournal/in-saturns-shadow/) · [2013 NASA record](https://science.nasa.gov/resource/the-day-the-earth-smiled/) |
| B. Missy Elliott | Open `CON-DEV-b2519e61-cad1-4f94-bbc4-70eab1cb55fd`. Search for the inflated suit in the 1997 *The Rain (Supa Dupa Fly)* video. Inspect reported video stills and credits. Preserve inaccessible records as References, confirm the source/open or attach-original action and keep page covers and unrelated portraits out of the set of matching originals. Record file access and usage permission separately. |
| C. Non-NASA architecture | Open `CON-261019SPR2-01`, the story about the real town in *The Truman Show*. Search for the actual built environment in Seaside, Florida. Confirm a relevant archival or photographed view in the gallery, then inspect its source to distinguish a town photograph from a film still. |
| D. New story | In Discover, create a private story about the Gateway Arch, St. Louis, designed by Eero Saarinen. Add the Library of Congress record below as a source. Run the same Build search, select two usable photographs, choose a cover and reorder slides. Add a private caption, open Preview → Finish Post and record its actual approval status. [Library of Congress photograph](https://www.loc.gov/item/2011636061/) |
| E. Upload | Upload a genuine JPG, PNG, WebP or TIFF from authorized private-review material in Build. Compare the private original download with the input SHA-256 and dimensions. Reopen Studio and confirm the file, story association and selection still match. |

For each acquired file, download **Download saved original** from its authenticated inspector. Compare the downloaded SHA-256 to the source file and Studio receipt using an independent checksum utility. Independently decode the file, record type and dimensions, and visually compare the subject, frame and date to the source page. Verify that the original endpoint rejects an anonymous request and a request scoped to a different story. Check gallery rendering, keep or select the photo, and verify the intended selection and cover after refreshing. Restart the same service within the approved acceptance window and check persistence again. When a provider blocks a read, retain the receipt, show a usable gallery from another provider and exercise the source or upload recovery action.

## Evidence available before deployment

Read-only Render and n8n observations confirmed the baseline, the Cassini story, the Seaside story and the retained Missy Elliott candidate. NASA public records establish the two distinct Cassini archive IDs and capture dates. The Cloud proxy denied direct archive and Studio HTTP access during development. The isolated HTTPS browser run and automated tests use generated images and injected source responses. Genuine hosted acquisitions and the five hosted acceptance cases await deployment authorization.
