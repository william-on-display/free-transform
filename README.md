# Free Transform for Figma

Photoshop and Illustrator style transform tools: free transform, skew, distort, perspective, and warp
(all 15 presets plus custom meshes).

## Install

1. In the Figma desktop app, open any design file.
2. Go to **Plugins > Development > Import plugin from manifest…** and choose `manifest.json` in this folder.
3. Select a layer and run **Plugins > Development > Free Transform**.

`dist/` is already built, so there is nothing to compile first.

## Tools

| Tool | What it does |
| --- | --- |
| Free (V) | Drag handles to scale, drag outside to rotate, drag inside to move. Shift keeps proportions, Alt scales from the reference point, Cmd distorts corners and moves sides, Cmd+Shift skews, Cmd+Alt+Shift adds perspective. |
| Skew (K) | Drag a side or corner to slant. Alt slants both sides. |
| Distort (D) | Move any corner or side on its own. |
| Perspective (P) | Drag a corner and its neighbour mirrors it. |
| Warp (W) | Pick a preset and set Bend and Distort, or drag the artwork to make a custom warp. |

Enter applies, Cmd+Enter applies and closes, Cmd+Z undoes a step, Esc resets. Scroll to pan, pinch to zoom, 0 to fit.
Number fields accept percentages for width and height. **Transform Again** repeats the last transform on the current selection.

## What you get back

- **Move, scale, rotate, skew:** layers stay live. Text is still text, frames and instances are still themselves.
  Figma has no setting for stretched text or frames, so those are placed inside a helper frame that does the stretching.
- **Distort, perspective, warp:** layers become vector shapes. Layers with image, video or pattern fills are warped as pixels.
- The original is hidden, not deleted, by default. Select the result and run the plugin again (or press
  **Edit transform** in the right-hand panel) to adjust it or restore the original.

## Limits

- Plugins cannot draw handles on the Figma canvas, so editing happens in the plugin window.
- Gradients follow moves, slants and stretches, but cannot curve along a warp. Choose Image output if you need that.
- Corner radii and stroke widths keep their size when a simple shape is stretched live, as they do in Figma.
- Image results are capped at 4096 px on the longest side, which is Figma's own limit.

## Development

```
npm install
npm run watch      # rebuild on change
npm run typecheck
npm test           # geometry, warp and curve-fitting tests
```

`src/core` is the shared maths (no Figma or DOM), `src/main` talks to Figma, `src/ui` is the window.
