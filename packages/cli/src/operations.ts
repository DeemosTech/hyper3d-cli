import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';

import {
  rodinCreateUploads,
  rodinListUploads,
  rodinDeleteUploads,
  rodinGenerate,
  rodinGenerateBang,
  rodinGenerateEdit,
  rodinGeneratePolygen,
  rodinGenerateAgentic,
  rodinGenerateRigging,
  rodinRiggingRetarget,
  rodinListAnimationCatalog,
  validateOperation,
  rodinGetStatus,
  rodinGetResult,
  rodinWait,
  validateGenerate,
  withToolContext,
} from './mcp.js';
import { requireCanarySchema } from './schema.js';
import { uploadContract } from './upload-contract.js';
import { omitUndefined } from './utils.js';

import type { ToolContext } from './mcp.js';
import type { Payload, GenerateOptions } from './types.js';
import type { UploadKind } from './upload-contract.js';

const defaultPollTimeoutSeconds = 30;
// Leave ample headroom under the MCP client's 60-second per-request timeout.
const maximumWaitCallSeconds = 30;

function resultLookup(generationId: string, operation?: 'retarget') {
  return { generation_id: generationId, ...(operation && { operation }) };
}

export async function poll(
  generationId: string,
  timeoutSeconds = defaultPollTimeoutSeconds,
  context?: ToolContext,
  operation?: 'retarget',
) {
  return withToolContext(async (context) => {
    if (!Number.isSafeInteger(timeoutSeconds) || timeoutSeconds < 1)
      throw new Error(
        'Poll timeout must be a positive integer number of seconds',
      );
    let remainingSeconds = timeoutSeconds;
    let latest;
    do {
      const waitSeconds = Math.min(remainingSeconds, maximumWaitCallSeconds);
      latest = await rodinWait(context, {
        ...resultLookup(generationId, operation),
        timeout_seconds: waitSeconds,
      });
      if (
        ['completed', 'failed', 'unknown'].includes(latest.status) ||
        latest.timed_out !== true
      )
        return latest;
      remainingSeconds -= waitSeconds;
    } while (remainingSeconds > 0);
    return latest;
  }, context);
}

export async function generate(
  options: GenerateOptions,
  context?: ToolContext,
) {
  return withToolContext(async (context) => {
    const paths = options.image ?? [];
    if (paths.length > 5) throw new Error('Provide at most five images');
    if (!paths.length && !options.prompt?.trim())
      throw new Error('Provide --prompt or --image');
    const input = omitUndefined({
      prompt: options.prompt,
      tier: options.tier,
      mesh_mode: options.meshMode,
      texture_delight: options.textureDelight,
      geometry_file_format: options.format,
      quality_override: options.quality,
    });
    await uploadFiles(
      paths,
      'image',
      input,
      'reference_upload_ids',
      (value) => validateGenerate(context, value),
      context,
    );
    return rodinGenerate(context, input);
  }, context);
}

export async function status(
  generationId: string,
  context?: ToolContext,
  operation?: 'retarget',
) {
  return withToolContext(
    async (context) =>
      rodinGetStatus(context, resultLookup(generationId, operation)),
    context,
  );
}

export async function result(
  generationId: string,
  context?: ToolContext,
  operation?: 'retarget',
) {
  return withToolContext(
    async (context) =>
      rodinGetResult(context, resultLookup(generationId, operation)),
    context,
  );
}

export interface PolygenOptions {
  quality?: string;
  faceCount?: number;
  meshMode?: string;
  quadNormal?: boolean;
  format?: string;
  material?: string;
  resolution?: string;
  textureMode?: string;
  prompt?: string;
  escore?: number;
  referenceScale?: number;
  lowresTexture?: boolean;
  hdTexture?: boolean;
  uhdTexture?: boolean;
}

export async function polygen(
  generationId: string,
  options: PolygenOptions = {},
  context?: ToolContext,
) {
  return withToolContext(
    async (context) =>
      rodinGeneratePolygen(context, {
        asset_id: generationId,
        ...omitUndefined({
          quality: options.quality,
          face_count: options.faceCount,
          mesh_mode: options.meshMode,
          quad_normal: options.quadNormal,
          geometry_file_format: options.format,
          material: options.material,
          resolution: options.resolution,
          texture_mode: options.textureMode,
          prompt: options.prompt,
          escore: options.escore,
          reference_scale: options.referenceScale,
          lowres_texture: options.lowresTexture,
          hd_texture: options.hdTexture,
          uhd_texture: options.uhdTexture,
        }),
      }),
    context,
  );
}

