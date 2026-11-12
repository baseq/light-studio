# Known limitations

## A soft box reads about 4% brighter than other lights of the same illuminance

- **What:** on a dielectric surface (F0 0.04), a soft box lights a surface about 4% (0.06 stop) more than a sun, spot or point light of the same illuminance.
- **How large:** measured on a white matte plane at 2 m: soft box 330.1 nits against 316.8 for a point light (ratio 1.042). The offset is the same for soft box sizes from 0.05 to 0.2 m and for different view angles. On a black plane (specular only) the two agree.
- **Why:** three.js applies a (1 - F0) energy-conservation factor to the diffuse term of its punctual lights and not to its area lights. `softboxNits` is the physically right conversion and is deliberately not adjusted: a correction would be wrong for any surface other than a dielectric with F0 0.04.
- **Status:** accepted on 2026-11-12. `e2e/lights.spec.ts` pins the ratio between 1.00 and 1.06.
