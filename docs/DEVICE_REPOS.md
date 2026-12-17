# Exchange device type repositories

Use the TypeScript tool from a source checkout with Node 24 and the project's locked dependencies installed. It handles **device type definitions, component templates and elevation images**. It never creates live devices, pulls a database dump, runs migrations or publishes a repository.

## Use Settings → Device library

For a public GitHub repository, enter the owner and repository name and a revision. Prefer a pinned commit. Review and confirm the operation. The server streams the archive from GitHub, checks YAML and supported images, and activates the catalog in a PostgreSQL transaction. A failed import preserves the previous catalog. A successful refresh replaces that repository's files. Retain an archive before changing versions. The default library is available separately for offline YAML previews.

Search the catalog, review a definition and its images, run the dry run, then explicitly confirm creation of the selected device type in the current inventory. Catalog updates alone do not create installed devices or populate the active inventory. The backup button streams a gzip-compressed tar of the selected catalog with definitions and images. It excludes deployed devices, credentials and deployment settings.

Catalogs are shared by all signed-in accounts, including read-only access to downloads. Only operators can initiate a sync. Use only repositories suitable for that audience. A job's progress is local to the running server process. A restarted app retains committed catalogs. Allow room for database files, write-ahead logs, and old versions during refresh. The aggregate payload budget is 1,450 MiB. The transfer limit per file is 16 MiB and definitions must fit in 2 MiB.

## Load a pinned local repository into K3s

For a private checkout, verify its contents before import. From the checkout, archive one root directory with the two supported trees. Use the actual revision, owner and verified file counts. On the approved management host, run the second command after transferring the archive privately. This example uses the pinned public library and its original files.

~~~sh
git archive --format=tar --prefix=library/ -o ../types.tar bdb50c3783d392308ebba5384b179e4ec15dc523 device-types elevation-images
sudo -v
sudo -n k3s kubectl -n infralynx-test exec -i deployment/infralynx -- node --max-old-space-size=230 dist/library/load.js netbox-community/devicetype-library bdb50c3783d392308ebba5384b179e4ec15dc523 17758 3131 < ../types.tar
~~~

Use raw tar with this loader. A repository backup downloaded from the UI first needs gzip decompression. The loader verifies the expected counts before committing. Use the authenticated `/api/library/repositories/` endpoint to check the saved catalog. The CLI below also offers a separate NDJSON stream for custom tooling.

## Import a local checkout

A private checkout works offline. Keep it on local storage and finish any Git LFS downloads first. The scanner reads the working tree, including uncommitted device definitions. Use a stable checkout and check that the files are appropriate to share.

```sh
node tools/device-repo.ts check ../my-device-library
node tools/device-repo.ts import ../my-device-library ../prepared-library
```

`check` validates the selected files without writing. `import` produces a new directory with the accepted files and an `index.json`. The parent directory must exist. Choose a destination outside the source that does not exist yet. A staging directory is renamed into place after validation. Existing data is never merged or replaced.

For a public GitHub repository only, the explicit `--github` option makes a temporary anonymous shallow clone of its default branch. Supply a literal owner and repository name. URLs, credentials, branch specifications and `.git` suffixes are rejected.

```sh
node tools/device-repo.ts import --github netbox-community/devicetype-library ../prepared-library
```

This option uses the local Git executable, permits HTTPS only, disables redirects and interactive credential prompts, and skips submodules. It needs enough free space for both the clone and prepared directory. The scan limits below apply after download. For reproducible results, select a commit in an existing local checkout and use the first command pair.

## Directory layout and image matching

```text
device-types/
  3Com/
    4500-26-Port.yaml
elevation-images/
  3Com/
    3com-4500-26-port.front.png
    3com-4500-26-port.rear.png
index.json
```

Each `.yaml` or `.yml` file must contain one valid device-library definition. The vendor directory and the **slug inside the YAML** identify the two possible image files. A device's YAML filename can differ from its slug. The scanner matches case-insensitively and uses the spelling from the definition and its directory when it writes the corresponding image paths.

PNG, JPEG and WebP files are checked for recognizable container signatures. Filenames with misleading supported extensions receive a corrected extension without changing the bytes. The tool does not decode or resample pixels. Missing declared images, matches without a true YAML flag, and unlinked images have separate counts in the summary. Unlinked files stay in the output for review. The tool never guesses which device an unrelated filename belongs to. It preserves the YAML flags and contents.

