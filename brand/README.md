# Uvi logos and icons

This folder contains Uvi logos for light and dark backgrounds, along with icons
for websites, documentation and presentations. Please read the
[branding guidelines](BRANDING.md) before using them.

The [packaging configuration](../electron-builder.yml) excludes `brand/` from the
app bundle. The app uses files in [build/](../build/), [resources/](../resources/)
and [src/renderer/src/assets/images/](../src/renderer/src/assets/images/).

## Variants

| Folder | Design | Where to use it |
|---|---|---|
| [White silhouette on violet](White_Silhouette-Violet_Background/) | **Primary app icon** with a violet gradient | Any background |
| [Violet silhouette on white](Violet_Silhouette-White_Background/) | Reversed colors. The app does not use this variant | Dark or colorful backgrounds. On white, only the border and shadow define the edge |
| [White silhouette on transparent](White_Silhouette-Transparent_Background/) | White silhouette with no background | Dark backgrounds. The silhouette almost disappears on light backgrounds |
| [Violet silhouette on transparent](Violet_Silhouette-Transparent_Background/) | **Header logo in the app’s dark theme** | Light or dark backgrounds |
| [Primary icon without a border](White_Silhouette-Violet_Background-No_Border/) | Square and rounded versions. The app does not use these variants | Profile pictures, covers and cards where the platform sets the shape |
| [Reversed icon without a border](Violet_Silhouette-White_Background-No_Border/) | Violet on white, in square and rounded versions | The same uses as the borderless primary icon |
| [Website icons](Web_Favicons/) | Browser and mobile icons | Website and documentation |

### Choosing a logo for your theme

- **Light backgrounds** work well with the primary icon or the violet silhouette
  on transparent. The app uses the primary icon in the light theme header.
- **Dark backgrounds** work well with the violet silhouette on transparent,
  as in the app header, or the primary icon. The white silhouette on transparent
  gives the strongest contrast.
- **Violet on white** stands out against dark or colorful backgrounds.

## Files

Logo filenames start with the folder name so you can identify a file after
downloading it. The suffixes describe the size and shape.

- `_<number>` gives the PNG size in pixels. Icons with backgrounds range from
  16 to 1024 px. Transparent silhouettes range from 32 to 1024 px.
- `_macOS` marks icons that use Apple’s template. Only icons with backgrounds
  have this variant.
- `_Rounded` and `_Square` appear only in the `-No_Border` folders. The rounded
  version keeps the original corners. The square version fills the canvas.
  Neither comes in a `_macOS` version with margins and an outer shadow.

The SVG files contain the original vector artwork and filter effects. Each PNG
is a rendering of the corresponding SVG. For a different size, render a new PNG
from the SVG to preserve detail.

The `Web_Favicons` folder uses standard filenames for browsers and mobile devices.

| File | Purpose |
|---|---|
| `favicon.ico` | Browser tab icon in 16, 32 and 48 px sizes |
| `favicon.svg` | Vector icon for browser tabs |
| `apple-touch-icon.png` | 180 × 180 px opaque square for iOS, which rounds the corners |
| `icon-192.png`, `icon-512.png` | Web app manifest icons for PWAs and Android |

## The `_macOS` variant

Both versions use the same artwork. The size of the square, the margins and the
shadow vary.

- **With `_macOS`**, an 824 × 824 px square sits in the center of a 1024 × 1024 px
  canvas. The 100 px transparent margins leave room for a soft black shadow
  at 30% opacity with a downward offset and blur of about 10 px each.
  These margins keep the icon in scale with its neighbors in the Dock.
  A full-size square would look about a quarter larger and lack the outer shadow.
  Use this version alongside other macOS icons in the Dock, desktop screenshots
  and mockups.
- **Without `_macOS`**, the square fills the canvas with no margins or outer shadow.
  Use this version for Windows, Linux, websites, profile pictures and presentations.

## Logo design

- **Silhouette.** The designer’s drawing is cropped at the shoulders with space
  above the head. The silhouette covers 39.8% of the square.
- **Shading.** A shadow beneath the figure, light from the upper left and a subtle
  highlight give the silhouette depth.
- **Colors.** The background gradient runs from `#845ef7` to `#4a2fa0`, with a
  midpoint close to Uvi’s primary violet, `#6741d9`. The violet silhouette uses
  that same color, Mantine’s `violet[8]`.

The standard background is a rounded square with a corner radius of 22.5% of
the side length and 60% corner smoothing, following Apple’s icon template.
A soft inner shadow creates a dark border about 2 px wide in the Dock.
The `-No_Border` variants omit this border and retain the silhouette’s shading,
framing and background colors. Transparent versions crop tightly around the
silhouette and have no border.

## Where the app uses these assets

| Location | File in the repository | Variant |
|---|---|---|
| Header, light theme | `src/renderer/src/assets/images/logo.svg` | `Web_Favicons/favicon.svg`, the primary icon at full size |
| Header, dark theme | `src/renderer/src/assets/images/logo-silhouette.svg` | `Violet_Silhouette-Transparent_Background.svg` |
| Connector OAuth callback page in the browser | The same `logo.svg`, embedded in the main process bundle | Full-size primary icon |
| macOS app icon in the Dock, Finder and DMG | `build/icon.icns` | Primary icon with `_macOS` margins |
| Windows app icon | `build/icon.ico` | Full-size primary icon |
| Linux app icon | `build/icons/*.png`, `build/icon.png` | Full-size primary icon |
| Linux system tray | `resources/icon.png` | Full-size primary icon |
| About dialog on Windows and Linux | `resources/icon.png` in development, `build/icons/256x256.png` for packaged builds | Full-size primary icon |
| Windows system tray | `resources/tray-win.ico` | Full-size primary icon |
| macOS menu bar | `resources/trayTemplate.png`, `resources/trayTemplate@2x.png` | Separate black template silhouette outside this set. macOS supplies the color |

## Updating the assets

An external generator creates the artwork in this folder and the app icons listed
above. When the logo changes, export the complete set again. Each export overwrites
manual edits to the artwork. Update this guide and the [branding guidelines](BRANDING.md)
separately.
