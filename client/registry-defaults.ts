type RegistrySuggestion = {
  rir: string;
  description: string;
} & (
  | { kind: "aggregate"; prefix: string }
  | {
      kind: "asn-range";
      name: string;
      slug: string;
      start: number;
      end: number;
    }
);

// These are optional form values. Resolve the authority by slug against the
// current inventory and let the operator review the form before submitting it.
export const registrySuggestions = [
  {
    kind: "aggregate",
    prefix: "10.0.0.0/8",
    rir: "rfc-1918",
    description: "Private-use IPv4",
  },
  {
    kind: "aggregate",
    prefix: "172.16.0.0/12",
    rir: "rfc-1918",
    description: "Private-use IPv4",
  },
  {
    kind: "aggregate",
    prefix: "192.168.0.0/16",
    rir: "rfc-1918",
    description: "Private-use IPv4",
  },
  {
    kind: "aggregate",
    prefix: "fc00::/7",
    rir: "rfc-4193",
    description: "Unique local IPv6",
  },
  {
    kind: "aggregate",
    prefix: "100.64.0.0/10",
    rir: "rfc-6598",
    description: "Shared address space for carrier-grade NAT",
  },
  {
    kind: "asn-range",
    name: "Private 16-bit ASNs",
    slug: "private-16-bit-asns",
    start: 64512,
    end: 65534,
    rir: "rfc-6996",
    description: "Private-use 16-bit autonomous system numbers",
  },
  {
    kind: "asn-range",
    name: "Private 32-bit ASNs",
    slug: "private-32-bit-asns",
    start: 4200000000,
    end: 4294967294,
    rir: "rfc-6996",
    description: "Private-use 32-bit autonomous system numbers",
  },
] as const satisfies readonly RegistrySuggestion[];
