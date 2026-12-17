import { ApiError } from "./catalog.ts";
import { policy } from "./request-policy.ts";
export function pagination(
  url: URL,
  size = policy().PAGINATE_COUNT,
  max = policy().MAX_PAGE_SIZE,
) {
  const q = url.searchParams;
  const integer = (name: string, fallback: number) => {
    const value = q.getAll(name).at(-1)?.trim();
    return value &&
      /^\+?\d+$/.test(value) &&
      Number.isSafeInteger(Number(value))
      ? Number(value)
      : fallback;
  };
  const limit = integer("limit", size);
  const start = q.has("start") ? integer("start", -1) : undefined;
  if (start !== undefined) {
    if (start < 0)
      throw new ApiError(400, [
        "Invalid 'start' parameter: must be a non-negative integer.",
      ]);
    if (q.has("offset"))
      throw new ApiError(400, ["'start' and 'offset' are mutually exclusive."]);
    if (q.has("ordering"))
      throw new ApiError(400, [
        "Ordering cannot be specified in conjunction with cursor-based pagination.",
      ]);
  }
  return {
    limit: max ? Math.min(limit || max, max) : limit,
    offset: integer("offset", 0),
    start,
  };
}
export function pageLinks(
  url: URL,
  page: ReturnType<typeof pagination>,
  count: number,
  ids: number[],
) {
  const { limit, offset, start } = page;
  function link(next: number) {
    const result = new URL(url);
    const query = result.searchParams;
    query.set("limit", String(limit));
    if (start !== undefined) query.set("start", String(next));
    else if (next <= 0) query.delete("offset");
    else query.set("offset", String(next));
    query.sort();
    return result.href;
  }
  if (start !== undefined)
    return {
      count: null,
      next:
        limit && ids.length === limit ? link(ids[ids.length - 1] + 1) : null,
      previous: null,
    };
  return {
    count,
    next: limit && offset + limit < count ? link(offset + limit) : null,
    previous: limit && offset > 0 ? link(offset - limit) : null,
  };
}
