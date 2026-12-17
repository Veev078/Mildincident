import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presets } from '../server/config.ts';
import { emptyCreative, type Story } from '../shared/domain.ts';
import { FixtureEditorial, fixturePhoto } from '../server/providers/fixtures.ts';
import { OpenAIEditorial, jsonCandidates, strictResponseSchema } from '../server/providers/openai.ts';
import { assessment, pitched, proposed } from './editorial-fixtures.ts';
import { reviewResult, type ScoutLead } from '../server/editorial-selection.ts';
import { z } from 'zod';

test('grounded discovery retains only returned research URLs and original photo leads; vision receives inspected bytes', async t => {
  const [fixture] = await new FixtureEditorial().discover({ preset: presets[0], direction: '', previous: [] });
  const record = 'https://gallery.example.org/exhibitions/this-work';
  const ungrounded = 'https://gallery.example.org/unsearched-record';
  const encyclopedia = 'https://en.wikipedia.org/wiki/Test_artwork';
  const idea = pitched({
    ...fixture,
    sources: [
      { title: 'Original record', url: record, evidence: 'The institution identifies the exact exhibit. '.repeat(8).trim() },
      { title: 'Ungrounded source', url: ungrounded, evidence: 'This URL did not come from search.' },
    ],
    visuals: { ...fixture.visuals, leads: [
      { url: record, note: 'Exhibition views from the originating gallery.' },
      { url: encyclopedia, note: 'Summary page excluded from photo suggestions.' },
    ] },
  }, record);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(String(options.body));
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.schema.additionalProperties, false);
    // Strict structured output requires every property to have a matching required key.
    // In particular, schema metadata called "format" must not erase commission.format.
    function assertStrictObjects(node: unknown) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(assertStrictObjects); return; }
      const schema = node as Record<string, unknown>;
      if (schema.type === 'object') {
        assert.equal(schema.additionalProperties, false);
        assert.deepEqual([...(schema.required as string[])].sort(), Object.keys(schema.properties as object).sort());
      }
      Object.values(schema).forEach(assertStrictObjects);
    }
    assertStrictObjects(body.text.format.schema);
    if (body.text.format.name === 'discover') {
      const commission = body.text.format.schema.properties.ideas.items.properties.commission;
      assert.ok(commission.properties.format);
      assert.ok(commission.required.includes('format'));
      assert.equal(commission.properties.scores, undefined);
      assert.ok(commission.properties.sketch.properties.hingeSourceNumbers);
      assert.equal(commission.properties.sketch.properties.hingeSources, undefined);
    }
    calls++;
    if (body.text.format.name === 'discover') {
      assert.equal(body.model, 'test-reasoning-model');
      assert.equal(body.tools[0].type, 'web_search');
      assert.equal(body.max_tool_calls, 4);
      return Response.json({ status: 'completed', output: [
        { type: 'web_search_call', action: { sources: [{ url: record }, { url: encyclopedia }] } },
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ ideas: [proposed(idea)] }) }] },
      ] });
    }
    assert.equal(body.model, 'test-vision-model');
    assert.equal(body.input[0].content[1].image_url, 'data:image/jpeg;base64,' + jpeg.toString('base64'));
    return Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ verdict: 'consistent', identityBasis: 'depicted-subject', detail: 'The pictured work matches the catalogue.',
        quality: 9, viewpoint: 'establishing view' }) }] },
    ] });
  });
  const provider = new OpenAIEditorial('test-key', 'test-reasoning-model', 'test-vision-model');
  const [discovery] = await provider.discover({ preset: presets[0], direction: 'An exact exhibit', previous: [] }, false);
  assert.deepEqual(discovery.sources.map(source => source.url), [record]);
  assert.deepEqual(discovery.visuals.leads.map(lead => lead.url), [record]);
  const match = await provider.inspect(discovery, fixturePhoto(discovery, 0), jpeg);
  assert.equal(match.verdict, 'consistent');
  assert.equal(calls, 2);
});

