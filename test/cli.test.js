import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const executable = fileURLToPath(
  new URL('../packages/cli/dist/index.js', import.meta.url),
);
const exec = promisify(execFile);
test('CLI against real HTTP MCP: named operations, public commands, error exits and no retry', async () => {
  let calls = 0;
  let catalogAvailable = true;
  const animation = {
    animation_id: 'human_000093',
    category: 'human',
    display_name: 'Walking',
    content_description: 'Walk forward',
    frames: 31,
    duration_seconds: 1,
    loop: {
      kind: 'travel',
      alignment: 'next',
      period_frames: 30,
      displacement: [0, 0, 1],
    },
  };
  const catalogInputs = [];
  const editInputs = [];
  const editId = '24ee2a3a-c910-4c0c-8244-efbc4cc06825';
  const inferredBox = [-1.01, 0.2, -0.9, 0.8, 1.01, 0.9];
  const fullBox = [-1, -1, -1, 1, 1, 1];

  const requests = [];
  const { version } = JSON.parse(
    await readFile(
      new URL('../packages/cli/package.json', import.meta.url),
      'utf8',
    ),
  );
  const config = await mkdtemp(join(tmpdir(), 'hyper3d-cli-'));
  const server = createServer(async (req, res) => {
    const mcp = new McpServer({ name: 'fixture', version: '1.0.0' });
    mcp.registerTool(
      'rodin_wait',
      {
        inputSchema: {
          generation_id: z.string(),
          timeout_seconds: z.number().int().min(1).max(45),
        },
      },
      async () => {
        calls++;
        return {
          content: [{ type: 'text', text: 'test failure' }],
          isError: true,
        };
      },
    );
    mcp.registerTool(
      'rodin_generate',
      {
        inputSchema: {
          prompt: z.string(),
          tier: z.enum(['Future', 'Gen-2.5-Max']).optional(),
        },
      },
      async ({ prompt }) => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({ generation_id: 'test-generation', prompt }),
          },
        ],
      }),
    );
    const modelSource = {
      asset_id: z.uuid().optional(),
      model_upload_id: z.string().optional(),
      instruction: z.string().optional(),
      reference_upload_ids: z.array(z.string()).optional(),
    };
    mcp.registerTool(
      'rodin_generate_edit',
      {
        inputSchema: {
          ...modelSource,
          reference_bbox: z.array(z.number()).length(6).optional(),
          face_count: z.number().int().optional(),
          mesh_mode: z.string().optional(),
          texture_mode: z.string().optional(),
        },
        outputSchema: {
          generation_id: z.uuid(),
          status: z.literal('queued'),
          display_url: z.url(),
          reference_bbox: z.array(z.number()),
        },
      },
      async (input) => {
        editInputs.push(input);
        const result = {
          generation_id: editId,
          status: 'queued',
          display_url: 'https://example.com/result',
          reference_bbox:
            input.reference_bbox ?? (input.asset_id ? inferredBox : fullBox),
        };
        return {
          structuredContent: result,
          content: [{ type: 'text', text: JSON.stringify(result) }],
        };
      },
    );
    mcp.registerTool(
      'rodin_generate_bang',
      {
        inputSchema: {
          ...modelSource,
          strength: z.number().optional(),
          material: z.string().optional(),
          seed: z.number().optional(),
        },
      },
      async (input) => ({
        content: [{ type: 'text', text: JSON.stringify(input) }],
      }),
    );
    mcp.registerTool(
      'rodin_generate_polygen',
      {
        inputSchema: {
          asset_id: z.string().uuid(),
          face_count: z.number().int().min(200).max(20000).optional(),
          quad_normal: z.boolean().optional(),
          hd_texture: z.boolean().optional(),
        },
      },
      async (input) => ({
        content: [{ type: 'text', text: JSON.stringify(input) }],
      }),
    );
    mcp.registerTool(
      'rodin_generate_rigging',
      {
        inputSchema: {
          asset_id: z.string().optional(),
          bone_template: z.string().optional(),
          animation_preset: z.array(z.string()).optional(),
        },
      },
      async (input) => ({
        content: [{ type: 'text', text: JSON.stringify(input) }],
      }),
    );
    mcp.registerTool(
      'rodin_rigging_retarget',
      {
        inputSchema: {
          generation_id: z.uuid(),
          animation_preset: z.array(z.string()),
          output_type: z.enum(['animation_fbx', 'animation_glb']),
        },
      },
      async (input) => ({
        content: [{ type: 'text', text: JSON.stringify(input) }],
      }),
    );
    if (catalogAvailable)
      mcp.registerTool(
        'rodin_list_animation_catalog',
        {
          inputSchema: { category: z.string().optional() },
          outputSchema: {
            categories: z.array(
              z.object({
                category: z.string(),
                animations: z.array(
                  z.object({
                    animation_id: z.string(),
                    category: z.string(),
                    display_name: z.string(),
                    content_description: z.string(),
                    frames: z.number().int(),
                    duration_seconds: z.number(),
                    loop: z.object({
                      kind: z.string(),
                      alignment: z.string(),
                      period_frames: z.number().nullable(),
                      displacement: z.array(z.number()),
                    }),
                  }),
                ),
              }),
            ),
          },
        },
        async (input) => {
          catalogInputs.push(input);
          const data = {
            categories:
              !input.category || input.category === 'human'
                ? [{ category: 'human', animations: [animation] }]
                : [],
          };
          return {
            content: [{ type: 'text', text: JSON.stringify(data) }],
            structuredContent: data,
          };
        },
      );
    mcp.registerTool(
      'rodin_list_uploads',
      {
        inputSchema: {
          kind: z.string().optional(),
          tag: z.string().optional(),
          page: z.number().optional(),
        },
      },
      async (input) => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({ files: [], total: 0, filters: input }),
          },
        ],
      }),
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await mcp.connect(transport);
      let body = '';
      for await (const chunk of req) body += chunk;
      requests.push({
        method: body ? JSON.parse(body).method : req.method,
        version: req.headers['x-hyper3d-cli-version'],
      });
      await transport.handleRequest(
        req,
        res,
        body ? JSON.parse(body) : undefined,
      );
    } catch {
      if (!res.headersSent) res.writeHead(500).end();
    } finally {
      await transport.close();
      await mcp.close();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/mcp`;
  const run = async (args) => {
    try {
      return {
        ...(await exec(
          process.execPath,
          [executable, '--base-url', endpoint.replace(/\/mcp$/, ''), ...args],
          {
            env: {
              ...process.env,
              HYPER3D_CONFIG_DIR: config,
              CI: '1',
            },
            timeout: 15000,
          },
        )),
        code: 0,
      };
    } catch (error) {
      return { stdout: error.stdout, stderr: error.stderr, code: error.code };
    }
  };
  try {
    const help = await run(['--help']);
    assert.equal(help.code, 0, help.stderr);
    assert.doesNotMatch(help.stdout, /^\s+(tools|schema)(?:\s|$)/m);
    assert.match(help.stdout, /--output <format>/);
    assert.doesNotMatch(help.stdout, /--schema-version/);
    for (const command of [
      'agentic',
      'rigging',
      'animation-catalog',
      'retarget',
      'polygen',
    ]) {
      assert.match(help.stdout, new RegExp(command));
      assert.equal((await run([command, '--help'])).code, 0);
    }
    const listed = await run([
      'list_upload',
      '--kind',
      'model',
      '--page',
      '2',
      '--output',
      'json',
    ]);
    assert.equal(listed.code, 0, listed.stderr);
    assert.deepEqual(JSON.parse(listed.stdout), {
      files: [],
      total: 0,
      filters: { kind: 'model', page: 2 },
    });
    const defaultList = await run(['list_upload', '--output', 'json']);
    assert.equal(defaultList.code, 0, defaultList.stderr);
    assert.deepEqual(JSON.parse(defaultList.stdout).filters, { page: 1 });
    const assetId = 'd1bb98f2-48be-4be1-9818-d49de002497a';
    const sourceId = 'AbCdEfGhIjKlMnOpQrStUA';
    const imageId = 'BbCdEfGhIjKlMnOpQrStUA';
    const instruction = 'Add a handle to the cup';
    const edited = await run([
      '--canary-schema',
      'edit',
      assetId,
      '--instruction',
      instruction,
      '--reference-bbox=-1,0,-1,1,1,1',
      '--mesh-mode',
      'Raw',
      '--face-count',
      '5000',
      '--texture-mode',
      'medium',
      '--output',
      'json',
    ]);
    assert.equal(edited.code, 0, edited.stderr);
    assert.deepEqual(JSON.parse(edited.stdout), {
      generation_id: editId,
      status: 'queued',
      reference_bbox: [-1, 0, -1, 1, 1, 1],
    });
    assert.deepEqual(editInputs.at(-1), {
      asset_id: assetId,
      instruction,
      reference_bbox: [-1, 0, -1, 1, 1, 1],
      mesh_mode: 'Raw',
      face_count: 5000,
      texture_mode: 'medium',
    });
    const automatic = await run([
      '--canary-schema',
      'edit',
      assetId,
      '--instruction',
      instruction,
      '--output',
      'json',
    ]);
    assert.equal(automatic.code, 0, automatic.stderr);
    assert.deepEqual(JSON.parse(automatic.stdout), {
      generation_id: editId,
      status: 'queued',
      reference_bbox: inferredBox,
    });
    assert.equal('reference_bbox' in editInputs.at(-1), false);
    const originalId = 'CbCdEfGhIjKlMnOpQrStUA';
    const imageEdit = await run([
      'edit',
      '--canary-schema',
      '--model-upload-id',
      sourceId,
      '--image-upload-id',
      imageId,
      '--image-upload-id',
      originalId,
      '--output',
      'json',
    ]);
    assert.equal(imageEdit.code, 0, imageEdit.stderr);
    assert.deepEqual(JSON.parse(imageEdit.stdout), {
      generation_id: editId,
      status: 'queued',
      reference_bbox: fullBox,
    });
    assert.deepEqual(editInputs.at(-1), {
      model_upload_id: sourceId,
      reference_upload_ids: [imageId, originalId],
    });
    const split = await run([
      'bang',
      '--canary-schema',
      '--model-upload-id',
      sourceId,
      '--image-upload-id',
      imageId,
      '--material',
      'PBR',
      '--seed',
      '0',
      '--output',
      'json',
    ]);
    assert.equal(split.code, 0, split.stderr);
    assert.deepEqual(JSON.parse(split.stdout), {
      model_upload_id: sourceId,
      reference_upload_ids: [imageId],
      material: 'PBR',
      seed: 0,
    });
    const original = await run([
      'bang',
      assetId,
      '--strength',
      '4',
      '--output',
      'json',
    ]);
    assert.equal(original.code, 0, original.stderr);
    assert.deepEqual(JSON.parse(original.stdout), {
      asset_id: assetId,
      strength: 4,
    });
    const max = await run([
      '--canary-schema',
      'generate',
      '--prompt',
      'a cup',
      '--tier',
      'Gen-2.5-Max',
    ]);
    assert.equal(max.code, 0, max.stderr);
    assert.doesNotMatch(max.stderr, /differs from bundled schema/);
    const plainPolygen = await run(['polygen', assetId, '--output', 'json']);
    assert.equal(plainPolygen.code, 0, plainPolygen.stderr);
    assert.deepEqual(JSON.parse(plainPolygen.stdout), { asset_id: assetId });
    const explicitPolygen = await run([
      'polygen',
      assetId,
      '--face-count',
      '2000',
      '--no-quad-normal',
      '--hd-texture',
      '--output',
      'json',
    ]);
    assert.equal(explicitPolygen.code, 0, explicitPolygen.stderr);
    assert.deepEqual(JSON.parse(explicitPolygen.stdout), {
      asset_id: assetId,
      face_count: 2000,
      quad_normal: false,
      hd_texture: true,
    });
    assert.equal(
      (await run(['polygen', assetId, '--face-count', '199'])).code,
      1,
    );
    assert.doesNotMatch(help.stdout, /animation-presets/);
    const retargeted = await run([
      'retarget',
      assetId,
      '--animation-preset',
      animation.animation_id,
      '--format',
      'glb',
      '--output',
      'json',
    ]);
    assert.equal(retargeted.code, 0, retargeted.stderr);
    assert.deepEqual(JSON.parse(retargeted.stdout), {
      generation_id: assetId,
      animation_preset: [animation.animation_id],
      output_type: 'animation_glb',
    });
    for (const category of [undefined, 'human', 'human_sp', 'unknown']) {
      const args = ['animation-catalog', '--output', 'json'];
      if (category) args.push('--category', category);
      const response = await run(args);
      assert.equal(response.code, 0, response.stderr);
      assert.equal(response.stderr, '');
      assert.deepEqual(JSON.parse(response.stdout), {
        categories:
          category === 'unknown' || category === 'human_sp'
            ? []
            : [{ category: 'human', animations: [animation] }],
      });
    }
    assert.deepEqual(catalogInputs, [
      {},
      { category: 'human' },
      { category: 'human_sp' },
      { category: 'unknown' },
    ]);
    const humanCatalog = await run([
      'animation-catalog',

      '--category',
      'human',
    ]);
    assert.equal(humanCatalog.code, 0, humanCatalog.stderr);
    assert.match(humanCatalog.stdout, /Walking/);
    assert.match(humanCatalog.stdout, /human_000093/);
    const selected = await run([
      'rigging',
      'd1bb98f2-48be-4be1-9818-d49de002497a',
      '--bone-template',
      'human',
      '--animation-preset',
      animation.animation_id,
      '--output',
      'json',
    ]);
    assert.equal(selected.code, 0, selected.stderr);
    assert.deepEqual(JSON.parse(selected.stdout).animation_preset, [
      animation.animation_id,
    ]);
    catalogAvailable = false;
    const unavailable = await run(['animation-catalog']);
    assert.equal(unavailable.code, 1);
    assert.match(
      unavailable.stderr,
      /Tool unavailable: rodin_list_animation_catalog/,
    );
    assert.equal(catalogInputs.length, 5);
    const missingTemplate = await run([
      'rigging',
      'd1bb98f2-48be-4be1-9818-d49de002497a',
    ]);
    assert.equal(missingTemplate.code, 1);
    assert.match(missingTemplate.stderr, /required option/);
    const generateHelp = await run(['--canary-schema', 'generate', '--help']);
    assert.equal(generateHelp.code, 0, generateHelp.stderr);
    assert.match(generateHelp.stdout, /Gen-2\.5-Max/);
    assert.doesNotMatch(generateHelp.stdout, /recommend|prefer/i);
    const agenticHelp = await run(['agentic', '--help']);
    assert.match(agenticHelp.stdout, /procedural n-gons-friendly geometry/);
    assert.match(agenticHelp.stdout, /beta/);
    const invalidAgentic = await run(['agentic', '--output', 'json']);
    assert.equal(invalidAgentic.code, 1);
    assert.equal(invalidAgentic.stdout, '');
    assert.match(invalidAgentic.stderr, /Agentic is beta/);
    assert.match(invalidAgentic.stderr, /one to five/);
    const generated = await run([
      'generate',
      '--prompt',
      'a cat',
      '--tier',
      'Future',
    ]);
    assert.equal(generated.code, 0, generated.stderr);
    assert.match(generated.stdout, /^Generation ID: test-generation$/m);
    assert.match(generated.stdout, /^Prompt: a cat$/m);
    assert.match(generated.stderr, /accepted by the server/);
    assert.equal(generated.stderr.match(/accepted by the server/g)?.length, 1);
    const generatedJson = await run([
      'generate',
      '--prompt',
      'a cat',
      '--tier',
      'Future',
      '--output',
      'json',
    ]);
    assert.equal(generatedJson.code, 0, generatedJson.stderr);
    assert.equal(JSON.parse(generatedJson.stdout).prompt, 'a cat');
    const invalidOutput = await run([
      'generate',
      '--prompt',
      'a cat',
      '--output',
      'yaml',
    ]);
    assert.equal(invalidOutput.code, 1);
    assert.match(invalidOutput.stderr, /Allowed choices are human, json/);
    const unsupported = await run([
      '--schema-version',
      'v1',
      'generate',
      '--prompt',
      'a cat',
    ]);
    assert.equal(unsupported.code, 1);
    assert.match(unsupported.stderr, /unknown option '--schema-version'/);
    const failed = await run([
      'poll',
      'd1bb98f2-48be-4be1-9818-d49de002497a',
      '--timeout',
      '90',
    ]);
    assert.equal(failed.code, 1, failed.stderr);
    assert.match(failed.stderr, /test failure/);
    assert.equal(calls, 1);
    for (const method of [
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/call',
    ])
      assert.ok(
        requests.some((request) => request.method === method),
        method,
      );
    for (const request of requests)
      assert.equal(request.version, version, request.method);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(config, { recursive: true, force: true });
  }
});
