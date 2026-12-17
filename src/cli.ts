#!/usr/bin/env node
import { writeFileSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { generateSecretKey } from "./secret-key.ts";
import { version } from "./version.ts";

const general = "usage: infralynx [-h] {version,setup,secret-key} ...";
const tutorial =
  general +
  "\n\nInfralynx command line interface.\n\n  version     Print the installed Infralynx package version.\n  setup       Create a private Node configuration directory.\n  secret-key  Generate a new 50-character SECRET_KEY value.\n  migrate     Apply the PostgreSQL migrations.\n  runserver   Start the configured HTTP service.";
const help = (arg: string) => arg === "--help" || arg === "-h";
function error(message: string) {
  console.error(general + "\ninfralynx: error: " + message);
  return 2;
}
function setup(target: string) {
  if (!isAbsolute(target))
    return error("--target must be an absolute path (got '" + target + "')");
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const file = join(target, ".env");
  const token = () => randomBytes(32).toString("hex");
  const contents = [
    "ADMIN_USERNAME=admin",
    "ADMIN_PASSWORD=" + token(),
    "API_TOKEN=" + token(),
    "READ_TOKEN=" + token(),
    "PUBLIC_URL=http://127.0.0.1:3000",
    "HOST=127.0.0.1",
    "PORT=3000",
    "PGDATABASE=infralynx",
    "PGUSER=infralynx",
    "PGHOST=127.0.0.1",
    "REDIS_HOST=127.0.0.1",
    "COOKIE_SECURE=false",
    "",
  ].join("\n");
  try {
    writeFileSync(file, contents, { mode: 0o600, flag: "wx" });
    console.log("Wrote " + file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    console.log("Skipping existing " + file);
  }
  return 0;
}
async function main(args: string[]) {
  const [first, ...rest] = args;
  const command = first === "--version" ? "version" : first;
  if (!command || help(command) || command === "help") {
    console.log(tutorial);
    return 0;
  }
  if (
    !["version", "secret-key", "setup", "migrate", "runserver"].includes(
      command,
    )
  )
    return error("unknown command '" + command + "'");
  if (help(rest[0])) {
    const descriptions: Record<string, string> = {
      "secret-key": "Generate a new 50-character SECRET_KEY value.",
      version: "Print the installed Infralynx package version.",
      setup: "Create the local configuration files for an Infralynx instance.",
      migrate: "Apply database migrations.",
      runserver: "Start the HTTP server.",
    };
    console.log(
      "usage: infralynx " +
        command +
        " [-h]" +
        (command === "setup" ? " [--target TARGET]" : "") +
        "\n\n" +
        descriptions[command] +
        "\n\noptions:\n  -h, --help  show this help message and exit",
    );
    return 0;
  }
  if (command === "setup" && rest.length === 2 && rest[0] === "--target")
    return setup(rest[1]);
  if (rest.length) return error("unrecognized arguments: " + rest.join(" "));
  if (command === "version") console.log(version);
  if (command === "secret-key") console.log(generateSecretKey());
  if (command === "setup") return setup("/opt/infralynx");
  if (command === "migrate") await import("./migrate.ts");
  if (command === "runserver") await import("./main.ts");
  return 0;
}
process.exitCode = await main(process.argv.slice(2));
