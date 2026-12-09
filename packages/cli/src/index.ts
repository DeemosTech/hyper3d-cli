#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { Command, Option } from 'commander';

import { accountInfo } from './account.js';
import { login, logout } from './auth.js';
import {
  DEFAULT_BASE_URL,
  configureEndpoints,
  endpoints,
} from './endpoints.js';
import {
  generate,
  listUploads,
  deleteUploads,
  status,
  result,
  poll,
  bang,
  polygen,
  agentic,
  rigging,
  retarget,
  animationPresets,
  animationCatalog,
} from './operations.js';
import { formatOutput } from './output.js';
import { useCanarySchema } from './schema.js';
import { checkUpdate, update, startupUpdate, updateChannel } from './update.js';
import { getConfigDir } from './utils.js';

import type { Payload } from './types.js';

const pkg = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
);

const print = (value: Payload, kind?: string) => {
  process.stdout.write(
    `${formatOutput(value, { format: cli.opts().output, kind })}\n`,
  );
};

const cli = new Command('hyper3d').version(pkg.version);
cli.option('--canary-schema', 'Enable experimental retargeting');
cli.option(
  '--base-url <url>',
  'Hyper3D API base URL (overrides BASE_URL)',
  process.env.BASE_URL ?? DEFAULT_BASE_URL,
);
cli.addOption(
  new Option('--output <format>', 'Output format')
    .choices(['human', 'json'])
    .default('human'),
);

cli.hook('preAction', () => {
  configureEndpoints(cli.opts().baseUrl);
  useCanarySchema(Boolean(cli.opts().canarySchema));
});

cli.hook('preAction', async (_root, command) => {
  if (
    command.parent !== cli ||
    ![
      'generate',
      'status',
      'poll',
      'result',
      'bang',
      'polygen',
      'agentic',
      'rigging',
      'retarget',
      'animation-presets',
      'animation-catalog',
    ].includes(command.name())
  )
    return;
  if (
    process.env.CI ||
    !process.stderr.isTTY ||
    process.env.HYPER3D_UPDATE_CHECK === '0'
  )
    return;

  const updated = await startupUpdate(pkg, {
    autoUpdate: process.env.HYPER3D_AUTO_UPDATE === '1',
    cacheDir: getConfigDir(),
  });
  if (updated) throw new Error('CLI updated; rerun your command.');
});

// auth
const authentication = cli.command('auth');
authentication
  .command('login')
  .option(
    '--no-browser',
    'Print the verification link and code without opening a browser',
  )
  .action(async (options) => {
    await login(endpoints.mcp, { browser: options.browser });
    print({ authenticated: true }, 'auth-login');
  });
authentication.command('logout').action(async () => {
  await logout(endpoints.mcp);
  print({ localCredentialsRemoved: true }, 'auth-logout');
});

authentication
  .command('status')
  .alias('info')
  .description('Show your account and authorized wallet credit balances')
  .action(async () => print(await accountInfo(), 'account'));

// generate
cli
  .command('generate')
  .description(
    'Generate from text or images; suited to sculpted characters, garments and realistic car bodies',
  )
  .option('--prompt <text>', 'Model description; required without --image')
  .option(
    '--image <path>',
    'Reference image; repeat for up to five images; required without --prompt',
    (path: string, paths: string[]) => [...paths, path],
    [],
  )
  .option(
    '--tier <tier>',
    'Generation tier: Gen-2.5-Medium, Gen-2.5-High, Gen-2.5-Extreme-Low (server default: Gen-2.5-Medium)',
  )
  .option('--mesh-mode <mode>', 'Mesh mode: Raw, Quad (server default: Raw)')
  .option(
    '--texture-delight',
    'Enable texture de-lighting; recommended for highly reflective reference images (server default: false)',
  )
  .option(
    '--format <format>',
    'Geometry format: glb, usdz, fbx, obj, stl (server default: glb)',
  )
  .option(
    '--quality <count>',
    'Target polygon count: Raw 500-1,000,000, Quad 1,000-50,000 (server default: Raw 500,000, Quad 18,000)',
    Number,
  )
  .action(async (options) => print(await generate(options)));

const collect = (value: string, values: string[]) => [...values, value];
cli
  .command('agentic')
  .description(
    'Generate procedural n-gons-friendly geometry from 1-5 images (beta)',
  )
  .option(
    '--image <path>',
    'Reference image; repeat up to five times',
    collect,
    [],
  )
  .option(
    '--prompt <text>',
    'Optional description; omitted or blank derives it from images',
  )
  .option(
    '--tier <tier>',
    'Budget tier: basic, standard, pro (default: standard)',
  )
  .option(
    '--format <format>',
    'Export format: glb, usdz, fbx, stl (default: glb)',
  )
  .action(async (options) => {
    process.stderr.write(
      'Agentic is beta: reference fidelity and structural results may fall short of expectations.\n',
    );
    print(await agentic(options));
  });

cli
  .command('animation-presets')
  .description('List animation categories, or exact preset IDs in a category')
  .option('--category <category>', 'Category returned by this command')
  .action(async (options) => {
    if (cli.opts().canarySchema)
      throw new Error('Use animation-catalog with --canary-schema');
    print(await animationPresets(options.category));
  });

cli
  .command('animation-catalog')
  .description('List animation metadata grouped by category')
  .option('--category <category>', 'Filter by catalog category; omit for all')
  .action(async (options) => {
    print(await animationCatalog(options.category));
  });

