// Generates schema/execviz.schema.json (JSON Schema 2020-12) from the vocabulary in src/dsl.js.
// Usage: node tools/gen-schema.js            (write)
//        node tools/gen-schema.js --check    (exit 1 if the file is out of date)
const fs = require('fs');
const path = require('path');
const dsl = require('../src/dsl.js');

const ID = { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_\\-]*$', description: 'scenario-local identifier' };
const REF = { $ref: '#/$defs/id' };
const text = (d) => ({ type: 'string', minLength: 1, description: d });
const attrs = { type: 'object', description: 'free key/value badges (term, timestamp, timeout...)', additionalProperties: { type: ['string', 'number', 'boolean'] } };

const FIELD_SCHEMA = {
  id: REF, at: REF, to: REF, from: REF, by: REF, on: REF, lock: REF,
  type: { type: 'string' },
  name: text('display name'),
  state: { type: 'string', description: 'free text state of an object; actors use actorState' },
  attrs,
  tone: { enum: dsl.TONES, description: 'override of the colour derived from state' },
  volatile: { type: 'boolean', description: 'lost when its node crashes, stops or restarts' },
  text: text('explanation'),
  label: text('label'),
  kind: { enum: ['request', 'response', 'event'] },
  arrive: { type: 'boolean', description: 'false: message stays in flight until deliver/drop' },
  mode: text('lock mode'),
  keep: { type: 'array', items: REF, description: 'children that survive a wipe' },
  jump: { type: 'string', description: 'clock jump, e.g. "-5s"' },
  lost: { type: 'boolean', description: 'destroyed as a data loss (drawn red)' }
};

function opSchema(name, spec) {
  const props = { op: { const: name } };
  for (const k of [...spec.req, ...spec.opt]) props[k] = FIELD_SCHEMA[k] || { type: 'string' };
  if (name === 'create') props.type = { $ref: '#/$defs/objectType' };
  if (name === 'link' || name === 'unlink') props.type = { $ref: '#/$defs/relationType' };
  if (name === 'set' || name === 'complete' || name === 'fail' || name === 'timeout' || name === 'move') props.state = { type: 'string' };
  if (name === 'violation') props.at = { oneOf: [REF, { type: 'array', items: REF, minItems: 1 }] };
  if (name === 'unlink') props.id = { type: 'string' };
  if (name === 'deliver' || name === 'drop' || name === 'send') props.id = { type: 'string' };
  return { type: 'object', required: ['op', ...spec.req], properties: props, additionalProperties: false };
}

const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'execviz.schema.json',
  title: 'execviz scenario (' + dsl.VERSION + ')',
  description: 'Execution scenario of a bug in a distributed system. Only types are fixed here; names live in scenarios. Generated from src/dsl.js; do not edit by hand.',
  type: 'object',
  required: ['dsl', 'title', 'actors', 'steps'],
  additionalProperties: false,
  properties: {
    dsl: { const: dsl.VERSION },
    id: text('ticket or scenario id'),
    title: text('one-line title'),
    summary: text('optional summary'),
    initial: text('initial conditions in prose'),
    intro: { type: 'object', description: 'what the intro says about each top-level actor before step 1 (actor id -> phrase; "" leaves the actor out). Default: the actor\'s part of `initial` ("A — ..."), else a phrase from its type and contents', additionalProperties: { type: 'string' } },
    pronounce: { type: 'object', description: 'voice-over only: how to say a word that the automatic transliteration gets wrong, e.g. {"queue": "кью"}', additionalProperties: { type: 'string', minLength: 1 } },
    invariants: { type: 'array', items: { type: 'object', required: ['id', 'text'], additionalProperties: false, properties: { id: REF, text: text('invariant') } } },
    actors: { type: 'array', minItems: 1, items: { $ref: '#/$defs/actor' } },
    objects: { type: 'array', items: { $ref: '#/$defs/object' } },
    links: { type: 'array', items: { $ref: '#/$defs/link' } },
    steps: { type: 'array', minItems: 1, items: { $ref: '#/$defs/step' } }
  },
  $defs: {
    id: ID,
    actorType: { enum: Object.keys(dsl.ACTOR_TYPES), description: Object.entries(dsl.ACTOR_TYPES).map(([k, v]) => `${k}: ${v}`).join('; ') },
    objectType: { enum: Object.keys(dsl.OBJECT_TYPES), description: Object.entries(dsl.OBJECT_TYPES).map(([k, v]) => `${k}: ${v}`).join('; ') },
    relationType: { enum: Object.keys(dsl.RELATION_TYPES), description: Object.entries(dsl.RELATION_TYPES).map(([k, v]) => `${k}: ${v}`).join('; ') },
    actorState: { enum: dsl.ACTOR_STATES },
    actor: {
      type: 'object', required: ['id', 'type'], additionalProperties: false,
      properties: { id: REF, type: { $ref: '#/$defs/actorType' }, name: text('display name'), in: { $ref: '#/$defs/id', description: 'parent actor' }, state: { $ref: '#/$defs/actorState' }, attrs }
    },
    object: {
      type: 'object', required: ['id', 'type', 'at'], additionalProperties: false,
      properties: { id: REF, type: { $ref: '#/$defs/objectType' }, name: text('display name'), at: { $ref: '#/$defs/id', description: 'owner: actor or object' }, state: { type: 'string' }, attrs, volatile: FIELD_SCHEMA.volatile, tone: FIELD_SCHEMA.tone }
    },
    link: {
      type: 'object', required: ['type', 'from', 'to'], additionalProperties: false,
      properties: { id: { type: 'string' }, type: { $ref: '#/$defs/relationType' }, from: REF, to: REF, label: text('label') }
    },
    step: {
      type: 'object', required: ['text', 'ops'], additionalProperties: false,
      properties: { at: { type: 'string', description: 'moment label: t1, t2...' }, text: text('what happens'), result: { type: 'boolean', description: 'the final, observed result' }, ops: { type: 'array', items: { $ref: '#/$defs/op' } } }
    },
    op: { oneOf: Object.entries(dsl.OPS).map(([name, spec]) => ({ $ref: '#/$defs/op_' + name })) }
  }
};
for (const [name, spec] of Object.entries(dsl.OPS)) schema.$defs['op_' + name] = opSchema(name, spec);

const out = path.join(__dirname, '..', 'schema', 'execviz.schema.json');
const body = JSON.stringify(schema, null, 2) + '\n';
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
  if (cur !== body) { console.error('schema is out of date: run node tools/gen-schema.js'); process.exit(1); }
  console.log('schema is up to date');
} else {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, body);
  console.log('wrote', out);
}
module.exports = { schema };