interface ModelOptions {
  model?: string;
  modelUploadId?: string;
  image?: string[];
  imageUploadId?: string[];
  instruction?: string;
  format?: string;
  material?: string;
}

export interface EditOptions extends ModelOptions {
  referenceBbox?: number[];
  meshMode?: string;
  faceCount?: number;
  textureMode?: string;
}

export interface BangOptions extends ModelOptions {
  strength?: number;
  explodeStrength?: number;
  escore?: number;
  referenceScale?: number;
  seed?: number;
  resolution?: string;
}

function modelInput(assetId: string | undefined, options: ModelOptions) {
  if (
    [assetId, options.model, options.modelUploadId].filter(Boolean).length !== 1
  )
    throw new Error(
      'Provide exactly one generation ID, --model or --model-upload-id',
    );
  const ids = options.imageUploadId ?? [];
  if (options.image?.length && ids.length)
    throw new Error('Choose either --image or --image-upload-id');
  if (new Set(ids).size !== ids.length)
    throw new Error('Image upload IDs must be distinct');
  return omitUndefined({
    asset_id: assetId,
    model_upload_id: options.modelUploadId,
    reference_upload_ids: ids.length ? ids : undefined,
    instruction: options.instruction,
    material: options.material,
    geometry_file_format: options.format,
  });
}

async function uploadModelInputs(
  context: ToolContext,
  name: 'rodin_generate_edit' | 'rodin_generate_bang',
  options: ModelOptions,
  input: Payload,
) {
  // Check both batches and the complete request before allocating either upload.
  const models = await readUploadFiles(
    options.model ? [options.model] : [],
    'model',
  );
  const images = await readUploadFiles(options.image ?? [], 'image');
  const validate = (value: Payload) => validateOperation(context, name, value);
  if (models.length) input.model_upload_id = uploadContract.placeholderId();
  if (images.length)
    input.reference_upload_ids = images.map(() =>
      uploadContract.placeholderId(),
    );
  validate(input);
  if (models.length)
    await sendUploads(
      models,
      'model',
      input,
      'model_upload_id',
      validate,
      context,
    );
  if (images.length)
    await sendUploads(
      images,
      'image',
      input,
      'reference_upload_ids',
      validate,
      context,
    );
}

export async function edit(
  generationId: string | undefined,
  options: EditOptions = {},
  context?: ToolContext,
) {
  requireCanarySchema('Edit');
  const input = {
    ...modelInput(generationId, options),
    ...omitUndefined({
      reference_bbox: options.referenceBbox,
      mesh_mode: options.meshMode,
      face_count: options.faceCount,
      texture_mode: options.textureMode,
    }),
  };
  const count = options.image?.length || options.imageUploadId?.length || 0;
  if (options.instruction !== undefined) {
    if (!options.instruction.trim())
      throw new Error('Provide a non-empty instruction');
    if (count > 1 || (!generationId && !count))
      throw new Error(
        'An instruction accepts one source image, required for uploaded meshes',
      );
  } else {
    if (!count) throw new Error('Provide --instruction or a target image');
    if (options.referenceBbox && count !== 1)
      throw new Error('Provide only the target image with --reference-bbox');
    if (!generationId && !options.referenceBbox && count !== 2)
      throw new Error(
        'Provide the target image followed by the original image for automatic region selection',
      );
    if (count > 2) throw new Error('Provide at most two images');
  }
  return withToolContext(async (context) => {
    await uploadModelInputs(context, 'rodin_generate_edit', options, input);
    return rodinGenerateEdit(context, input);
  }, context);
}

export async function bang(
  generationId: string | undefined,
  options: BangOptions = {},
  context?: ToolContext,
) {
  if (
    Object.entries(options).some(
      ([key, value]) =>
        value !== undefined &&
        !['strength', 'instruction', 'format'].includes(key),
    )
  )
    requireCanarySchema('Extended BANG support');
  const input = {
    ...modelInput(generationId, options),
    ...omitUndefined({
      strength: options.strength,
      explode_strength: options.explodeStrength,
      escore: options.escore,
      reference_scale: options.referenceScale,
      seed: options.seed,
      resolution: options.resolution,
    }),
  };
  const count = options.image?.length || options.imageUploadId?.length || 0;
  if (generationId && count)
    throw new Error('A generation ID reuses its own reference images');
  if (count > 5) throw new Error('Provide at most five images');
  if (
    !generationId &&
    !count &&
    (options.instruction?.trim() || (options.material ?? 'None') !== 'None')
  )
    throw new Error(
      'Include a reference image for guided splitting or texture generation',
    );
  return withToolContext(async (context) => {
    await uploadModelInputs(context, 'rodin_generate_bang', options, input);
    return rodinGenerateBang(context, input);
  }, context);
}