cli
  .command('rigging [generation-id]')
  .option('--model <path>', 'Upload a local model')
  .option('--model-upload-id <id>', 'Use a saved model upload')
  .description(
    'Rig a model with confirmed geometry, optionally adding animations',
  )
  .requiredOption(
    '--bone-template <template>',
    'human, quadruped, ue, unity, actorcore, custom',
  )
  .option('--skeleton-description <text>', 'Required only for custom skeletons')
  .option('--skinning-method <method>', 'shell or core (default: shell)')
  .option('--format <format>', 'glb, fbx, usdz (default: glb)')
  .option(
    '--animation-preset <id>',
    'Exact preset ID; repeat up to ten times',
    collect,
    [],
  )
  .option(
    '--animation <path>',
    'FBX with one clip matching the target rig; repeat up to ten times; excludes presets',
    collect,
    [],
  )
  .action(async (id, options) => print(await rigging(id, options)));

function requireCanarySchema() {
  if (!cli.opts().canarySchema)
    throw new Error('Animation retargeting requires --canary-schema');
}

function lookupOperation(options: { retarget?: boolean }) {
  if (!options.retarget) return undefined;
  requireCanarySchema();
  return 'retarget' as const;
}

cli
  .command('retarget <generation-id>')
  .description('Apply animations to a completed rig (requires --canary-schema)')
  .addOption(
    new Option(
      '--format <format>',
      'Animation file format (default: fbx)',
    ).choices(['fbx', 'glb']),
  )
  .option(
    '--animation-preset <id>',
    'Catalog animation ID; repeat up to ten times',
    collect,
    [],
  )
  .option(
    '--animation <path>',
    'Local single-clip FBX; repeat up to ten times',
    collect,
    [],
  )
  .option(
    '--animation-upload-id <id>',
    'Existing single-clip FBX upload ID; repeat up to ten times',
    collect,
    [],
  )
  .action(async (id, options) => {
    requireCanarySchema();
    print(await retarget(id, options));
  });

cli
  .command('list_upload')
  .description('List saved library uploads')
  .option('--kind <kind>', 'image, model or animation')
  .option('--tag <tag>', 'Exact tag')
  .option('--page <number>', 'Page number, 50 files per page', Number, 1)
  .action(async (options) => {
    print(await listUploads(options));
  });

cli
  .command('delete_upload <upload_ids...>')
  .description('Delete saved library or temporary uploads')
  .action(async (upload_ids: string[]) => {
    print(await deleteUploads(upload_ids));
  });

// poll
for (const [command, action] of [
  ['status', status],
  ['result', result],
] as const) {
  cli
    .command(`${command} <generation-id>`)
    .option(
      '--retarget',
      'Query the latest animation batch (requires --canary-schema)',
    )
    .action(async (id, options) =>
      print(await action(id, undefined, lookupOperation(options))),
    );
}

cli
  .command('poll <generation-id>')
  .description('Poll until generation finishes or the timeout expires')
  .option('--timeout <seconds>', 'Total polling timeout in seconds', Number, 30)
  .option(
    '--retarget',
    'Query the latest animation batch (requires --canary-schema)',
  )
  .action(async (id, options) =>
    print(await poll(id, options.timeout, undefined, lookupOperation(options))),
  );

// polygen
cli
  .command('polygen <generation-id>')
  .description(
    'Create a low-poly model from a completed Rodin generation (uses credits)',
  )
  .option(
    '--quality <quality>',
    'auto, low (3000 faces), high (6000 faces); server default: auto',
  )
  .option(
    '--face-count <count>',
    'Target 200-20000 faces; overrides quality',
    Number,
  )
  .option('--mesh-mode <mode>', 'Quad, Raw or NGon; server default: Quad')
  .option('--format <format>', 'Geometry format; server default: obj')
  .option('--quad-normal', 'Bake geometry detail into a normal map')
  .option('--no-quad-normal', 'Disable normal-map baking')
  .option(
    '--material <material>',
    'None, PBR, Shaded, Hybrid or All; server default: None',
  )
  .option(
    '--resolution <resolution>',
    'Texture resolution; server default: Basic',
  )
  .option(
    '--texture-mode <mode>',
    'Texture generation mode; server default: medium',
  )
  .option(
    '--prompt <text>',
    'Prompt for new textures; defaults to the source prompt',
  )
  .option('--escore <value>', 'Texture richness, 0-10', Number)
  .option('--reference-scale <value>', 'Reference strength, 0-1', Number)
  .option('--lowres-texture', 'Generate reduced-resolution texture variant')
  .option('--no-lowres-texture', 'Disable reduced-resolution texture variant')
  .option('--hd-texture', 'Enable texture super-resolution')
  .option('--no-hd-texture', 'Disable texture super-resolution')
  .option('--uhd-texture', 'Enable texture sharpening')
  .option('--no-uhd-texture', 'Disable texture sharpening')
  .action(async (id, options) => print(await polygen(id, options)));

// bang
cli
  .command('bang <generation-id>')
  .description('Run BANG to separate a completed model into parts')
  .option(
    '--instruction <text>',
    'Parts to separate; omit for automatic split planning',
  )
  .option(
    '--strength <count>',
    'Soft target part count, 1-12; actual count may vary (server default: 5)',
    Number,
  )
  .option(
    '--format <format>',
    'Geometry format: glb, usdz, fbx, obj, stl (server default: glb)',
  )
  .action(async (id, options) => print(await bang(id, options)));

// update
cli
  .command('update')
  .option('--check', 'Only check npm')
  .option('--channel <channel>', 'latest, next or beta', updateChannel(pkg))
  .action(async (options) =>
    print(
      options.check
        ? await checkUpdate(pkg, options.channel)
        : await update(
            pkg,
            fileURLToPath(new URL('..', import.meta.url)),
            options.channel,
          ),
    ),
  );

try {
  await cli.parseAsync();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Request failed';
  process.stderr.write(`error: ${message}\n`);
  process.exitCode = 1;
}
