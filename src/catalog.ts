import raw from "./catalog.json" with { type: "json" };
export type Data = Record<string, unknown>;
export interface Field {
  type: string;
  required?: boolean;
  readOnly?: boolean;
  nullable?: boolean;
  default?: unknown;
  relation?: string;
  choices?: { value: string | number; label: string }[];
  choiceObject?: boolean;
  allowBlank?: boolean;
  format?: string;
  pattern?: string;
  maximum?: number;
  minimum?: number;
  exclusiveMaximum?: boolean;
  exclusiveMinimum?: boolean;
  maxLength?: number;
  minLength?: number;
  itemType?: string;
  output?: string;
}
export interface Resource {
  path: string;
  model: string;
  name: string;
  fields: Record<string, Field>;
  brief: string[];
  operations: Record<string, string>;
}
export const catalog = raw as unknown as Resource[];
export const resources = new Map(catalog.map((r) => [r.path, r]));
export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(JSON.stringify(body));
    this.status = status;
    this.body = body;
  }
}
export function invalid(field: string, message: string): never {
  throw new ApiError(400, { [field]: [message] });
}
export function resource(path: string): Resource {
  const result = resources.get(path);
  if (!result) throw new ApiError(404, { detail: "Not found." });
  return result;
}
export function object(value: unknown): value is Data {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function positiveId(value: unknown): number {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < 1
  )
    invalid("id", "A valid integer is required.");
  return Number(value);
}