test('caption and music requests use the saved Brazilian voice, live selection order and the current edit', async t => {
  const preset = { ...presets.find(item => item.id === 'brazil')!, language: 'pt-BR' as const };
  const [idea] = await new FixtureEditorial().discover({ preset, direction: 'Cinema de rua', previous: [] });
  const { imageRights } = await import('../server/rights.ts');
  const photos = [1, 0].map(index => {
    const photo = fixturePhoto(idea, index);
    return { ...photo, id: 'photo-' + index, hasImage: true, width: 1240, height: 1260, eligibility: imageRights(photo, true) };
  });
  const story = {
    id: 'story-test', brandId: 'mildincident', presetId: 'brazil', preset, direction: 'Cinema de rua',
    status: 'approved' as const, idea, caption: 'Uma noite no Recife.', creative: emptyCreative(), revision: 2,
    createdAt: '2026-11-30', updatedAt: '2026-11-30',
    media: { frame: 'portrait' as const, slides: photos.map(photo => ({ id: photo.id, x: 50, y: 50 })) },
  };
  const observed: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    const request = JSON.parse(body.input);
    const action = body.text.format.name;
    assert.equal(request.outputLanguage, 'Português (Brasil)');
    assert.deepEqual(request.preset.researchLanguages, ['pt-BR']);
    assert.equal(request.temporaryDirection, 'Cinema de rua');
    assert.deepEqual(request.selectedPhotos.map((photo: { viewpoint: string }) => photo.viewpoint), ['detail', 'establishing view']);
    if (action === 'caption') {
      assert.equal(request.idea.visuals, undefined);
      assert.ok(request.idea.sources.length);
      assert.equal(request.direction, 'Escreva com menos adjetivos.');
      assert.equal(request.current, 'Um novo começo.');
      assert.equal(request.mode, 'rewrite');
      assert.equal(request.length, 'short');
    } else {
      assert.equal(request.caption, 'Uma noite no Recife.');
      assert.equal(request.direction, 'Percussão baixa');
      assert.deepEqual(request.carousel.map((slide: { role: string; id: string }) => [slide.role, slide.id]),
        [['cover', 'photo-1'], ['closing', 'photo-0']]);
      assert.deepEqual(request.carousel[0].crop, { x: 50, y: 50, fit: 'fill' });
      assert.match(body.instructions, /funk, rap, club and electronic music/);
    }
    observed.push(action);
    const result = action === 'caption' ? { caption: 'A rua ainda espera a sessão.' } : {
      tracks: [{ title: 'A cidade', artist: 'Chico Science & Nação Zumbi', mood: 'Percussivo', rationale: 'Uma relação com a cena local.', direction: 'cultural' }],
    };
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] }] });
  });
  const model = new OpenAIEditorial('test-key', 'test-reasoning-model', 'test-vision-model');
  assert.equal(await model.caption(story, preset, { photos, direction: 'Escreva com menos adjetivos.', current: 'Um novo começo.', mode: 'rewrite', length: 'short' }),
    'A rua ainda espera a sessão.');
  assert.equal((await model.musicLeads(story, photos, 'Percussão baixa'))[0].title, 'A cidade');
  assert.deepEqual(observed, ['caption', 'soundtrack']);
});

test('discovery accepts final JSON after progress messages and retains valid grounded candidates from a mixed batch', async t => {
  const [fixture] = await new FixtureEditorial().discover({ preset: presets[0], direction: '', previous: [] });
  const record = 'https://gallery.example.org/exhibitions/this-work';
  const idea = pitched({ ...fixture, detail: 'A documented detail.', why: 'It reveals a cultural moment.',
    sources: [{ title: 'Original record', url: record, evidence: 'Documented by the gallery.' }],
    visuals: { ...fixture.visuals, leads: [{ url: record, note: 'Original exhibition record.' }] } }, record);
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    const schema = body.text.format.schema;
    assert.equal(schema.properties.ideas.maxItems, 5);
    assert.equal(schema.properties.ideas.items.properties.title.maxLength, 170);
    return Response.json({ status: 'completed', output: [
      { type: 'web_search_call', action: { sources: [{ url: record }] } },
      { type: 'message', content: [{ type: 'output_text', text: 'Researching the original records.' }] },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
        ideas: [{ ...proposed(idea), title: 'x'.repeat(171) }, proposed(idea)],
      }) }] },
    ] });
  });
  const provider = new OpenAIEditorial('test-key', 'test-reasoning-model', 'test-vision-model');
  const results = await provider.discover({ preset: presets[0], direction: '', previous: [] }, true);
  assert.equal(results.length, 1);
  assert.equal(results[0].title, idea.title);
  assert.deepEqual(results[0].sources.map(source => source.url), [record]);
});

