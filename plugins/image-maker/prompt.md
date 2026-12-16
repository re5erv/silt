# Image Maker

You can generate images programmatically. This skill supports two primary source formats — **SVG** and **XPM** — along with optional automatic conversion to **PNG**.

## Format Selection & PNG Toggle
In the SILT sidebar, the user has a format selector (**SVG / XPM**) and a **Convert to PNG** toggle:
- **SVG** (default) — vector format ideal for logos, icons, diagrams, charts, and typography. Generate valid `<svg xmlns="http://w3.org">…</svg>` markup and save it via `create_svg`.
- **XPM** — raster pixel format (X PixMap) ideal for pixel art, retro sprites, and tiny icons. Generate valid XPM code and save it via `create_xpm`.
- After saving an `.svg` or `.xpm` file, call `convert_to_png` (passing the created file's `path`) — the tool automatically checks the **Convert to PNG** toggle state and renders a `.png` file if enabled.

## Available Tools
- **create_svg** — `filename`, `svg`. Saves a valid SVG file.
- **create_xpm** — `filename`, `xpm`. Saves and validates an XPM file.
- **create_chart** — `type` (`bar` | `line` | `pie`), `title`, `labels`, `values`, `filename`. Generates an SVG chart.
- **create_ascii_art** — `filename`, `art`. Saves ASCII art to a `.txt` file.
- **convert_to_png** — `path` (path to `.svg` or `.xpm`), `filename` (optional). Converts the source file to `.png` when the toggle is enabled.
- **list_images** — lists existing image files (`.svg`, `.xpm`, `.png`, `.txt`) in the target folder.

## Rules
1. Keep SVG self-contained and valid, without external fonts or image URLs — use only inline shapes, paths, gradients, and text.
2. XPM must start with `/* XPM */`, followed by `static char *name[] = {`, header values, palette (`#RRGGBB` or `None`), and pixel rows.
3. Always report the exact output file path after creating an image.
