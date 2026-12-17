/** Browser contract for the catalog and collection endpoints. */
export interface User {
  username: string;
  write: boolean;
}
export type Data = Record<string, unknown>;
export type Row = Data & { id: number };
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
}
export interface ListResult {
  count: number;
  results: Row[];
  next: string | null;
  previous: string | null;
}
export type Control =
  HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export interface LibraryImport {
  count: number;
  dry_run: boolean;
  results: {
    id: number;
    manufacturer: string;
    model: string;
    slug: string | null;
    components: number;
  }[];
}