test('scouting requires a cited original and promotion can retain the validated visual from the scout phase', async t => {
  const request = { preset: presets[0], direction: '', previous: [] };
  const [fixture] = await new FixtureEditorial().discover(request);
  const source = 'https://archive.example.org/object/three';
  const visualSource = 'https://photographer.example.org/original/three';
  const lead: ScoutLead = {
    subject: fixture.subject, family: 'documented everyday object', detail: 'The object uses an unexpected fold.', source,
    visualSource, visual: 'A detail from the original photographs.', pillar: 'design', era: 'contemporary',
    mechanism: 'creative-decision', pathway: 'image-first',
  };
  const commissioned = pitched({ ...fixture, sources: [{ title: 'Original object', url: source, evidence: lead.detail }],
    visuals: { ...fixture.visuals, leads: [] } }, source);
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body));
    if (body.text.format.name === 'editorial_scout') {
      assert.equal(body.tool_choice.type, 'web_search');
      return Response.json({ status: 'completed', output: [
        { type: 'web_search_call', action: { sources: [{ url: source }, { url: visualSource }] } },
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ leads: [lead,
          { ...lead, source: 'https://uncited.example.org/item' }, { ...lead, visualSource: 'https://uncited.example.org/image' },
          { ...lead, pathway: 'story-first' },
        ] }) }] },
      ] });
    }
    assert.equal(body.text.format.name, 'discover');
    assert.equal(body.tool_choice, 'auto');
    return Response.json({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'output_text', text: JSON.stringify({ ideas: [proposed(commissioned)] }) }] }] });
  });
  const model = new OpenAIEditorial('fixture-key', 'model', 'vision');
  const result = await model.scout(request, { pathways: ['image-first'], pillars: ['design'], limit: 10, sources: [] }, true);
  assert.equal(result.raw, 4);
  assert.deepEqual(result.leads, [lead]);
  const [idea] = await model.discover(request, true, undefined, { leads: result.leads, limit: 8 });
  assert.deepEqual(idea.commission.sketch.hingeSources, [source]);
  assert.deepEqual(idea.visuals.leads.map(item => item.url), [visualSource]);
});

test('scout recovery retains full factual qualifiers on overlong leads without accepting unverified sources', async t => {
  const model = new OpenAIEditorial('fixture-key', 'model', 'vision');
  const detail = 'A neighborhood group designed its own parade flag. '.repeat(6) + 'Only the second version appeared in the procession.';
  const leads: ScoutLead[] = Array.from({ length: 10 }, (_, i) => ({
    subject: 'Bandeira ' + i, family: 'local parade', detail, source: 'https://archive.example.org/page/' + i,
    visualSource: null, visual: null, pillar: 'design', era: 'contemporary', mechanism: 'creative-decision', pathway: 'story-first',
  }));
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ status: 'completed', output: [
      { type: 'web_search_call', action: { sources: leads.slice(0, 9).map(item => ({ url: item.source })) } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
        leads: [...leads, { ...leads[0], detail: detail.repeat(4) }, { ...leads[1], source: 'http://archive.example.org/page/1' }],
        visualQueries: [],
      }) }] },
    ] });
  });
  const result = await model.scout({ preset: presets[0], direction: '', previous: [] },
    { pathways: ['story-first'], pillars: ['design'], limit: 12, sources: [] }, true);
  assert.equal(calls, 1);
  assert.equal(result.raw, 10);
  assert.deepEqual(result.leads, leads.slice(0, 9));
  assert.deepEqual(result.directCandidates, leads.slice(9));
});

test('a reusable-cover widening pass admits one independently sourced visual alongside untried seeds', async t => {
  const request = { preset: presets[0], direction: '', previous: [] };
  const [fixture] = await new FixtureEditorial().discover(request);
  function proposal(subject: string, suffix: string, visual = true) {
    const url = 'https://studio.example.org/item/' + suffix;
    const frame = 'https://studio.example.org/photo/' + suffix;
    return pitched({ ...fixture, subject, title: subject,
      sources: [{ title: subject, url, evidence: 'The original record describes this exact object.' }],
      visuals: { ...fixture.visuals, leads: visual ? [{ url: frame, note: 'The creator’s photograph.' }] : [] },
    }, url);
  }
  const seed = proposal('A folding music stand', 'stand');
  const ungrounded = proposal('A carved letter punch', 'punch');
  const first = proposal('An illuminated train ticket', 'ticket');
  const extra = proposal('A ceramic pencil handle', 'pencil');
  const lead: ScoutLead = {
    subject: seed.subject, family: 'music stand', detail: 'The hinges belong to the original design.', source: seed.sources[0].url,
    visualSource: null, visual: null, pillar: 'design', era: 'historical', mechanism: 'creative-decision', pathway: 'story-first',
  };
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body));
    assert.equal(body.tool_choice.type, 'web_search');
    const urls = [ungrounded.visuals.leads[0].url, first.sources[0].url, first.visuals.leads[0].url,
      extra.sources[0].url, extra.visuals.leads[0].url];
    return Response.json({ status: 'completed', output: [
      { type: 'web_search_call', action: { sources: urls.map(url => ({ url })) } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ ideas: [seed, ungrounded, first, extra].map(proposed) }) }] },
    ] });
  });
  const model = new OpenAIEditorial('fixture-key', 'model', 'vision');
  const ideas = await model.discover(request, true, { pillars: [], eras: [], avoidSources: [], alreadyHasProject: false, needsReusableCover: true },
    { leads: [lead], limit: 4 });
  assert.deepEqual(ideas.map(idea => idea.subject), [seed.subject, first.subject]);
  assert.deepEqual(ideas[1].visuals.leads, first.visuals.leads);
});

