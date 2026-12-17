import { database } from "../database.ts";
import { getSettings } from "../settings.ts";
import { repoName, repoRevision, synchronize, type Job } from "./store.ts";

// Accept only an explicitly sized archive. A truncated transport cannot replace
// the previous catalog. The CLI has no inventory writes or live-device import.
const [name, revision, types, photos] = process.argv.slice(2);
const expected: [number, number] = [Number(types), Number(photos)];
if (
  !expected.every((n) => Number.isSafeInteger(n) && n >= 0) ||
  !expected[0] ||
  process.stdin.isTTY
)
  throw Error(
    "Pipe a tar with a single root directory and specify owner/repo revision type-count image-count.",
  );
const job: Job = {
  name: repoName(name),
  status: "loading",
  definitions: 0,
  images: 0,
};
const pool = database();
try {
  if ((await getSettings(pool)).MAINTENANCE_MODE)
    throw Error("Maintenance mode.");
  await synchronize(pool, job, repoRevision(revision), process.stdin, expected);
  console.log("Verified library import", job);
} finally {
  await pool.end();
}
