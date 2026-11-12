# Known limitations

## A soft box reads about 4% brighter than other lights of the same illuminance

- **What:** on a dielectric surface (F0 0.04), a soft box lights a surface about 4% (0.06 stop) more than a sun, spot or point light of the same illuminance.
- **How large:** measured on a white matte plane at 2 m: soft box 330.1 nits against 316.8 for a point light (ratio 1.042). The offset is the same for soft box sizes from 0.05 to 0.2 m and for different view angles. On a black plane (specular only) the two agree.
- **Why:** three.js applies a (1 - F0) energy-conservation factor to the diffuse term of its punctual lights and not to its area lights. `softboxNits` is the physically right conversion and is deliberately not adjusted: a correction would be wrong for any surface other than a dielectric with F0 0.04.
- **Status:** accepted on 2026-11-12. `e2e/lights.spec.ts` pins the ratio between 1.00 and 1.06.

## The Lit-view floor is an ideal matte grey card

- **What:** the floor of Lit view is a perfectly diffuse 18% grey surface. It shows no highlights and no reflection of the sky or of lights, and it reads about 4% brighter under sun, spot and point lights than a real matte non-metal floor would (a real one reflects F0 4% of the light as a specular term and passes only (1 - F0) of it to the diffuse term; the floor does neither).
- **How large:** under an image sky a real matte floor would add its reflection of the sky: about 6% looking straight down and 12% from the default camera (measured by switching the floor's specular back on). The floor does not, so its luminance under a sky of E lux is exactly 0.18 E / pi.
- **Why:** it is the reference the environment's lux calibration is measured against (`e2e/environment.spec.ts`); a view-dependent reflection would make that measurement depend on the camera.
- **Status:** accepted on 2026-11-12.

## A very bright sun in an imported HDRI is limited

- **What:** an environment image is stored on the GPU as half-float texels, which hold at most 65504. When the sun in an image is so small and bright that, after the image is normalised to its illuminance, some texels would pass that maximum, those texels are limited to it and the whole image is scaled up (in closed form, `equirectNormalisation` in `src/core/light/equirect.ts`) until the limited image again gives exactly the scene's lux on an upward-facing surface.
- **How large:** the total light (the illuminance on the ground) is exact; what changes is the split between the sun and the sky: the sun is a little less intense and the sky a little brighter than in the file, so shadows from that sun are slightly softer in contrast. None of the bundled skies is limited (`src/engine/assets/bundledHdri.test.ts`).
- **Shown:** the Environment panel says beside the source: "The brightest part of this image was limited. Total light is correct; the sun is slightly less intense than in the file."
- **Why:** half-float textures are what WebGL2 filters on every target device; a float32 environment would double the memory and is not filterable everywhere.
- **Status:** accepted on 2026-11-12. `e2e/environment.spec.ts` checks the ground at the set lux and the notice for a one-pixel 1e6-nit sun.

## The editor camera cannot look up at the sky

- **What:** the editor camera orbits a point and is kept above the floor, so the top of the view never rises more than about 24 degrees above the horizon. A high sun or the upper part of a sky image cannot be seen directly.
- **Workaround:** a chrome reference ball shows where the light comes from, including from above.
- **Why:** changing the editor camera's orbit model risks the touch, gizmo and orbit behaviour hardened in M0. M2 adds the scene camera, which aims freely.
- **Status:** deferred to M2 on 2026-11-12.

## Focus distance is measured from the lens, not the film plane

- **What:** a camera's focus distance is measured from the camera's position, which is the lens. The focus marks on a cine lens are measured from the film plane (the sensor), so a mark reads longer than the distance from the lens by roughly the focal length.
- **How large:** about 5 cm at 50 mm, which is 1.7% at 3 m; more at a long focal length and a short distance (135 mm focused at 1 m differs by 13.5%).
- **Shown:** the inspector says "Measured from the camera's position." under Focus distance.
- **Why:** the lens model in `src/core/optics/lens.ts` uses the distance from the lens, and the camera node's origin is the lens, so the frustum's focus plane is exactly where the focus distance says.
- **Status:** accepted on 2026-11-12.

## The camera view shows anything at or above 65000 cd/m² as white

- **What:** the camera view's image is held in half float, whose largest value is 65504. A surface at or above 65000 cd/m² (`CLIP_LEVEL` in `src/engine/views/cameraView.ts`), or one that overflowed, is shown as display white at every exposure: its true brightness is unknown, only that it is at least that bright.
- **How large:** the step is abrupt. At a very high EV (EV100 18, for example), 60000 cd/m² is exposed and tone-mapped to a dark grey while 65000 cd/m² is white. At ordinary exposures both are white anyway. Sunlit matte surfaces (about 32000 cd/m² under 100 000 lux) are below the ceiling; sun discs and strong specular highlights can be above it.
- **Why:** half-float targets are what every target device can render to and filter; a float32 image would double the memory of the camera view.
- **Status:** accepted on 2026-11-12. `e2e/views.spec.ts` checks the ceiling, edge pixels at partial coverage, and non-finite values.
