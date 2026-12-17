import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Keep one immutable policy for the lifetime of an HTTP operation. A settings
 * edit becomes visible on the next request. Concurrent transactions cannot
 * see half an update or mutate global environment variables. Import validators
 * invoked outside HTTP retain their documented standalone defaults.
 */
export interface InventoryPolicy {
  readonly PAGINATE_COUNT: number;
  readonly MAX_PAGE_SIZE: number;
  readonly ENFORCE_GLOBAL_UNIQUE: boolean;
}
const policies = new AsyncLocalStorage<Readonly<InventoryPolicy>>();
export function withPolicy<T>(values: InventoryPolicy, run: () => T): T {
  const { PAGINATE_COUNT, MAX_PAGE_SIZE, ENFORCE_GLOBAL_UNIQUE } = values;
  return policies.run(
    Object.freeze({ PAGINATE_COUNT, MAX_PAGE_SIZE, ENFORCE_GLOBAL_UNIQUE }),
    run,
  );
}
export function policy(): InventoryPolicy {
  return (
    policies.getStore() ?? {
      PAGINATE_COUNT: 50,
      MAX_PAGE_SIZE: 1000,
      ENFORCE_GLOBAL_UNIQUE: process.env.ENFORCE_GLOBAL_UNIQUE === "true",
    }
  );
}
