# Inventory branches

Branching is built into the TypeScript application. It starts enabled. Open **Branches** in the sidebar. Use **Settings → Branching** to turn it off or change the maximum depth from 1 to 12. The default depth limit is 6. Only operators can use the feature. Disabling it preserves existing branches and prevents requests using an old selection from falling back to main.

1. Create a named branch from main or choose a ready branch as its parent. The vertical graph shows recent changes first. Follow each lane from a branch label to its author and timestamp. Select a branch to inspect its changes. Changes inherited from the parent are included in the child’s merge directly to main. The parent stays unchanged. Select it to work on its inventory in this tab. Confirm the banner before editing. Other tabs have their own selection.
2. Add, edit or remove inventory as usual. Search, availability, topology, device library import and export use the selected branch. The bundled library itself is shared and read-only. Settings, users and the main change log are global.
3. Open **Branches** to inspect differences. **Sync** previews incoming changes from main. **Merge** previews which branch edits would apply to main. Review the preview before confirming. If a field changed incompatibly on both sides, resolve that field in the branch and preview again.
4. After merging, **Revert** previews an inverse change against the current main inventory. A successful revert reopens the branch. Use **Return to main** to clear the selection.
5. Delete only an unwanted branch. Deletion permanently discards its snapshots and the ability to revert its merge from this screen. Merged inventory stays in main.

![Example branch history](evidence/alpha-8-arm64/desktop-dark-branches-target.png)

## REST calls

Use the [API guide](API.md) for authentication. Set `BRANCHING_ENABLED` through `PATCH /api/settings/`. Send control requests without a branch header.

| Request | Result |
| --- | --- |
| `GET /api/plugins/branching/branches/` | List branches and their eight-character selection keys. |
| `POST /api/plugins/branching/branches/` | Supply a name and optional description. Pass an optional numeric parent_id to fork a ready branch. The response includes a numeric ID and a separate `schema_id`. |
| `GET /api/plugins/branching/branches/{id}/` | Inspect the status, owner and timestamps. |
| `GET /api/plugins/branching/branches/{id}/diff/` | Review base, main and proposed values, changed fields and conflicts. |
| `POST /api/plugins/branching/branches/{id}/sync/` | Preview or apply incoming changes. |
| `POST /api/plugins/branching/branches/{id}/merge/` | Preview or apply changes to main. |
| `POST /api/plugins/branching/branches/{id}/revert/` | Preview or undo a previous merge. |
| `DELETE /api/plugins/branching/branches/{id}/` | Permanently discard a branch. |

For the three operations send `{"commit":false}` for preview. Send `{"commit":true}` to apply a fresh calculation against current state. HTTP 409 signals a conflicting commit. There is no preview revision lock. If other writers may be active, coordinate the operation and review its returned changes.

On inventory requests send `X-Infralynx-Branch` with the returned `schema_id`. Omit it to use main. The server also accepts the [reference header](https://netboxlabs.com/docs/branching/rest-api/) for compatible clients. Supplying both headers fails. Use a separate client for main to reduce accidental edits.

## Scope

The [branching project](https://github.com/netboxlabs/netbox-branching) informed these workflows. This implementation stores JSON snapshots of the catalog in PostgreSQL. Each branch costs roughly two inventory copies plus undo data. Changes to distinct top-level fields can merge automatically. A nested object or array is one field. Shared ID allocation can leave gaps. Operations run synchronously under the inventory lock. Archiving, scheduled operations, a branch-specific audit timeline, the full upstream plugin API and support for third-party models remain outside this implementation.