async function uploadFiles(
  paths: string[],
  kind: UploadKind,
  input: Payload,
  idField: string,
  validate: (value: Payload) => void,
  context: ToolContext,
) {
  const files = await readUploadFiles(paths, kind);
  const contract = uploadContract;
  // Validate generation options before creating uploads. IDs are assigned below.
  validate({
    ...input,
    ...(files.length
      ? {
          [idField]:
            kind === 'model'
              ? contract.placeholderId()
              : files.map(() => contract.placeholderId()),
        }
      : {}),
  });
  if (files.length)
    await sendUploads(files, kind, input, idField, validate, context);
}

async function readUploadFiles(paths: string[], kind: UploadKind) {
  const contract = uploadContract;
  const maxBytes = contract.maxBytes[kind];
  return Promise.all(
    paths.map(async (path) => {
      const supported =
        kind === 'model'
          ? /\.(glb|obj|stl|fbx|usd|usdz|usda|usdc)$/i.test(path)
          : kind === 'animation'
            ? extname(path).toLowerCase() === '.fbx'
            : contract.supportsImage(extname(path).toLowerCase());
      if (!supported)
        throw new Error(`Unsupported upload file extension: ${path}`);
      const metadata = await stat(path);
      if (!metadata.isFile())
        throw new Error(`File is not a regular file: ${path}`);
      if (metadata.size > maxBytes)
        throw new Error('Upload file exceeds size limit');
      const body = await readFile(path);
      if (body.length > maxBytes)
        throw new Error('Upload file exceeds size limit');
      if (!body.length) throw new Error(`File is empty: ${path}`);
      return {
        body,
        file: contract.declaration(basename(path), body.length),
      };
    }),
  );
}

