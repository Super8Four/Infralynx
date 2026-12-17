import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import { fullFormats } from "ajv-formats/dist/formats.js";
import components from "./schema/components.json" with { type: "json" };
import generated from "./schema/generated_schema.json" with { type: "json" };
import reusable from "./schema/reusable.json" with { type: "json" };
import deviceType from "./schema/devicetype.json" with { type: "json" };
import moduleType from "./schema/moduletype.json" with { type: "json" };
import rackType from "./schema/racktype.json" with { type: "json" };
import moduleBayType from "./schema/modulebaytype.json" with { type: "json" };
import { decodeRecords } from "./yaml.ts";
import { validateDefinition } from "./checks.ts";
import { netboxSchema } from "./netbox.ts";

type Definition = Record<string, unknown>;
const options = {
  schemas: [components, generated, reusable],
  strict: true,
  strictRequired: false, // library conditional schemas reference properties in their parent
  ownProperties: true,
  multipleOfPrecision: 9, // Decimal weights are checked again in validateDefinition
  formats: { date: fullFormats.date },
};
const ajv = new Ajv2020(options);
const nativeValidator = new Ajv2020({
  ...options,
  useDefaults: true,
}).compile<Definition>(netboxSchema);

const validators = {
  "device-types": ajv.compile<Definition>(deviceType),
  "module-types": ajv.compile<Definition>(moduleType),
  "rack-types": ajv.compile<Definition>(rackType),
  "module-bay-types": ajv.compile<Definition>(moduleBayType),
};

export type LibraryKind = keyof typeof validators;

function parse(
  text: string,
  validator: ValidateFunction<Definition>,
  library: boolean,
) {
  return decodeRecords(text).map((record, index) => {
    try {
      if (!validator(record)) {
        const problem = validator.errors?.[0];
        const property = problem?.params.additionalProperty;
        const error = `${problem?.instancePath || "/"} ${problem?.message}`;
        throw new Error(property ? `${error} (${property})` : error);
      }
      validateDefinition(record, library);
      return record;
    } catch (error) {
      throw new Error(
        `Record ${index + 1}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  });
}

export function parseLibrary(
  text: string,
  kind: LibraryKind = "device-types",
): Definition[] {
  if (!Object.hasOwn(validators, kind))
    throw new Error("Unknown library definition kind.");
  return parse(text, validators[kind], true);
}

export function parseDeviceTypeImport(text: string): Definition[] {
  return parse(text, nativeValidator, false);
}
