import { isIPv4 } from "node:net";
import { hostname } from "node:os";

// Used both by the operator's packaging client and by the Pi host adapters.
// Only validated shell-safe literals may enter the remote command string.
export function expectedHost() {
  const value = process.env.INFRALYNX_HOST;
  if (!value || !/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(value))
    throw Error("Set INFRALYNX_HOST to the exact target hostname.");
  return value;
}

export function requirePi() {
  if (
    hostname() !== expectedHost() ||
    process.arch !== "arm64" ||
    process.platform !== "linux"
  )
    throw Error("Expected the configured Linux ARM64 host.");
}

export function lanAddress() {
  const value = process.env.INFRALYNX_LAN ?? "127.0.0.1";
  const [a, b] = value.split(".").map(Number);
  if (
    !isIPv4(value) ||
    !(
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    )
  )
    throw Error(
      "INFRALYNX_LAN must be a private, shared or loopback IPv4 address.",
    );
  return value;
}

export function nodeName(required = false) {
  const value = process.env.INFRALYNX_NODE ?? (required ? "" : "localhost");
  if (!/^[a-z0-9](?:[a-z0-9.-]{0,61}[a-z0-9])?$/.test(value))
    throw Error(
      "Set INFRALYNX_NODE to the local image node's Kubernetes hostname label.",
    );
  return value;
}
