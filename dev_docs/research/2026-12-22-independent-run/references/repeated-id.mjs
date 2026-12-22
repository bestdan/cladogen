// Shows what follows when a new session accepts a contract that gives two measures one ID.
//   node --no-warnings repeated-id.mjs <the library's src/index.ts>
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

registerHooks({
  resolve: (name, context, next) =>
    next(/^\.\.?\//.test(name) && !name.endsWith('.ts') ? name + '.ts' : name, context),
});
const { session } = await import(pathToFileURL(process.argv[2]).href);
const { cases } = JSON.parse(readFileSync(new URL('weather.inputs.json', import.meta.url), 'utf8'));
const { publications: [first, second], requirements: { direct } } = cases.find(c =>
  c.id === 'weather-37'
);
const measures = doc =>
  Object.values(doc.paths)[0].get.responses['200'].content['application/json'].schema.properties
    .flux.properties;

const sound = first.document;
// weather-39: diffuse irradiance carries the ID of direct irradiance, beside the real one.
const repeated = structuredClone(second.document);
measures(repeated).dhi['x-identity'].id = 'hs-dni';
// The next revision drops the real one, so only diffuse irradiance is left under that ID.
const reused = structuredClone(repeated);
reused.info.version = 's3';
delete measures(reused).beam;

const requirement = {
  ...direct,
  allowedProviders: ['Helioscope'],
  inputs: { site: { ...direct.inputs.site, value: 'HS12' } },
};
function follow(title, revisions) {
  const client = session();
  for (const doc of revisions) {
    const source = {
      discover: () => doc,
      dispatch: () => ({
        revision: doc.info.version,
        body: { flux: { ghi: 612, dni: 744, dhi: 103, beam: 698 } },
      }),
    };
    for (const attempt of [1, 2]) {
      let result;
      try {
        result = JSON.stringify(client.read('Helioscope', source, requirement));
      } catch (error) {
        result = `refused: ${error.code}`;
      }
      console.log(title, doc.info.version, `read ${attempt}`, result);
    }
  }
}
follow('repeated, then reused:', [repeated, reused]);
follow('sound, then reused:   ', [sound, reused]);
follow('reused only:          ', [reused]);
