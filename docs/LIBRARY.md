# Device type library

## Select a model

Sign in as an operator. From **Devices → Device Types → Import** choose **Device Type Library**. Search for a manufacturer, model or slug such as `PDUMVR30HVNETLX`. Select a result to populate the direct import editor. Review the YAML, choose **Dry Run**, and use **Submit** only when you want to persist the definition. The search and preview do not commit inventory changes. An import with an existing key may fail validation.

The index covers device, module, rack and module bay definitions. Its compressed data is separate from browser assets. The authenticated API reads local files and never makes a request to an arbitrary user URL. Use [the pinned library](https://github.com/netbox-community/devicetype-library/tree/bdb50c3783d392308ebba5384b179e4ec15dc523) and `pnpm library` to rebuild. The bundle includes YAML definitions under CC0. It omits image binaries.

## Validate an import

Use Node 24 with the locked project dependencies. This example reads a file offline and prints each accepted manufacturer and model. The file path is supplied as an argument.

```sh
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {parseLibrary} from './src/library/index.ts'; for (const row of parseLibrary(readFileSync(process.argv[1], 'utf8'))) console.log(row.manufacturer, row.model)" src/library/fixtures/eaton.yaml
```

The compiled entry point is `dist/library/index.js`. A YAML map, a sequence of maps, or multiple documents separated by `---` produce an array of records. An invalid record throws before the caller receives any records. A typical library file has these fields.

```yaml
manufacturer: Example
model: X
slug: example-x
u_height: 0.5
is_full_depth: false
interfaces:
  - name: eth0
    type: 1000base-t
    mgmt_only: true
```

- `parseLibrary(text)` validates against the pinned community device schema. Use `parseLibrary(text, "module-types")`, `"rack-types"` or `"module-bay-types"` for the corresponding directories. Each invocation takes one kind.
- `parseDeviceTypeImport(text)` validates device types with NetBox form fields and defaults. These include cooling, interface channels, nullable exported fields, enabled bays and one-based default port positions. It also accepts the library device schema. Omitted height defaults to 1U and full depth defaults to true.
- Both preserve named relationships for database resolution. The parser checks component names, power and cooling references, interface constraints and unique, bounded front and rear port mappings. It does not touch files, the network, credentials or databases. Manufacturer, platform, owner and module bay type lookups, write permissions, transaction handling and image loading are outside the parser. Boolean elevation image fields describe availability only.

## Reproduce the evidence

```sh
node --test tests/library.test.ts
git clone https://github.com/netbox-community/devicetype-library.git .upstream/devicetype-library
git -C .upstream/devicetype-library checkout --detach bdb50c3783d392308ebba5384b179e4ec15dc523
node tools/corpus.ts .upstream/devicetype-library
```

Skip the clone and checkout when the pinned reference checkout already exists. The corpus command reads every .yaml and .yml file in the four directories, reports rejected paths and exits nonzero on rejection. For each device type it also checks that the NetBox parser retains every value returned by the library parser.

| Directory | Files accepted | Files rejected | Distinct manufacturer strings |
|---|---:|---:|---:|
| device-types | 17,758 | 0 | 502 |
| module-types | 2,132 | 0 | 104 |
| module-bay-types | 6 | 0 | 2 |
| rack-types | 155 | 0 | 25 |

The 2026-12-15 offline run on Windows with Node 24.24.0 passed all 11 test cases and all 20,051 files. The first corpus run rejected 13 files because the YAML 1.2 resolver converted plain values such as 08 and 02351930 to numbers. The parser restores leading zeros on identifiers that PyYAML treats as strings. Tests cover both examples.

The community [JSON schemas](https://github.com/netbox-community/devicetype-library/tree/bdb50c3783d392308ebba5384b179e4ec15dc523/schema) and [Eaton fixture](https://github.com/netbox-community/devicetype-library/blob/bdb50c3783d392308ebba5384b179e4ec15dc523/device-types/Eaton/Tripp-Lite-PDUMVR30HVNETLX.yaml) are copied under CC0 1.0. See `src/library/schema/LICENSE.txt`. The NetBox test fixture extracts the YAML in [DeviceTypeTestCase.test_import_objects](https://github.com/netbox-community/netbox/blob/7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e/netbox/dcim/tests/test_views.py#L1011-L1141) under Apache 2.0. The tests assert the relevant values, defaults and all 13 related collections in memory. Database side effects and native server responses require separate cluster tests.

## Boundaries

The decoder rejects input over 2.5 MiB, excessive nesting, duplicate keys, aliases, merge keys, unsupported tags, prototype-related keys, NUL characters, invalid surrogate sequences, nonfinite numbers and numbers outside the safe range. Quote ambiguous identifiers. YAML scalar handling uses the core schema with selected PyYAML conversions, including leading zeros and yes/no or on/off values. Complete PyYAML implicit type resolution and every form coercion have not been reproduced. Error messages include the record number and field or schema path when available. The library checks validate import data. Repository submission policies such as file naming, image references, power-source documentation and repository-wide slug uniqueness require separate checks.
