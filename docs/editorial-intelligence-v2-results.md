# Creative intelligence overhaul verification

The release keeps the existing Discover → Studio → approval workflow. It commissions a bounded pool in each preset’s research language, reviews it separately against public evidence, checks original image files for the strongest pitches, and widens once when coverage is thin. The preset migration updates built-ins that still match the previous defaults at their original revision.

## What changed in live output

The founder reported a five-story Brazil batch dominated by newspapers, municipal paperwork, and institutional history. The live overhaul runs found narrower subjects with something concrete to lead on.

| Brief | Actual generated subject | What makes it a story |
| --- | --- | --- |
| Brazil, English | Grilowsky and Iago Costa at Casa Lontra | A translucent screen turns the performers into silhouettes while listeners feel the bass through tactile equipment. [Original event coverage](https://revistacontinente.com.br/secoes/agenda/casa-lontra-estreia-2a-temporada-de-atonal) |
| Brazil, Portuguese | muSa michelle mattiuzzi’s *Corpo Preta* | The artist used analog photography as a diary and documented the making of the series. The first run decoded eight source files and verified two exact matches. [Artist’s account in ZUM](https://revistazum.com.br/bolsa-zum-ims/diario-corpo-preta-parte-1/) |
| Forgotten Pop Culture | Georgina Cook’s *Drumz Of The South* | A blog and photographer’s record of South London dubstep became a book. The framing keeps the photographer close to the scene. [The Quietus](https://thequietus.com/news/dubstep-s-early-years-to-be-focus-of-new-photo-book/) |
| Art & Design | Harry Grundy’s sandpaper drawings | The caption opened with a box of sandpaper from a woodworker’s shed becoming a drawing surface. Studio verified one exact image. [Original feature and images](https://www.itsnicethat.com/articles/harry-grundy-sandpaper-drawings-project-120526) |
| Custom repair niche | A pleated silk skirt repaired in a public library | The story stays with one garment and the coach showing the repair in public. [Field account](https://fafafoom.substack.com/p/clothing-repair-clinic-san-francisco-mending-movement) |

The first live pass produced captions in all five briefs, but some first lines still sounded like pitch notes. An English Brazil draft described a work as “fotoperformance and performance for cure and critique.” The later Art & Design draft opened on the sandpaper becoming Harry Grundy’s drawing surface. The later test also verified a MusicBrainz recording, Tigran Hamasyan’s *The Cave of Rebirth*.

The earlier hosted logs recorded an OpenAI schema rejection and a separate invalid response. The release tests hit actual token limits and partial outputs. Bounded retries and validation recovered usable candidates. A Portuguese Brazil attempt held all three grounded sketches when no source excerpts could be read. The subsequent revision allows the independent reviewer to check those public sources through its own search result, with the same factual threshold.

## Final Render run

The opt-in build for commit eda1b90 ran the same live provider and photo research code used by Studio, with public briefs in memory. Render then started the service and passed its configured health check. The existing branch, /var/data disk, build and start settings remained in use.

| Brief | Grounded pitches | Held or rejected | Shortlisted | Cover files decoded | End-to-end check |
| --- | ---: | ---: | ---: | ---: | ---: |
| Brazil, English | 5 | 1 | 4 | 4 | 54 s |
| Brazil, Brazilian Portuguese | 8 | 4 | 4 | 8 | 64 s |
| Forgotten Pop Culture | 6 | 3 | 2 | 4 | 53 s |
| Art & Design | 4 | 1 | 3 | 5 | 62 s |
| Custom repair niche | 5 | 2 | 3 | 6 | 43 s |

All five briefs produced captions. The English Brazil run found **Free Seat**, where a keyboard, headphones and a chair turned a sidewalk into a concert for one person. The Portuguese run found **Guaraná Paquera**, Mariana Destro’s work across a website, Instagram and a photobook. Forgotten Pop Culture paired Nancy Floyd’s daily self-portraits and the frames she left blank with a verified MusicBrainz result for Laurie Anderson’s *O Superman*. Art & Design found Becca Rodriguez’s plant pigments. The custom brief stayed with practical repairs, including a public denim repair lab. [Free Seat](https://www.itaucultural.org.br/free-seat-lanca-minidocumentario-com-performances-no-brasil) · [Guaraná Paquera](https://revistazum.com.br/entrevistas/ciborgues-stories/) · [Nancy Floyd](https://wepresent.wetransfer.com/stories/nancy-floyd-photography-weathering-time) · [Plant pigments](https://hyperallergic.com/four-artists-exploring-sustainable-alternatives-to-synthetic-art-supplies/) · [Denim Repair Lab](https://museum.gwu.edu/textiles-101-pop-denim-repair-lab)

Fourteen of the 27 cover files progressed to vision inspection. The separate Studio photo searches established one exact original match in Art & Design. No checked asset met the automatic reuse standard in the final run. The review therefore kept those assets out of the ready-to-use pool. The final set still includes occasional abstract phrasing. The examples above show the change in subject selection and specificity on this sample.

The final suite recorded 45 OpenAI requests, 38 web-search calls, 275,133 input tokens including 49,280 cached, and 43,167 output tokens. That is approximately **US$0.75** at public standard rates for the reported usage. [GPT‑5.4 mini rates](https://developers.openai.com/api/docs/models/gpt-5.4-mini) · [Web search rates](https://developers.openai.com/api/docs/pricing)

The production build, 41 automated tests and three Chromium tests passed. The browser suite used the fixture workspace for the connected Studio and draft flow. Live integration checks ran inside Render’s authorized build. The Cloud runner’s direct public probe returned a proxy HTTP 403, so hosted readiness was verified through Render. The smoke tests made zero Buffer writes.
