# Hyper3D CLI

Generate Rodin Gen-2.5 3D models from text or reference images, split completed
models into parts with BANG, and retrieve download links from your terminal.
Use readable output interactively or JSON output in scripts.

## Install

Requires **Node.js 22 or newer** and a Hyper3D account. Install the stable release:

```sh
npm install --global @hyper3d/cli@latest
hyper3d --version
hyper3d --help
```

You can also use pnpm or Yarn, or run the CLI without a global installation:

```sh
pnpm add --global @hyper3d/cli
# Yarn Classic
yarn global add @hyper3d/cli
# Run once with npm, pnpm, or modern Yarn
npx @hyper3d/cli@latest --help
pnpm dlx @hyper3d/cli@latest --help
yarn dlx @hyper3d/cli@latest --help
```

For a project-local installation, run `npm install --save-dev @hyper3d/cli`, then
`npx hyper3d --help`. For preview builds or switching from beta to stable, see
[Updates](#updates).

## Sign in

```sh
hyper3d auth login
```

Compare the code shown in your terminal with the browser, then approve access.
On a remote machine, use `hyper3d auth login --no-browser` and open the printed link
on another device. Press Ctrl+C to cancel.

```sh
hyper3d auth status   # Account and credit balances
hyper3d auth logout   # Remove saved credentials from this machine
```

Credentials are saved in `~/.hyper3d` by default and refreshed automatically when
needed. Set `HYPER3D_CONFIG_DIR` to use a different directory.
Signing out locally does not revoke your server-side authorization.

## Agentic and rigging

Choose Agentic for geometry suited to editable n-gons and procedural construction,
such as simple furniture, geometric props, and robots made of separate housings
and uniform links. Choose `generate` for text-only requests, detailed sculpted
characters, garments, or realistic car bodies. Judge the defining geometry, not
just whether the object is hard-surface or organic.

Agentic accepts ordinary single-subject images, multi-view collages, and concept
sheets; image layout alone does not determine the best mode. For `generate`, crop
collages or concept sheets locally into separate clear subject views first.
**Agentic is beta:** reference fidelity and structural results may fall short of
expectations.

```sh
hyper3d agentic --image ./concept.png --tier standard --format glb
hyper3d animation-catalog
hyper3d animation-catalog --category human
hyper3d rigging <generation-id> --bone-template human --format glb
# Copy an exact animation ID from animation-catalog:
hyper3d rigging <generation-id> --bone-template human --animation-preset <animation_id>
hyper3d rigging <generation-id> --bone-template human --animation ./motion.fbx
hyper3d rigging <generation-id> --bone-template custom --skeleton-description "four arms and two legs"
```

Agentic requires 1–5 images (25 MiB each). Its optional prompt is derived from
images when omitted or blank. Budget tiers are `basic`, `standard`, and `pro`;
export formats are `glb`, `usdz`, `fbx`, and `stl`. The result includes the chosen
`high-poly` or `n-gons` producer.

Rigging requires a model with confirmed geometry and an explicit bone template:
`human`, `quadruped`, `ue`, `unity`, `actorcore`, or `custom`. Only `custom` accepts
and requires `--skeleton-description`. Skinning defaults to `shell` (`core` is also
supported); exports support `glb`, `fbx`, and `usdz`. Repeat `--animation-preset`
or `--animation` up to ten times; these options cannot be combined. Each uploaded
FBX must be at most 25 MiB, contain exactly one clip, and already match the target
rig. Uploads are not retargeted; preset categories do not guarantee compatibility.

Both commands consume credits and return a new generation ID. Use `status`,
`poll`, and `result` with that ID. On `unknown`, stop polling and check `result`;
do not resubmit automatically after a timeout. These commands require the
corresponding server tools; older or custom endpoints may not expose them.

## Generate a model

Generation uses credits from the personal or team workspace you authorized at
sign-in. Run `hyper3d auth status` to check that workspace and its credit balances.

```sh
# From text
hyper3d generate --prompt "a ceramic teapot" --format glb

# From one image
hyper3d generate --image ./reference.png

# For reference images with highly reflective surfaces
hyper3d generate --image ./reference.png --texture-delight

# From multiple views, with an optional description
hyper3d generate --image ./front.png --image ./side.jpg --prompt "a ceramic teapot"
```

Provide a prompt, one to five images, or both. Generation options:

| Option              | Accepted values                                                         | Default when omitted         |
| ------------------- | ----------------------------------------------------------------------- | ---------------------------- |
| `--tier`            | `Gen-2.5-Medium`, `Gen-2.5-High`, `Gen-2.5-Extreme-Low`                 | `Gen-2.5-Medium`             |
| `--mesh-mode`       | `Raw`, `Quad`                                                           | `Raw`                        |
| `--format`          | `glb`, `usdz`, `fbx`, `obj`, `stl`                                      | `glb`                        |
| `--quality`         | Target polygon count: Raw `500–1,000,000`; Quad `1,000–50,000`          | Raw `500,000`; Quad `18,000` |
| `--texture-delight` | Flag: enable texture de-lighting for highly reflective reference images | `false`                      |

Defaults are applied by the server. The response includes a generation ID; use
it in place of `<generation-id>` to check progress and retrieve the result:

```sh
hyper3d status <generation-id>
hyper3d poll <generation-id> --timeout 300
hyper3d result <generation-id>
```

`status` checks progress once. `poll` waits until generation finishes or the
timeout expires (30 seconds by default). A polling timeout does not cancel the
generation; run `status` or `poll` again to keep following it. Once generation
completes, `result` returns download URLs; it does not save files to your machine.

## Create a low-poly model with PolyGen

```sh
hyper3d polygen <generation-id>
hyper3d polygen <generation-id> --face-count 3000 --mesh-mode Quad --format obj
hyper3d polygen <generation-id> --material PBR --texture-mode medium
```

Use a completed `generate` model as input. PolyGen consumes credits and returns a
new generation ID for `status`, `poll`, and `result`. It requires PolyGen access.
The server defaults to automatic face count, Quad topology, OBJ export, and **no
material**, even when the input model has textures. Select `--material` to generate
new textures from the source reference images.

`--quality` accepts `auto`, `low` (3000 faces), or `high` (6000 faces).
`--face-count` accepts integers from 200 to 20000 and overrides quality.
Topology options are `Quad`, `Raw`, and `NGon`. Run `hyper3d polygen --help` for
texture controls. Omitted options retain server defaults; `--no-quad-normal`,
`--no-lowres-texture`, `--no-hd-texture`, and `--no-uhd-texture` explicitly send false.
This command accepts an existing asset only. A server without the PolyGen tool
returns an error; billable submissions are never retried automatically.

## Split a model with BANG

Pass a completed model's generation ID to BANG. Omit `--instruction` for automatic
split planning, or describe the parts you want to separate:

```sh
hyper3d bang <generation-id> --instruction "separate the handle and lid"
```

| Option          | Meaning / accepted values                                                         | Default when omitted     |
| --------------- | --------------------------------------------------------------------------------- | ------------------------ |
| `--instruction` | Description of the parts to separate                                              | Automatic split planning |
| `--strength`    | Integer `1–12`; soft target for the number of parts, so the actual count may vary | `5`                      |
| `--format`      | `glb`, `usdz`, `fbx`, `obj`, `stl`                                                | `glb`                    |

BANG uses credits and returns a new generation ID. Use that new ID with `status`,
`poll`, and `result` to follow the split and retrieve its output.

Run `hyper3d <command> --help` for more options. If a generation request times out,
check your existing tasks before submitting it again; the CLI never retries
billable generation automatically.

## Preview Edit and BANG uploads

Use `--canary-schema` with a server that offers the preview tools. It selects the
bundled preview schema for one command. The endpoint and credentials stay the
same. Each submission consumes credits and returns a new generation ID.

```sh
hyper3d --canary-schema edit <generation-id> --instruction "Widen the brim of the hat"
hyper3d --canary-schema edit --model hat.glb --image front.png --instruction "Add a band"
hyper3d --canary-schema edit --model hat.glb --image target.png --image original.png
hyper3d --canary-schema bang --model chair.glb
hyper3d --canary-schema bang --model-upload-id <model-id> --image-upload-id <image-id> --instruction "Separate the legs from the seat" --material PBR
```

Choose one model source per command. Pass an existing generation ID, a local
`--model` file or a saved `--model-upload-id`. Use repeated `--image` options for
local images or repeated `--image-upload-id` options for saved images.

- **Edit** with an instruction reuses the generation's source image. Uploaded
  meshes need one source image. For image-only edits, supply the target image
  first. Uploaded meshes also need the original image second unless you specify
  the region with `--reference-bbox=-1,-1,-1,1,1,1`. Each box uses six normalized
  coordinates (two XYZ corners). Supply 12 comma-separated numbers for two boxes.
- **BANG** automatically splits an uploaded mesh without textures by default.
  Include one to five reference images when specifying an instruction or
  requesting textures. A generation ID reuses its existing images.
- **Generate** recommends `Gen-2.5-Medium` (default), `Gen-2.5-Max`,
  `Gen-2.5-Extreme-Low`, then `Gen-2.5-High` in the preview schema.
  Max includes the extreme-high texture fee.

## Use JSON output

Output is readable text by default. Add `--output json` for scripts:

```sh
hyper3d auth status --output json
hyper3d generate --prompt "a ceramic teapot" --output json
hyper3d status <generation-id> --output json
```

Warnings and errors go to stderr. Successful commands exit with code `0`; errors
exit with code `1`.

## Updates

For a global npm installation:

```sh
hyper3d update --check
hyper3d update
```

`update --check` reports the installed version, the channel's target version, and
whether an update is available. `update` installs it when the target is newer.
Stable versions follow `latest`; beta versions follow `beta`.

An interactive **npm global installation** checks for updates once a day before
model commands and only displays an update notice by default.

Set `HYPER3D_AUTO_UPDATE=1` to opt into automatic installation (which asks you to
rerun your command before submitting the model operation), or
`HYPER3D_UPDATE_CHECK=0` to disable automatic checks and automatic installation.
These switches require the exact values `1` and `0`, respectively. Automatic checks
and installation are also skipped when `CI` is nonempty (including `CI=0`) or stderr
is not a TTY. These settings do not disable manual `hyper3d update` or
`hyper3d update --check`. Network failures leave your command usable.

For pnpm, Yarn, or project-local installations, update with the package manager
that installed the CLI. For one-off runs, specify `@latest`:

```sh
pnpm add --global @hyper3d/cli@latest
yarn global add @hyper3d/cli@latest  # Yarn Classic
npm install --save-dev @hyper3d/cli@latest
npx @hyper3d/cli@latest --help
```

Beta installations continue following beta after a stable release. To switch
channels explicitly, install the desired tag with your package manager:

```sh
# Switch to the stable release, including from beta
npm install --global @hyper3d/cli@latest

# Opt into beta builds
npm install --global @hyper3d/cli@beta
```

`hyper3d update` only installs newer versions. Reinstalling a tag explicitly also
lets you switch to a channel whose current version is older than yours.

## Configuration

The defaults work with the public Hyper3D service. To use another environment:

```sh
hyper3d --base-url https://api.hyper3d.com/api auth status
```

| Setting                | Purpose                                                           | Default                       |
| ---------------------- | ----------------------------------------------------------------- | ----------------------------- |
| `BASE_URL`             | API base URL; `--base-url` takes precedence                       | `https://api.hyper3d.com/api` |
| `HYPER3D_CONFIG_DIR`   | Directory for credentials and update state                        | `~/.hyper3d`                  |
| `HYPER3D_AUTO_UPDATE`  | Set to `1` to install updates automatically before model commands | Disabled                      |
| `HYPER3D_UPDATE_CHECK` | Set to `0` to disable automatic update checks and installation    | Enabled                       |

API URLs require HTTPS except for localhost. Use a nonempty absolute path when
setting `HYPER3D_CONFIG_DIR`.

## Troubleshooting

- **Not signed in or access denied:** run `hyper3d auth login` again. Check that you
  authorized the intended personal or team workspace.
- **Browser does not open:** follow the printed link, or use `--no-browser`.
- **Command not found:** check that your package manager's global bin directory is
  on `PATH`, or use `npx @hyper3d/cli@latest`.
- **Update permission error:** update with the package manager and permissions used
  for the original installation.
- **An interrupted update leaves future checks inactive:** close other CLI
  processes and remove the empty `update.lock` directory inside your configuration
  directory (`~/.hyper3d` by default, or the directory set by `HYPER3D_CONFIG_DIR`),
  then run `hyper3d update`.

## Contributing and support

For development and releases, see [CONTRIBUTING.md](https://github.com/DeemosTech/hyper3d-cli/blob/main/CONTRIBUTING.md) and the
[release guide](https://github.com/DeemosTech/hyper3d-cli/blob/main/docs/releasing.md). Report problems in
[GitHub Issues](https://github.com/DeemosTech/hyper3d-cli/issues).

## Library uploads

`list_upload` lists saved library files, not transient uploads. It accepts
`--kind`, `--tag`, and `--page` and returns `files` and `total`. A saved model's
`upload_id` can be passed to `rigging --model-upload-id <id>`.

```sh
hyper3d list_upload --kind model
hyper3d generate --image ./reference.png
hyper3d rigging --model ./character.glb --bone-template human
```

`animation-catalog` returns animation metadata grouped by category. The server
must expose `rodin_list_animation_catalog`; an older server reports an unavailable
tool.

```sh
hyper3d animation-catalog --output json
hyper3d animation-catalog --category human --output json
```

The result is `{ categories: [{ category, animations: [...] }] }`. Each animation
includes `animation_id`, `category`, `display_name`, `content_description`,
`frames`, `duration_seconds`, and `loop` metadata. Omit `--category` for the full
catalog. Use the exact category name, such as `human`. Unknown categories return an
empty `categories` array. Category and animation ordering is preserved.

Choose using the metadata, then pass only the selected `animation_id` to
`rigging --animation-preset <animation_id>` (rigging consumes credits).
In 0.5.0, `animation-catalog` replaces `animation-presets`. Use permanent IDs from the catalog in place of legacy animation names and paths.

Delete uploaded files on servers that support it:

```sh
hyper3d delete_upload <upload_id> [upload_id...]
```

Deletes 1–100 distinct saved library or temporary upload IDs owned by your
account, including unfinished uploads. Files become unavailable for reuse and
their corresponding quota is released. The response contains
`deleted_upload_ids`; missing, previously deleted and other users’ IDs are
ignored. This does not consume credits. Only pass files you want removed.

### Animation retargeting

Apply one to ten animations to a completed rig. Use its generation ID for
submission and every lookup. Retargeting is available by default and requires no preview flag.

```sh
hyper3d animation-catalog --output json
hyper3d retarget <rigged-generation-id> --animation-preset <animation_id> --format glb
hyper3d poll <rigged-generation-id> --retarget
hyper3d result <rigged-generation-id> --retarget --output json
```

Repeat one input option per clip: `--animation-preset <id>` for catalog clips,
`--animation <path>` for local single-clip FBX files, or
`--animation-upload-id <id>` for existing single-clip FBX uploads.
The default output format is FBX. Each input yields one animation file in
submission order. Retargeting uses no credits and allows one in-flight batch
per model. The response reuses the rigged generation ID. Status, poll and
result with `--retarget` query its latest batch. Download that batch before
submitting another because later batches can overwrite its files.
