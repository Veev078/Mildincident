# Sprint 3 editorial verification

The shared commissioning rubric scores editorial merit independently of photo coverage. Parallels and roundups carry research URLs for each item. A Discover thumbnail requires a decoded original, sufficient resolution, vision confirmation and item-level reuse evidence.

Discovery tries one alternative search for a thin batch. Studio records source-page failures, records extracted, images decoded, insufficient resolution, vision checks, exact matches and reusable yield. Code inspection identified two points where the previous pipeline lost images. Its HTML extraction missed common archive formats, and sparse original records were filtered before vision. The hosted trace for the initial failed story was unavailable.

## Public source checks

These are new editorial briefs checked against original sources through web lookup, outside the application's provider runtime. Automated tests exercise the formats and language paths with synthetic data.

| Brief | Original evidence and visual pathway | Reuse finding |
| --- | --- | --- |
| Brazil in English and Brazilian Portuguese · A hangar for airships in Santa Cruz | Brasiliana Fotográfica identifies a photo of the hangar under construction, another of the Graf Zeppelin and their original April 1935 newspaper context. The first image could establish scale. [Portuguese archive account](https://brasilianafotografica.bn.gov.br/?tag=hemeroteca-digital-da-biblioteca-nacional) | The portal directs use requests to collection holders. Item-specific permission and original file dimensions remain unverified. [Image-use policy](https://brasilianafotografica.bn.gov.br/?page_id=121) |
| Brazil in Brazilian Portuguese · Pavilions at Rio's 1922 centenary exhibition | The catalogue names specific pavilions, including Mexico and Czechoslovakia. A roundup would use a distinct original for each chosen pavilion. [Catalogue search](https://brasilianafotografica.bn.gov.br/brasiliana/discover?query=pavilh%C3%A3o+do+m%C3%A9xico) | Individual file retrieval, identification and reuse remain unverified. |
| Forgotten Pop Culture · From the Atari Pong cabinet to the home console | Smithsonian object records ground a cabinet–console parallel and expose museum media information. [Arcade cabinet](https://www.si.edu/object/atari-pong-model-vpi-arcade-video-game%3Anmah_714025) · [Super Pong console](https://www.si.edu/object/electronic-game-telegames-super-pong%3Anmah_1303665) | The console record lists use conditions. Each picture still needs image-specific reuse evidence. |
| Art & Design with a custom transit brief · Three objects from the New York subway redesign | MoMA holds the map, pocket guide and graphics standards manual. The original map and guide image links resolved through public web lookup. [Map](https://www.moma.org/collection/works/89300) · [Guide](https://www.moma.org/collection/works/89299) · [Manual](https://www.moma.org/collection/works/89303) | The map record lists copyright and a reproduction process. It is a research reference unless suitable permission is supplied. |
| Public-domain control · Nadar's *Pierrot Running* | The Met identifies the print, and its image link resolved through public web lookup. [Item record](https://www.metmuseum.org/art/collection/search/283118) | The record displays a public-domain designation. App-side fetch and vision still need live verification. |

The Cloud runner's HTTPS proxy returned HTTP 403 while connecting to archive sources and api.openai.com. The runner also lacks OPENAI_API_KEY. This prevented live candidate generation, image-byte and vision checks, and measurements of eligible yield or time to carousel. Fixture tests exercise those code paths and a draft readback. The public source checks establish plausible briefs and document specific restricted examples.

## Before and after

The first hosted Brazil batch used long pitches and the chosen local-newspaper story yielded no usable photographs. The following source-based copy illustrates the editorial target and was written for this evaluation.

- **Brazil pitch before** — “An examination of the development of aviation infrastructure in the Santa Cruz district.” **After** — “O Rio construiu um hangar para receber zepelins. Uma foto de 1935 mostra a estrutura ainda em obras, antes de o Hindenburg pousar ali. A imagem abre uma história sobre o que a cidade precisou construir para receber um dos maiores dirigíveis que já cruzaram o Atlântico.” [Brasiliana Fotográfica](https://brasilianafotografica.bn.gov.br/?tag=hemeroteca-digital-da-biblioteca-nacional)
- **Design caption before** — “The redesign of the New York subway map illustrates the application of graphic systems to transportation planning.” **After** — “On New York’s 1972 subway map, the train lines turn at neat angles. The stops are dots. The city around them almost disappears. The trade made the routes easier to follow on paper, but New Yorkers got a more geographic map in 1979.” [MoMA](https://www.moma.org/collection/works/89300)

## Application evidence

Browser tests exercise the compact cards, an authenticated preview, custom-preset restoration, Portuguese writing with Portuguese research, independent photo and copy controls, a paired carousel, retained music and one explicit approval of an unscheduled fixture draft. Generated batches, cover previews and creative-reference revisions persist in the existing SQLite schema.

- [Discover on desktop](screenshots/sprint-3-discover.jpg) and [Discover on mobile](screenshots/sprint-3-discover-mobile.jpg)
- [Prepared post in Studio](screenshots/sprint-3-studio.jpg) and [verified fixture draft](screenshots/sprint-3-verified-fixture.jpg)

## Hosted release

The Render connector returned no selected workspace. Its workspace list found **My Workspace**, which requires confirmation before a service lookup or deploy. Once confirmed, verify the exact existing V2 service and branch, then deploy the tested revision. Preserve the disk, database path and environment settings. Check the deployed commit, health and aggregate photo diagnostics and run fresh authenticated briefs in both languages. A live Buffer draft requires approval of the actual eligible post and readback from the intended channel.
