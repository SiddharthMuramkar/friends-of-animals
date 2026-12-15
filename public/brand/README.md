# Friends of Animals logo assets

The FOA logo is a **registered mark**. Use these files as they are. Don't recolour, re-font, crop, stretch or rearrange them. Scale them only. The derivations in this folder follow the uses FOA approved in [#17](https://github.com/SiddharthMuramkar/friends-of-animals/issues/17) (see [Uses FOA approved](#uses-foa-approved)).

## Files

| File | Size | Use |
|------|------|-----|
| `foa-logo.svg` | vector, 294.23 × 169.62 viewBox | **The master.** Modernized rounded-tile vector logo for light surfaces: site header, certificates, print. Every other logo file is generated from it. |
| `foa-logo-dark.svg` | vector, transparent | Full-colour dark-mode logo: keeps the RGB tiles and white letters, with `#FFFFFF` wordmark for dark UI surfaces. The site header and footer use it in dark mode. |
| `foa-logo-256.png` | 256 × 148 | Logo on white, for places that need a PNG (emails, documents, third-party profiles). |
| `foa-logo-512.png` | 512 × 295 | Logo on white. |
| `foa-logo-1024.png` | 1024 × 590 | Logo on white. |
| `foa-logo-2048.png` | 2048 × 1181 | Logo on white, for print and large displays. |
| `foa-logo-white.svg` | vector, transparent | Flat all-white knockout logo for dark photos and monochrome dark surfaces. The letters and paw are cut out so the background shows through. |
| `foa-logo-black.svg` | vector, transparent | Flat all-black knockout logo with the letters and paw cut out. Suggested use: one-colour printing. |
| `foa-logo-watermark.png` | 1024 × 590, transparent | Full-colour watermark for stamping onto artwork photos (`StampSettings.logoAssetId`). Use it on light or mid-tone areas, because the wordmark is black. |
| `foa-logo-watermark-white.png` | 1024 × 590, transparent | All-white watermark for dark photos. |
| `foa-logo-watermark-black.png` | 1024 × 590, transparent | All-black watermark. Suggested use: very light photos. |
| `favicon.svg` | vector, 64 × 64 viewBox | Scalable browser tab icon: warm-obsidian beveled squircle with three equal-height rounded vertical bars in FOA's Red, Green, and Blue brand colours. |
| `favicon.ico` | 16, 24, 32, 48 px | Multi-size raster browser tab icon fallback with optically tuned 16 px and 24 px frames. A copy sits at `/favicon.ico`. |
| `apple-touch-icon.png` | 180 × 180 | Opaque iOS / iPadOS home-screen icon: full-bleed dark ground with the recessed inner squircle and three FOA RGB bars centred inside iOS's native squircle mask. |
| `foa-social-1200x630.png` | 1200 × 630 | Open Graph / Twitter preview image (`og:image`), the full logo. |
| `foa-logo-source.png` | 368 × 219 | The original screenshot that the master was traced from. Kept for reference. Don't use it on the site. |

## Colours

Anchored on the official brand hexes sampled from the source:

| Element | Anchor Hex | Gradient Range (Top → Bottom) |
|---------|------------|-------------------------------|
| F tile (red) | `#C92827` | `#DC3534` → `#C92827` → `#B11E1D` |
| O tile (green) | `#07AC06` | `#1DC21C` → `#07AC06` → `#059104` |
| A tile (blue) | `#2B41F0` | `#445AFF` → `#2B41F0` → `#1F32D1` |
| Letters, ring and paw | `#FFFFFF` | flat `#FFFFFF` |
| Wordmark (light / dark) | `#000000` / `#FFFFFF` | flat `#000000` (light), flat `#FFFFFF` (`foa-logo-dark.svg`) |

Single-colour knockout versions (`foa-logo-white.svg`, `foa-logo-black.svg`, and their watermarks) use flat `#FFFFFF` or `#000000` fills only—no gradients or sheen—with the letters, ring and paw cut out.

## How the master was made

The only source is a 368 × 219 screenshot (`foa-logo-source.png`). The 5 px dark strip on its left is screenshot chrome and was cropped away. Each part was traced as the simplest exact shape that fits the source's sub-pixel edges, then modernized cleanly while preserving the registered mark:

- **Tiles:** three equal rounded rectangles (`93.54 × 139.57`, `rx="14" ry="14"`), aligned at `y = 0` with `6.805`-unit gaps across the `294.23`-unit width. Subtle vertical gradients anchored on the official hexes plus a delicate top-lit inset rim (`#tile-sheen`) give soft modern depth without altering the mark's identity.
- **Letters (`F`, `O`, `A`):** straight-edged polygons for `F` and `A` (shifted −1.30 and +1.30 to stay optically centred inside the widened tile gaps), two superellipses for `O`, and the traced paw-in-cupped-hands emblem inside `O`.
- **Wordmark:** Helvetica letterforms (outlines from URW Nimbus Sans, a Helvetica clone), fitted to the source for position, width and weight, with shared cap height (21.37) and x-height (13.82).

FOA has no original artwork file (AI, CDR, EPS or PDF) and doesn't know the wordmark's font (#17), so this trace is the master. If an original turns up, replace `foa-logo.svg` with an export of it and regenerate the rest.

## Regenerating

Every generated PNG, ICO, dark-mode SVG, single-colour SVG, and tab/app icon is generated from `foa-logo.svg` and `scripts/brand-logo.ts`:

```bash
pnpm brand:assets      # scripts/brand-assets.ts, renders with resvg
```

The derivations live in `scripts/brand-logo.ts`, and `scripts/brand-logo.test.ts` checks them:

- `fullLogo`: the master, scaled only.
- `darkModeLogo`: full-colour tiles and white letters with a white wordmark for dark UI surfaces.
- `tilesOnly`: the master without the wordmark, cropped to the tiles.
- `singleColour`: flat tiles and wordmark in one colour, with the letters and paw cut out by an SVG mask.
- `appIconSvg`: dark warm-obsidian beveled squircle + three equal-height rounded vertical bars in FOA's Red, Green, and Blue colours (`favicon` and opaque `apple-touch` variants).

## Browser tab & app icons

At 16–48 px the full F-O-A letterforms and paw detail collapse into unreadable noise, so the browser tab and home-screen icon uses a clean, full-frame geometric emblem derived from FOA's three vertical RGB tiles:

- **`favicon.svg`:** scalable `64 × 64` dark warm-obsidian beveled squircle with a subtle top-center sheen and three equal-height rounded vertical bars in FOA's Red, Green, and Blue gradients. Serves modern high-DPI tabs crisply on both light and dark browser chrome.
- **`favicon.ico`:** 16, 24, 32, and 48 px PNG-encoded fallback for legacy browsers and crawlers, with optically tuned 16 px and 24 px frames (`opticalSmall: true`) so the three coloured bars stay vivid and distinct at 1× density.
- **`apple-touch-icon.png`:** 180 × 180 fully opaque dark ground so iOS/iPadOS applies its native squircle mask cleanly without dark corner artefacts.

## Uses FOA approved

FOA answered in [#17](https://github.com/SiddharthMuramkar/friends-of-animals/issues/17):

1. **The three tiles may appear without the "Friends of Animals" wordmark at small sizes.** Small-size icons omit the wordmark; everywhere else uses the full logo.
2. **All-white and all-black versions are allowed.** They are for dark photos, monochrome dark surfaces, and one-colour printing.
