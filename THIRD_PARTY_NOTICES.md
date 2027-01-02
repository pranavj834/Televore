# Third-party notices

This repository contains data and assets made by others. Their licenses apply to those
files only, not to Televore's own source code, and the other way around.

## TVmaze

Show information comes from [TVmaze](https://www.tvmaze.com), whose API is licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
([TVmaze's terms](https://www.tvmaze.com/api#licensing)). These files contain or are derived
from its data, and **stay under CC BY-SA 4.0**:

| File | Changes made |
| --- | --- |
| `prisma/data/catalog.json` | 40 shows only; episodes grouped by season, specials listed separately, `_links` removed, empty text replaced with `null` |
| `prisma/data/catalog-selection.json` | A selection of shows, with their IDs, titles and years |
| `src/lib/search/otherTitles.json` | Titles and aliases collected per show, and mixed with Wikidata's |
| `src/lib/catalog/showLooks.json`, `showPosters.json` | Addresses of pictures, and colors worked out from posters |

The app credits TVmaze, with a link, where it shows this data.

## Wikidata

Some of the titles in `src/lib/search/otherTitles.json` are from
[Wikidata](https://www.wikidata.org), which is in the public domain
([CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)). As that file also contains
TVmaze's titles, treat all of it as CC BY-SA 4.0.

## Show artwork

Posters, stills and other artwork belong to their respective owners, such as studios and
networks. TVmaze's license for its data doesn't say that it covers them. No license to
Televore's own code or to TVmaze's data gives any right to this artwork.

The app loads artwork from TVmaze by its address. The exceptions are four posters kept in
`public/opening`, which hang on the wall in the opening animation: *Breaking Bad*, *The
Queen's Gambit*, *Dark* and *Chernobyl*.

## The figure in the opening

`public/opening/man.glbz` is an avatar made with **Ready Player Me**, © Ready Player Me. It's
licensed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), which allows
**non-commercial use only**
([Ready Player Me's licensing page, archived in February 2026](https://web.archive.org/web/20260210220425/https://docs.readyplayer.me/ready-player-me/support/terms-of-use)).

- **Source:** `readyplayer.me.glb` from the
  [three.js examples](https://github.com/mrdoob/three.js/blob/r180/examples/models/gltf/readyplayer.me.glb).
- **Changes made:** the top and trousers were dyed, the headwear and teeth hidden, and the
  textures made smaller and converted to WebP. The file is compressed with gzip.

It has to be replaced before Televore is used commercially.

## Furniture and floor in the opening

From [Poly Haven](https://polyhaven.com), in the public domain
([CC0 1.0](https://polyhaven.com/license)), with smaller WebP textures:

| File in `public/opening` | Original |
| --- | --- |
| `chair.glbz` | [Modern Arm Chair 01](https://polyhaven.com/a/modern_arm_chair_01) |
| `cabinet.glbz` | [Modern Wooden Cabinet](https://polyhaven.com/a/modern_wooden_cabinet) |
| `plant.glbz` | [Potted Plant 02](https://polyhaven.com/a/potted_plant_02) |
| `table.glbz` | [Modern Coffee Table 01](https://polyhaven.com/a/modern_coffee_table_01) |
| `floor.webp` | [Laminate Floor 02](https://polyhaven.com/a/laminate_floor_02) |

## Font

[Host Grotesk](https://github.com/Element-Type/HostGrotesk), © 2023 The Host Grotesk Project
Authors, under the [SIL Open Font License 1.1](src/app/fonts/OFL.txt). The files in
`src/app/fonts` are subsets of it, and the Televore wordmark is drawn from its outlines.

## Software

Dependencies are listed in `package.json` and `package-lock.json`, and installed from npm
rather than included here. Each comes with its own license, mostly MIT, ISC, BSD and Apache
2.0. Some have further conditions if they're distributed with a build: `sharp` uses `libvips`
(LGPL-3.0-or-later), for example.
