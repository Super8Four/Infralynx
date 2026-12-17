# REST differential checks

Run the harness from the project root **inside an isolated test environment** with Node 24. It has no package dependencies. Use separate synthetic instances, an empty or identically seeded database on each side, separate caches and equivalent disposable users. Disable external notifications, outbound webhooks and real integrations. Never point this at production. This comparison does not run either application.

The source is NetBox Community 4.7.7 at 7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e. Establish the version and fixture state independently before interpreting results. The comparison reports differences in the status response without assuming the target has Python.

Provide BASE_TOKEN and TARGET_TOKEN through the pod's secret references. Each value can include an explicit Token or Bearer authorization scheme. A bare value uses Bearer. Give each identity authenticated read access and only the manufacturer write permissions needed for the opt-in cycle. Use HTTPS across trust boundaries. The following names are examples for a private test namespace.

~~~sh
node tools/differential.ts --self-test
export BASE_URL=http://reference:8000
export TARGET_URL=http://infralynx:3000
ALLOW_TEST_WRITES=false node tools/differential.ts
ALLOW_TEST_WRITES=true node tools/differential.ts
~~~

The offline self-test checks the identity guard, field comparison and limited normalization. The two live commands have different scopes.

- The default sends paired GET requests for the root, DCIM namespace, status, anonymous and authenticated identity, sites, device types, prefixes, invalid cursor combinations and a randomized empty manufacturer filter. A read can update token usage and audit state.
- Only the literal value true enables writes. Both services must return empty results for the randomly generated slug before the tool creates one manufacturer per side. It requires successful create responses with a positive numeric ID, exact slug and exact name. It reads the record, patches its description, checks filtered readback and rechecks ownership before deleting each fixture independently. The script never bulk deletes. It checks for a 404 after both deletes.
- Keep the test namespace disposable. Deletion can leave allocated sequence values, logs, cache data and job history. If interrupted or a cleanup state is pending, unknown or unconfirmed, examine the recorded random slug in the isolated namespace. A missing or malformed response cannot prove that no write occurred. Destroy or reset only the dedicated fixture environment under its owner's authorization.

The process prints one JSON object. Array positions are always reference then target. Each case gives status codes, single-request elapsed milliseconds, decoded body byte counts and up to eight differing response paths plus any failed status or body checks. It omits credentials and body values. An HTTP status of zero denotes a request, parsing or execution failure, including blocked cleanup. Redirects are never followed.

The exact flag compares status, JSON structure or text, media type, API-Version and Location. Whitespace, JSON object member order and Content-Type parameters are outside that flag. The matched count allows only substitution of the configured URL prefix, the new fixture ID and its two manufacturer links, and valid timestamps for that fixture within the run window with one minute of clock tolerance. Timestamp timezone suffixes still have to match. IDs and timestamps on other records retain their original values. Each case must also satisfy its explicit status and any state checks. No timing or size differences are suppressed in the per-case measurements. They are observations from one run and cannot establish performance equivalence.

Exit code 0 means all selected comparisons matched within the stated scope. Code 1 signals a discrepancy. Code 2 signals an environment, request, response parsing or cleanup failure. A total of zero indicates no live comparison ran. This is a bounded REST characterization. It excludes visual, CLI, worker, database, migration and plugin comparisons. No outcome automatically updates the parity matrix.