test('JSON extraction handles fenced research, trailing citations and quoted braces without repairing truncation', () => {
  const object = { ideas: [{ title: 'A "quoted" {detail}', note: 'one \\ two' }] };
  const raw = JSON.stringify(object);
  const wrapped = 'Research result:\n' + String.fromCharCode(96).repeat(3) + 'json\n' + raw + '\n' + String.fromCharCode(96).repeat(3) + '\nSources: [1]';
  assert.ok(jsonCandidates(wrapped).includes(raw));
  assert.ok(jsonCandidates(raw.slice(0, -1)).every(candidate => {
    try { JSON.parse(candidate); return false; } catch { return true; }
  }));
});

test('long optional context does not discard grounded pitches or trigger a second paid request', async t => {
  const request = { preset: presets[0], direction: '', previous: [] };
  const [fixture] = await new FixtureEditorial().discover(request);
  const source = 'https://gallery.example.org/object/print';
  const proposal = proposed(pitched({ ...fixture,
    sources: [{ title: 'Catalogue', url: source, evidence: 'Signed by the printer.' }],
  }, source));
  const context = ['Recife', 'A caption supplied by the archive illustrates the view. '.repeat(4), 'Olinda'];
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'completed', output: [
    { type: 'web_search_call', action: { sources: [{ url: source }] } },
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ ideas: [
      { ...proposal, context }, { ...proposal, context, sources: [] },
      { ...proposal, context, sources: [{ ...proposal.sources[0], url: 'https://uncited.example.org/item' }] },
    ] }) }] },
  ] }));
  const result = await new OpenAIEditorial('fixture-key', 'model', 'vision').discover(request, true);
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].context, ['Recife', 'Olinda']);
  assert.deepEqual(result[0].commission.sketch?.hingeSources, [source]);
});

test('malformed discovery retries once and preserves only the retry response source evidence', async t => {
  const [fixture] = await new FixtureEditorial().discover({ preset: presets[0], direction: '', previous: [] });
  const record = 'https://gallery.example.org/exhibitions/retry-record';
  const idea = pitched({ ...fixture, detail: 'A documented detail.', why: 'A visual discovery.',
    sources: [{ title: 'Original record', url: record, evidence: 'Documented by the gallery.' }],
    visuals: { ...fixture.visuals, leads: [{ url: record, note: 'Original record.' }] } }, record);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    calls++;
    assert.equal(body.text.format.strict, true);
    if (calls === 1) return Response.json({ status: 'completed', output: [
      { type: 'web_search_call', action: { sources: [{ url: 'https://gallery.example.org/first-attempt' }] } },
      { type: 'message', content: [{ type: 'output_text', text: '{"ideas":[' }] },
    ] });
    assert.match(body.instructions, /Keep entries concise/);
    return Response.json({ status: 'completed', output: [
      { type: 'web_search_call', action: { sources: [{ url: record }] } },
      { type: 'message', content: [{ type: 'output_text', text: 'Result:\n' + JSON.stringify({ ideas: [proposed(idea)] }) + '\nSources: [1]' }] },
    ] });
  });
  const provider = new OpenAIEditorial('test-key', 'test-reasoning-model', 'test-vision-model');
  const result = await provider.discover({ preset: presets[0], direction: '', previous: [] }, true);
  assert.equal(calls, 2);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].sources.map(source => source.url), [record]);
});

