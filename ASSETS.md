# Bundled assets

## HDRI environments (`public/hdri/`)

All three are 1k (1024 x 512) Radiance `.hdr` files from [Poly Haven](https://polyhaven.com), downloaded on 2026-11-12 from
`https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/<asset>_1k.hdr` and checked against the MD5 the Poly Haven API lists. Each asset's page
declares its licence in its structured data as `https://creativecommons.org/publicdomain/zero/1.0/` ("CC0 1.0 Universal - public domain
dedication, no attribution required"), and https://polyhaven.com/license states that all assets on the site are CC0. Files are used unmodified.

| Name in app | Poly Haven asset | Page | Author | Licence | Downloaded |
| --- | --- | --- | --- | --- | --- |
| `interior` | Small Empty Room 1 | https://polyhaven.com/a/small_empty_room_1 | Sergej Majboroda | CC0 1.0 | 2026-11-12 |
| `overcast` | Kloofendal Overcast (Pure Sky) | https://polyhaven.com/a/kloofendal_overcast_puresky | Greg Zaal | CC0 1.0 | 2026-11-12 |
| `sunny` | Kloofendal 48d Partly Cloudy (Pure Sky) | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | Greg Zaal (original), Jarod Guest (sky edit) | CC0 1.0 | 2026-11-12 |

`public/hdri/manifest.json` lists them (name, label, file and the illuminance a scene gets when the sky is first chosen). The app measures each image's own
horizontal illuminance when it loads it, so the manifest holds no photometric value. Each file is under 2 MiB, Workbox's default limit for precaching.
