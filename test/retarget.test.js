import assert from 'node:assert/strict';
import test from 'node:test';
import {
  poll,
  result,
  retarget,
  status,
} from '../packages/cli/dist/operations.js';
import { baseSchema } from '../packages/cli/dist/schema.js';

test('default retarget submits once and scopes lookups to the latest batch', async () => {
  const generation_id = 'd1bb98f2-48be-4be1-9818-d49de002497a';
  const options = {
    animation: [],
    animationPreset: ['human_000093'],
    animationUploadId: [],
    format: 'glb',
  };
  const calls = [];
  const context = {
    remoteTools: baseSchema.tools,
    client: {
      async callTool(request) {
        calls.push(request);
        return {
          structuredContent:
            request.name === 'rodin_get_result'
              ? { files: [{ name: 'animation-0.glb', role: 'animation' }] }
              : request.name === 'rodin_rigging_retarget'
                ? { generation_id }
                : { generation_id, status: 'completed' },
        };
      },
    },
  };

  await assert.rejects(
    retarget(
      generation_id,
      { ...options, animationUploadId: ['upload'] },
      context,
    ),
    /Use exactly one/,
  );
  await assert.rejects(
    status(
      generation_id,
      {
        ...context,
        remoteTools: [
          {
            name: 'rodin_get_status',
            inputSchema: {
              type: 'object',
              properties: { generation_id: { type: 'string' } },
            },
          },
        ],
      },
      'retarget',
    ),
    /Retarget lookup unavailable/,
  );
  assert.deepEqual(calls, []);

  assert.deepEqual(await retarget(generation_id, options, context), {
    generation_id,
  });
  await status(generation_id, context, 'retarget');
  await poll(generation_id, 15, context, 'retarget');
  const output = await result(generation_id, context, 'retarget');
  assert.equal(output.files[0].role, 'animation');
  assert.deepEqual(calls, [
    {
      name: 'rodin_rigging_retarget',
      arguments: {
        generation_id,
        output_type: 'animation_glb',
        animation_preset: options.animationPreset,
      },
    },
    {
      name: 'rodin_get_status',
      arguments: { generation_id, operation: 'retarget' },
    },
    {
      name: 'rodin_wait',
      arguments: { generation_id, operation: 'retarget', timeout_seconds: 15 },
    },
    {
      name: 'rodin_get_result',
      arguments: { generation_id, operation: 'retarget' },
    },
  ]);
});
