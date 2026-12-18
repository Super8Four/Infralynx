# Decisions
- Use the release tagged v4.7.7 and preserve the visual design as specifically directed.
- Keep reference repositories isolated. Exclude them from packaging.
- Use isolated cluster services only. Offline source analysis, compilation and pure unit checks can use the workspace.
Owner approved infralynx-test and direct ARM64 import to the configured Pi with public upstream base images. No public ingress. Kubeconfig remains on Pi.

- Subsequent owner direction supersedes the initial visual parity goal. Use Infralynx, the [lynx profile and lowercase wordmark](docs/BRAND.md), a dark default, Salty Dog blue, crimson and gunmetal. Keep upstream names only in attribution, compatibility references and historical comparisons.
- Use strict TypeScript for authored executable application and deployment logic. Browser code compiles separately. The optional upstream reference runs independently and is excluded from the application image.
- Test on private HTTP using temporary access to the approved LAN. The app remains a ClusterIP service.

## 2026-12-15 - Registry ownership and release history

Persist the installation marker separately from each registry row so a restart preserves edits and deletions. Use ordinary IPAM records for local additions and seven optional suggestions for range entry. Keep the previous project at [its archived revision](https://github.com/Super8Four/Infralynx/tree/287d653e57a2edbef7706c13d9db8e2a9ba400e9). The TypeScript alpha uses a separate database.