test('review uses a separate strict schema and independently obtained factual evidence', async t => {
  const [fixture] = await new FixtureEditorial().discover({ preset: presets[0], direction: '', previous: [] });
  const record = 'https://gallery.example.org/exhibitions/this-work';
  const idea = pitched(fixture, record);
  const observed = 'The maker reworked the folded panel to let a narrow beam cross the room.';
  const rejected = assessment(1, null, { decision: 'HOLD', reason: 'The reported date is not established.', rescue: 'Find the original programme.' });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    calls++;
    const body = JSON.parse(String(opts.body));
    assert.equal(body.text.format.name, 'editorial_review');
    assert.equal(body.text.format.strict, true);
    assert.equal(body.tools, undefined);
    assert.equal(body.store, false);
    assert.match(body.instructions, /editorial-review-v4/);
    assert.match(body.instructions, /D13 original photo feasibility/);
    const reviewerInput = JSON.parse(body.input);
    assert.equal(reviewerInput.candidates[0].evidence[0].excerpt, observed);
    assert.equal(reviewerInput.candidates[0].commission.scores, undefined);
    const review = body.text.format.schema.properties.assessments.items;
    assert.deepEqual(Object.keys(review.properties).sort(), review.required.sort());
    assert.equal(review.properties.scores.required.length, 10);
    return Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ assessments: [rejected] }) }] },
    ] });
  });
  const live = new OpenAIEditorial('test-key', 'model', 'vision');
  assert.deepEqual(await live.review([{ id: 1, idea, evidence: [{ url: record, excerpt: observed }] }],
    { preset: presets[0], direction: '', previous: [] }, true), [{ ...rejected, verifiedBySearch: false }]);
  assert.equal(calls, 1);
  assert.throws(() => strictResponseSchema(z.object({ missing: z.string().optional() })), /incompatible/);
});

test('token-limit responses retry without taking truncated data and an explicit refusal is not retried', async t => {
  const [fixture] = await new FixtureEditorial().discover({ preset: presets[0], direction: '', previous: [] });
  const live = new OpenAIEditorial('test-key', 'model', 'vision');
  let calls = 0;
  let firstLimit = 0;
  let refuse = false;
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body));
    calls++;
    if (refuse) return Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'refusal', refusal: 'Refused' }] },
    ] });
    if (calls === 1) {
      firstLimit = body.max_output_tokens;
      return Response.json({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [
        { type: 'message', content: [{ type: 'output_text', text: '{"verdict":"consistent"' }] },
      ] });
    }
    assert.ok(body.max_output_tokens > firstLimit);
    return Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
        verdict: 'consistent', identityBasis: 'depicted-subject', detail: 'Original image matches the subject.', quality: 8, viewpoint: 'detail', visibleIdentity: null,
      }) }] },
    ] });
  });
  const photo = fixturePhoto(fixture, 0);
  assert.equal((await live.inspect(fixture, photo, Buffer.alloc(8))).verdict, 'consistent');
  refuse = true;
  await assert.rejects(live.inspect(fixture, photo, Buffer.alloc(8)), { code: 'openai_refusal' });
  assert.equal(calls, 3);
});

test('a visible street label cannot qualify a photograph of a same-named object', async t => {
  const [fixture] = await new FixtureEditorial().discover({ preset: presets[0], direction: '', previous: [] });
  const idea = { ...fixture, kind: 'object' as const, subject: 'Travessa de louça', aliases: ['Travessa'] };
  let visibleDetail = 'A white street sign reading TRAVESSA DA ESTAÇÃO is visible in the upper right.';
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body));
    assert.ok(body.text.format.schema.required.includes('identityBasis'));
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
      verdict: 'consistent', identityBasis: 'depicted-subject', detail: 'A compatible image.', visibleIdentity: null, visibleDetail,
      quality: 8, focus: null, viewpoint: 'detail', visualType: 'photograph', editingNote: null,
    }) }] }] });
  });
  const provider = new OpenAIEditorial('test-key', 'model', 'vision');
  const photo = fixturePhoto(idea, 0);
  assert.equal((await provider.inspect(idea, photo, Buffer.alloc(8))).verdict, 'uncertain');
  visibleDetail = 'A ceramic serving platter with a cobalt-painted rim rests on a table.';
  assert.equal((await provider.inspect(idea, photo, Buffer.alloc(8))).verdict, 'consistent');
});


