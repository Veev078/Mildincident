import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presets } from '../server/config.ts';
import { FixtureEditorial, fixturePhoto } from '../server/providers/fixtures.ts';
import { OpenAIEditorial } from '../server/providers/openai.ts';

test('grounded discovery retains only returned research URLs and original photo leads; vision receives inspected bytes', async t => {
  const [fixture] = await new FixtureEditorial().discover({ preset: presets[0], direction: '', previous: [] });
  const record = 'https://gallery.example.org/exhibitions/this-work';
  const ungrounded = 'https://gallery.example.org/unsearched-record';
  const encyclopedia = 'https://en.wikipedia.org/wiki/Test_artwork';
  const idea = {
    ...fixture,
    sources: [
      { title: 'Original record', url: record, evidence: 'The institution identifies the exact exhibit.' },
      { title: 'Ungrounded source', url: ungrounded, evidence: 'This URL did not come from search.' },
    ],
    visuals: { ...fixture.visuals, leads: [
      { url: record, note: 'Exhibition views from the originating gallery.' },
      { url: encyclopedia, note: 'Summary page excluded from photo suggestions.' },
    ] },
  };
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(String(options.body));
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.schema.additionalProperties, false);
    calls++;
    if (body.text.format.name === 'discover') {
      assert.equal(body.model, 'test-reasoning-model');
      assert.equal(body.tools[0].type, 'web_search');
      assert.equal(body.max_tool_calls, 4);
      return Response.json({ status: 'completed', output: [
        { type: 'web_search_call', action: { sources: [{ url: record }, { url: encyclopedia }] } },
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ ideas: [idea] }) }] },
      ] });
    }
    assert.equal(body.model, 'test-vision-model');
    assert.equal(body.input[0].content[1].image_url, 'data:image/jpeg;base64,' + jpeg.toString('base64'));
    return Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ verdict: 'consistent', detail: 'The pictured work matches the catalogue.',
        quality: 9, viewpoint: 'establishing view' }) }] },
    ] });
  });
  const provider = new OpenAIEditorial('test-key', 'test-reasoning-model', 'test-vision-model');
  const [discovery] = await provider.discover(presets[0], 'An exact exhibit', []);
  assert.deepEqual(discovery.sources.map(source => source.url), [record]);
  assert.deepEqual(discovery.visuals.leads.map(lead => lead.url), [record]);
  const match = await provider.inspect(discovery, fixturePhoto(discovery, 0), jpeg);
  assert.equal(match.verdict, 'consistent');
  assert.equal(calls, 2);
});
