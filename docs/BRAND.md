# Infralynx logos

Both full logos use **IPAM • DCIM • CONNECTED**. Choose the file for the surface behind the logo. The sign-in illustration and navigation bar stay dark in both application themes.

| Placement | Dark background | Light background |
| --- | --- | --- |
| Sign-in and stacked logo | [Profile SVG](../public/infralynx-dark.svg) | [Profile SVG](../public/infralynx-light.svg) |
| Sidebar and horizontal logo | [Lowercase SVG](../public/infralynx-type-dark.svg) | [Lowercase SVG](../public/infralynx-type-light.svg) |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../public/infralynx-dark.svg">
  <img src="../public/infralynx-light.svg" width="280" alt="Stacked lynx with Infralynx and IPAM • DCIM • CONNECTED">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../public/infralynx-type-dark.svg">
  <img src="../public/infralynx-type-light.svg" width="280" alt="Lowercase infralynx with pointed ears and IPAM • DCIM • CONNECTED">
</picture>

Below the 992 px navigation breakpoint, the [compact wordmark](../public/wordmark.svg) omits the tagline to keep the letters legible. The [browser tab icon](../public/lynx.svg) uses the head alone. Preserve each file's aspect ratio. Keep the N8E3T4 attribution separate in the footer.

## Rebuild the artwork

Edit [tools/brand.ts](../tools/brand.ts) and run `node tools/brand.ts` from the repository root. Commit the six generated SVG files with the source. The two full layouts draw their tagline from one string and one set of paths. They require no downloaded font or runtime code.

| Role | On light | On dark |
| --- | --- | --- |
| Gunmetal lettering and outlines | `#28333d` | `#eff5fc` |
| Salty Dog blue and tagline | `#234058` | `#91b7da` |
| Crimson eye and LYNX | `#bb193d` | `#ff486a` |

Run `node --test tests/brand.test.ts` to check the exported artwork. See [browser checks](VISUAL.md#current-identity-and-browser-checks) to test the rendered interface.