async function sendUploads(
  files: Awaited<ReturnType<typeof readUploadFiles>>,
  kind: UploadKind,
  input: Payload,
  idField: string,
  validate: (value: Payload) => void,
  context: ToolContext,
) {
  const { uploads } = await rodinCreateUploads(context, {
    ...(kind !== 'image' ? { kind } : {}),
    files: files.map((image) => image.file),
  });
  if (!Array.isArray(uploads) || uploads.length !== files.length)
    throw new Error('Server returned an unexpected number of uploads');
  // Validate all destinations before sending any file bytes.
  for (const upload of uploads) {
    const url = new URL(upload.upload_url);
    if (url.protocol !== 'https:') throw new Error('Upload URL must use HTTPS');
    if (
      upload.method !== 'PUT' ||
      typeof upload.upload_id !== 'string' ||
      !upload.headers ||
      typeof upload.headers !== 'object' ||
      Array.isArray(upload.headers) ||
      Object.values(upload.headers).some((value) => typeof value !== 'string')
    )
      throw new Error('Server returned an invalid upload');
  }
  validate({
    ...input,
    [idField]:
      kind === 'model' ? uploads[0].upload_id : uploads.map((u) => u.upload_id),
  });
  for (const [index, upload] of uploads.entries()) {
    // Presigned URL authentication only; never forward MCP credentials.
    const response = await fetch(upload.upload_url, {
      method: 'PUT',
      headers: upload.headers,
      body: files[index].body,
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    await response.body?.cancel();
    if (!response.ok)
      throw new Error(
        `File ${index + 1} upload failed (HTTP ${response.status}); generation was not started`,
      );
  }
  input[idField] =
    kind === 'model'
      ? uploads[0].upload_id
      : uploads.map((upload) => upload.upload_id);
}

export interface AgenticOptions {
  image?: string[];
  prompt?: string;
  tier?: string;
  format?: string;
}

export async function agentic(options: AgenticOptions, context?: ToolContext) {
  return withToolContext(async (context) => {
    const paths = options.image ?? [];
    if (!paths.length || paths.length > 5)
      throw new Error('Provide one to five --image files');
    const input = omitUndefined({
      prompt: options.prompt,
      tier: options.tier,
      export_type: options.format,
    });
    await uploadFiles(
      paths,
      'image',
      input,
      'reference_upload_ids',
      (value) => validateOperation(context, 'rodin_generate_agentic', value),
      context,
    );
    return rodinGenerateAgentic(context, input);
  }, context);
}

export interface RiggingOptions {
  model?: string;
  modelUploadId?: string;
  boneTemplate: string;
  skeletonDescription?: string;
  skinningMethod?: string;
  format?: string;
  animationPreset?: string[];
  animation?: string[];
}

export async function rigging(
  assetId: string | undefined,
  options: RiggingOptions,
  context?: ToolContext,
) {
  return withToolContext(async (context) => {
    if (
      [assetId, options.model, options.modelUploadId].filter(Boolean).length !==
      1
    )
      throw new Error(
        'Provide exactly one generation ID, --model or --model-upload-id',
      );
    const paths = options.animation ?? [];
    const presets = options.animationPreset ?? [];
    if (paths.length && presets.length)
      throw new Error('Use --animation or --animation-preset, not both');
    if (paths.length > 10 || presets.length > 10)
      throw new Error('Provide at most ten animations');
    if (new Set(presets).size !== presets.length)
      throw new Error('Animation presets must be distinct');
    if (
      options.boneTemplate === 'custom'
        ? !options.skeletonDescription?.trim()
        : options.skeletonDescription !== undefined
    )
      throw new Error(
        '--skeleton-description is required only for --bone-template custom',
      );
    const input = omitUndefined({
      asset_id: assetId,
      model_upload_id: options.modelUploadId,
      bone_template: options.boneTemplate,
      skeleton_description: options.skeletonDescription,
      skinning_method: options.skinningMethod,
      geometry_file_format: options.format,
      animation_preset: presets.length ? presets : undefined,
    });
    if (options.model) {
      // Validate model-source parameters before allocating its upload.
      validateOperation(context, 'rodin_generate_rigging', {
        ...input,
        model_upload_id: uploadContract.placeholderId(),
      });
      await uploadFiles(
        [options.model],
        'model',
        input,
        'model_upload_id',
        (value) => validateOperation(context, 'rodin_generate_rigging', value),
        context,
      );
    }
    await uploadFiles(
      paths,
      'animation',
      input,
      'animation_upload_ids',
      (value) => validateOperation(context, 'rodin_generate_rigging', value),
      context,
    );
    return rodinGenerateRigging(context, input);
  }, context);
}

interface RetargetOptions {
  format?: 'fbx' | 'glb';
  animationPreset: string[];
  animation: string[];
  animationUploadId: string[];
}

export async function retarget(
  generationId: string,
  options: RetargetOptions,
  context?: ToolContext,
) {
  const {
    animationPreset: presets,
    animation: paths,
    animationUploadId: uploads,
  } = options;
  if ([presets, paths, uploads].filter((items) => items.length).length !== 1)
    throw new Error(
      'Use exactly one of --animation-preset, --animation or --animation-upload-id',
    );
  if (Math.max(presets.length, paths.length, uploads.length) > 10)
    throw new Error('Provide at most ten animations');
  if (
    new Set(presets).size !== presets.length ||
    new Set(uploads).size !== uploads.length
  )
    throw new Error('Animation IDs must be distinct');

  const input = omitUndefined({
    generation_id: generationId,
    output_type: options.format && `animation_${options.format}`,
    animation_preset: presets.length ? presets : undefined,
    animation_upload_ids: uploads.length ? uploads : undefined,
  });
  return withToolContext(async (context) => {
    await uploadFiles(
      paths,
      'animation',
      input,
      'animation_upload_ids',
      (value) => validateOperation(context, 'rodin_rigging_retarget', value),
      context,
    );
    return rodinRiggingRetarget(context, input);
  }, context);
}

export async function listUploads(
  options: { kind?: string; tag?: string; page?: number },
  context?: ToolContext,
) {
  return withToolContext(async (context) => {
    return rodinListUploads(context, omitUndefined(options));
  }, context);
}

export async function animationCatalog(
  category?: string,
  context?: ToolContext,
) {
  return withToolContext(
    async (context) =>
      rodinListAnimationCatalog(context, omitUndefined({ category })),
    context,
  );
}

export async function deleteUploads(
  upload_ids: string[],
  context?: ToolContext,
) {
  return withToolContext(
    async (context) => rodinDeleteUploads(context, { upload_ids }),
    context,
  );
}
