# SpaceCraft art

Run from repository root. The original generated atlas is included. Dependencies and Chromium renders stay outside the checkout.

```sh
mkdir -p /tmp/scart
npm install --prefix /tmp/scart three@0.188 playwright
/tmp/scart/node_modules/.bin/playwright install chromium --only-shell
python3 -m venv /tmp/scart/v
/tmp/scart/v/bin/pip install numpy scipy pillow
cp tools/assets-3d/*.mjs /tmp/scart/
node /tmp/scart/models.mjs
/tmp/scart/v/bin/python tools/assets-3d/maps.py
node /tmp/scart/check.mjs
/tmp/scart/v/bin/python tools/assets-3d/check_maps.py
```

## GLB measurements

Models ship as `.glb.gz`, so they are small on any host; the game and check.mjs unpack them. Positions are exact 32-bit floats, normals have 8 bits and colors 12. The exporter warns once per mesh that it normalizes the rounded normals; that is expected.

Filename, gzipped bytes, triangles, XYZ extents and minimum Y in metres. Renders go to /tmp/scart/<filename>.png and cockpit.glb-portrait.png.

```
cockpit.glb 74864 8460 3.33 1.94 1.45 -0.95
ore-crystal.glb 6558 432 1.67 1.77 1.44 -0.37
ore-organic.glb 10725 936 1.67 1.76 1.44 -0.37
ore-rock.glb 11529 920 1.67 1.62 1.44 -0.37
ore-tech.glb 7074 596 1.67 1.72 1.44 -0.37
prop-glacius-a.glb 6517 360 4.90 9.31 5.18 -0.31
prop-glacius-b.glb 23367 1120 2.08 2.25 2.06 -0.32
prop-glacius-c.glb 4239 216 0.30 0.84 0.30 -0.31
prop-nebulon-a.glb 6190 384 3.98 9.83 3.17 -0.33
prop-nebulon-b.glb 4507 276 2.88 1.88 1.79 -0.31
prop-nebulon-c.glb 2582 92 0.70 0.61 0.62 -0.33
prop-terra-nova-a.glb 22080 1200 6.29 7.87 5.25 -0.32
prop-terra-nova-b.glb 18819 960 1.91 2.48 1.42 -0.31
prop-terra-nova-c.glb 9981 548 0.41 0.54 0.37 -0.33
prop-verdantis-a.glb 14004 712 8.55 8.77 8.30 -0.32
prop-verdantis-b.glb 9077 430 3.07 1.74 2.89 -0.32
prop-verdantis-c.glb 12258 644 0.44 0.74 0.43 -0.33
prop-volcanus-a.glb 7267 480 4.88 8.95 5.11 -0.31
prop-volcanus-b.glb 13503 756 2.10 1.63 1.80 -0.32
prop-volcanus-c.glb 9429 500 0.48 0.66 0.46 -0.33
ship.glb 58163 6404 8.08 4.48 9.68 -0.28
tool-basic.glb 32278 3388 0.25 0.38 0.62 -0.16
tool-electric.glb 40452 3812 0.25 0.43 0.70 -0.16
tool-pickaxe.glb 32382 3072 0.20 0.55 0.57 -0.16
tool-quantum.glb 41783 4012 0.28 0.42 0.70 -0.16
```

## WebP measurements

Filename, bytes and mean absolute seam difference divided by mean adjacent pixel difference, horizontal then vertical for ground tiles. Orbital maps wrap horizontally. The half-size `sky-` maps are for the discs in a planet's sky. Threshold is 1.55.

```
Total 4994190
ground-glacius.webp 245574 [0.98, 1.05]
ground-nebulon.webp 355354 [0.25, 1.47]
ground-terra-nova.webp 353936 [0.96, 0.88]
ground-verdantis.webp 349232 [1.01, 0.94]
ground-volcanus.webp 292114 [0.92, 0.89]
planet-glacius.webp 334634 [0.86]
planet-nebulon.webp 472216 [0.26]
planet-terra-nova.webp 428468 [0.95]
planet-verdantis.webp 352636 [1.04]
planet-volcanus.webp 499666 [0.67]
sky-glacius.webp 103930 [0.68]
sky-nebulon.webp 141734 [0.28]
sky-terra-nova.webp 131746 [0.78]
sky-verdantis.webp 113304 [0.9]
sky-volcanus.webp 128448 [0.74]
space.webp 211570 [0.52]
```