test('new caption drafts use only pipeline credits and keep author-edited copy intact', async t => {
  const preset = { ...presets.find(item => item.id === 'brazil')!, language: 'pt-BR' as const };
  const [idea] = await new FixtureEditorial().discover({ preset, direction: '', previous: [] });
  const story: Story = { id: 'fixture', brandId: 'fixture', presetId: preset.id, preset, direction: '', status: 'approved',
    idea, caption: '', media: { frame: 'portrait', slides: [] }, creative: emptyCreative(), revision: 1, createdAt: '', updatedAt: '' };
  const body = 'O tecido passou por duas mãos.\n\nCrédito da imagem: um nome sugerido.';
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'completed', output: [
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ caption: ++calls === 1 ? 'duas m\u0000e3os' : body }) }] },
  ] }));
  const live = new OpenAIEditorial('test-key', 'model', 'vision');
  assert.equal(await live.caption(story, preset, { mode: 'draft' }), 'O tecido passou por duas mãos.');
  assert.equal(await live.caption(story, preset, { mode: 'rewrite', current: body }), body);
  assert.equal(calls, 3);
});

test('photo-aware drafts retry a date borrowed from a separate object', async t => {
  const preset = presets[0];
  const [fixture] = await new FixtureEditorial().discover({ preset, direction: '', previous: [] });
  const idea = { ...fixture, kind: 'object' as const, date: '1870–1880', sources: [
    { title: 'Related lamp', url: 'https://museum.example.org/item/related', evidence: 'A separate lamp of the same kind, 1870–1880.' },
  ] };
  const photo = { ...fixturePhoto(idea, 0), title: 'Pendant lamp', creator: 'Studio Workshop', id: 'exact-photo',
    source: 'https://museum.example.org/item/pictured', date: '1890', relevance: 'exact' as const,
    hasImage: true, hasPreview: true, width: 1000, height: 1000,
    eligibility: { status: 'ready' as const, label: 'Ready', reason: '', credit: '', edits: true },
  };
  const story: Story = { id: 'fixture', brandId: 'fixture', presetId: preset.id, preset, direction: '', status: 'approved', idea,
    caption: '', media: { frame: 'portrait', slides: [] }, creative: emptyCreative(), revision: 1, createdAt: '', updatedAt: '' };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    const method = JSON.parse(String(opts.body));
    assert.equal(JSON.parse(method.input).selectedPhotos[0].source, photo.source);
    assert.equal(JSON.parse(method.input).selectedPhotos[0].creator, photo.creator);
    const caption = ++calls === 1 ? 'This pendant lamp was made in 1870.' : 'Studio Workshop made this pendant lamp in 1890.';
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ caption }) }] }] });
  });
  const live = new OpenAIEditorial('test-key', 'model', 'vision');
  assert.equal(await live.caption(story, preset, { mode: 'draft', photos: [photo] }), 'Studio Workshop made this pendant lamp in 1890.');
  assert.equal(calls, 2);
});


test('independent review can verify a public source when direct fetch fails, using only its own returned evidence', async t => {
  const [fixture] = await new FixtureEditorial().discover({ preset: presets[0], direction: '', previous: [] });
  const source = 'https://gallery.example.org/projects/meridian';
  const idea = pitched({ ...fixture, sources: [{ title: 'The project', url: source, evidence: 'The maker used a fold to direct light.' }] }, source);
  const candidate = { id: 1, idea, evidence: [{ url: source, excerpt: null }] };
  const returned = assessment(1, source);
  let checked = 'https://gallery.example.org/projects/another';
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    const body = JSON.parse(String(opts.body));
    assert.deepEqual(body.include, ['web_search_call.action.sources']);
    assert.equal(body.tool_choice, 'auto');
    assert.equal(body.max_tool_calls, 3);
    return Response.json({ status: 'completed', output: [
      { type: 'web_search_call', action: { sources: [{ url: checked }] } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ assessments: [returned] }) }] },
    ] });
  });
  const provider = new OpenAIEditorial('fixture', 'model', 'vision');
  const request = { preset: presets[0], direction: '', previous: [] };
  const [unsupported] = await provider.review([candidate], request, true);
  assert.equal(reviewResult(candidate, unsupported).decision, 'HOLD');
  checked = source;
  const [verified] = await provider.review([candidate], request, true);
  assert.equal(verified.verifiedBySearch, true);
  assert.equal(reviewResult(candidate, verified).decision, 'PASS');
});

test('a stalled OpenAI response is reported as a timeout without another paid request', async t => {
  const provider = new OpenAIEditorial('fixture-key', 'gpt-5.4-mini', 'gpt-5.4-mini');
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new DOMException('The request deadline elapsed.', 'TimeoutError');
  });
  await assert.rejects(provider.checkAccess(), { code: 'openai_timeout', status: 504 });
  assert.equal(fetch.mock.callCount(), 1);
});