The generated index has `version: 1`, `devices` and `summary`. Each device has `path`, `manufacturer`, `model` and `slug`, plus optional `front` and `rear` paths. Paths use forward slashes relative to the library root. Any existing index in the input is ignored. Other repository files, Git metadata, module types, rack types and live inventory are excluded. Review source licensing and retain applicable notices separately before sharing.

## Export selected types from Infralynx

1. Sign in with read access. Save the plain YAML from `GET /api/dcim/device-types/{id}/export/` for each selected type into a new directory such as `../downloaded-types`. The browser's downloaded filenames are accepted. Each response includes its component templates.
2. Supply any original image files separately in `../downloaded-types/elevation-images/<manufacturer>/<slug>.front.png` and the equivalent rear path. YAML alone contains no image bytes. The flat-input converter uses the YAML manufacturer name as the vendor folder.
3. Run the converter and check its output.

```sh
node tools/device-repo.ts export ../downloaded-types ../outgoing-library
node tools/device-repo.ts check ../outgoing-library
```

The converter writes flat downloads as `device-types/<manufacturer>/<slug>.yaml`. It also accepts an existing repository tree, which takes precedence over loose YAML files. If the manufacturer cannot serve as a portable directory name, organize definitions under a safe vendor folder in the repository layout instead.

Review the files and counts before adding them to an existing repository. The converter validates the strict device-library schema. The API exporter omits default `enabled: true` on module bays and device bays. Explicit `enabled: false` remains visible in native exports and is incompatible with the strict library schema. Resolve such differences intentionally before sharing. No branch, commit or push is created.

## Stream a validated checkout

```sh
node tools/device-repo.ts stream .upstream/devicetype-library
```

Run this command as the producer of a **binary-safe pipe**, with its standard output connected to an authorized receiver. Avoid printing the stream to a terminal. In a POSIX shell, a private intermediate file is also possible.

```sh
umask 077
stream=$(mktemp)
node tools/device-repo.ts stream ../my-device-library > "$stream"
```

The sender preflights every file, then verifies its SHA-256 digest again before sending. It writes UTF-8 newline-delimited JSON with exactly two properties per line. Each `path` is a validated relative filename and `content` is standard base64 of the original file bytes. YAML rows precede all image rows, including unlinked images. No index, summary or end marker appears on stdout. Diagnostics and final counts go to stderr. Backpressure limits the number of pending writes.

Use an unmodified byte stream. Do not allocate a pseudo-terminal, merge stderr into stdout or run the data through a shell that transcodes text. Base64 offers no confidentiality. Protect the pipe and any temporary output as carefully as the original library. Check both process exit statuses and expected row counts before accepting the result. A receiver should stage data and discard incomplete transfers.

## Validation and test coverage

Only regular files one vendor directory deep are accepted for transfer. Symbolic links, directory junctions, multiply linked files, ambiguous relative paths, duplicate device identities, duplicate faces and case-insensitive output collisions are rejected. The scanner limits a definition to 2.5 MiB, an image to 16 MiB, and selected inputs to 60,000 files and 3 GiB in total. Allow up to 24 MiB per NDJSON line and additional disk space for base64 expansion.

Run `node --test tests/device-repo.test.ts` for import, export, stream ordering, image association, file integrity and path-validation tests. Link fixtures require a filesystem that permits creating links.

The local checkout of revision `bdb50c3783d392308ebba5384b179e4ec15dc523` produced these offline results.

| Check | Result |
| --- | ---: |
| Device type YAML files validated | 17,758 |
| Elevation images read and streamed | 3,131 |
| Matched / unmatched images | 2,903 / 228 |
| Declared but missing images | 2 |
| Matches without a true YAML flag | 103 |
| Corrected image extensions | 40 |
| Decoded bytes verified by a separate stream reader | 1,124,533,419 |
| Device type round trips with identical second exports | 17,758 |
| Component templates preserved across those round trips | 189,626 |

The stream reader checked record shape, unique paths, image signatures, file ordering and decoded byte totals. The round-trip check loaded **one definition at a time** into a fresh in-memory inventory, exported it, revalidated the strict schema, reimported into another empty inventory and compared exports and component counts. It did not load the full collection into a shared database, test conflicts with pre-existing inventory, measure production capacity, or fetch a remote GitHub repository. Reserve storage for catalog files, database indexes and transaction logs before a bulk import.

## ARM64 evaluation

The separate live alpha.8 loader verified the full pinned tar archive in the test PostgreSQL catalog. It committed 17,758 type definitions and 3,131 images, including 2,903 assigned to definitions. A branch test imported one definition into active inventory and fetched its front image. The application never instantiated all types as live devices. See the [test report](../TEST_REPORT.md).
