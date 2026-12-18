import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test, beforeEach, afterEach } from 'node:test';

import { bang, edit } from '../packages/cli/dist/operations.js';
import {
  baseSchema,
  canarySchema,
  useCanarySchema,
} from '../packages/cli/dist/schema.js';

const asset = 'd1bb98f2-48be-4be1-9818-d49de002497a';
const modelId = 'AbCdEfGhIjKlMnOpQrStUA';
const target = 'BbCdEfGhIjKlMnOpQrStUA';
const original = 'CbCdEfGhIjKlMnOpQrStUA';

function fixture(remoteTools = canarySchema.tools) {
  const calls = [];
  const context = {
    remoteTools,
    client: {
      async callTool(request) {
        calls.push(request);
        if (request.name === 'rodin_create_uploads') {
          const { kind, files } = request.arguments;
          const uploads = files.map(({ filename }, i) => ({
            upload_id: kind === 'model' ? modelId : [target, original][i],
            upload_url: 'https://upload.example/' + filename,
            method: 'PUT',
            headers: {},
          }));
          return { structuredContent: { uploads } };
        }
        return {
          structuredContent: { generation_id: asset, status: 'queued' },
        };
      },
    },
  };
  return { calls, context };
}

async function files(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hyper3d-model-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const paths = ['cup.glb', 'target.png', 'original.png'].map((name) =>
    join(dir, name),
  );
  await Promise.all(paths.map((path) => writeFile(path, 'bytes')));
  return paths;
}

beforeEach(() => useCanarySchema(true));
afterEach(() => useCanarySchema(false));

describe('Edit', () => {
  test('uploads the model, target and original in order before submitting once', async (t) => {
    const [model, ...image] = await files(t);
    const puts = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(options.method, 'PUT');
      puts.push(url);
      return new Response();
    });
    const { calls, context } = fixture();
    await edit(
      undefined,
      { model, image, format: 'fbx', material: 'None' },
      context,
    );
    assert.deepEqual(puts, [
      'https://upload.example/cup.glb',
      'https://upload.example/target.png',
      'https://upload.example/original.png',
    ]);
    assert.deepEqual(
      calls.map((call) => call.name),
      ['rodin_create_uploads', 'rodin_create_uploads', 'rodin_generate_edit'],
    );
    assert.deepEqual(calls.at(-1).arguments, {
      model_upload_id: modelId,
      reference_upload_ids: [target, original],
      geometry_file_format: 'fbx',
      material: 'None',
    });
  });

  test('reuses an uploaded mesh and one source image with an instruction', async () => {
    const { calls, context } = fixture();
    const instruction = 'Widen the opening';
    await edit(
      undefined,
      { modelUploadId: modelId, imageUploadId: [original], instruction },
      context,
    );
    assert.deepEqual(calls, [
      {
        name: 'rodin_generate_edit',
        arguments: {
          model_upload_id: modelId,
          reference_upload_ids: [original],
          instruction,
        },
      },
    ]);
  });

  test('rejects invalid inputs before allocation', async (t) => {
    const { calls, context } = fixture();
    const [model, image] = await files(t);
    await assert.rejects(
      edit(undefined, { model, instruction: 'Add a handle' }, context),
      /source image/,
    );
    await assert.rejects(
      edit(undefined, { model, image: [image] }, context),
      /original image/,
    );
    await assert.rejects(
      edit(asset, { instruction: ' ' }, context),
      /non-empty/,
    );
    await assert.rejects(
      edit(asset, { image: [image], referenceBbox: [1, 2, 3] }, context),
      /Invalid tool input/,
    );
    await assert.rejects(
      edit(
        undefined,
        { model, image: ['file.txt'], instruction: 'Add a handle' },
        context,
      ),
      /extension/,
    );
    await assert.rejects(
      edit(asset, { model, instruction: 'Add a handle' }, context),
      /exactly one/,
    );
    assert.deepEqual(calls, []);
  });
});

describe('BANG', () => {
  test('automatically splits a local mesh without sending texture or image defaults', async (t) => {
    const [model] = await files(t);
    const { calls, context } = fixture();
    t.mock.method(globalThis, 'fetch', async () => new Response());
    await bang(undefined, { model }, context);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], {
      name: 'rodin_generate_bang',
      arguments: { model_upload_id: modelId },
    });
  });

  test('forwards a guided split and preserves zero values', async () => {
    const { calls, context } = fixture();
    const instruction = 'Separate the handle from the cup';
    await bang(
      undefined,
      {
        modelUploadId: modelId,
        imageUploadId: [original],
        instruction,
        material: 'PBR',
        strength: 2,
        explodeStrength: 0,
        seed: 0,
      },
      context,
    );
    assert.deepEqual(calls, [
      {
        name: 'rodin_generate_bang',
        arguments: {
          model_upload_id: modelId,
          reference_upload_ids: [original],
          instruction,
          material: 'PBR',
          strength: 2,
          explode_strength: 0,
          seed: 0,
        },
      },
    ]);
  });

  test('rejects missing references and conflicting sources', async () => {
    const { calls, context } = fixture();
    await assert.rejects(
      bang(
        undefined,
        { modelUploadId: modelId, instruction: 'Separate the handle' },
        context,
      ),
      /reference image/,
    );
    await assert.rejects(
      bang(undefined, { modelUploadId: modelId, material: 'PBR' }, context),
      /reference image/,
    );
    await assert.rejects(
      bang(asset, { imageUploadId: [target] }, context),
      /reuses/,
    );
    await assert.rejects(
      bang(
        undefined,
        { modelUploadId: modelId, imageUploadId: [target], image: ['cup.png'] },
        context,
      ),
      /either/,
    );
    assert.deepEqual(calls, []);
  });
});

test('an older server cannot silently ignore canary inputs or allocate uploads', async (t) => {
  const [model, image] = await files(t);
  const { calls, context } = fixture(baseSchema.tools);
  await assert.rejects(
    edit(
      undefined,
      { model, image: [image], instruction: 'Add a handle' },
      context,
    ),
    /Tool unavailable/,
  );
  await assert.rejects(bang(undefined, { model }, context), /model_upload_id/);
  await assert.rejects(bang(asset, { material: 'None' }, context), /material/);
  assert.deepEqual(calls, []);
});

test('failed image upload never submits or retries the generation', async (t) => {
  const [model, image] = await files(t);
  const { calls, context } = fixture();
  t.mock.method(
    globalThis,
    'fetch',
    async (url) =>
      new Response('', { status: url.endsWith('.png') ? 500 : 200 }),
  );
  await assert.rejects(
    bang(
      undefined,
      { model, image: [image], instruction: 'Separate the handle' },
      context,
    ),
    /upload failed/,
  );
  assert.deepEqual(
    calls.map((call) => call.name),
    ['rodin_create_uploads', 'rodin_create_uploads'],
  );
});
