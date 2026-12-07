# Cliff / rock-wall photogrammetry scans for the sandstone canyon

Researched 2026-12-07. Nothing was downloaded. Sizes for Poly Haven come from its public API (dimensions are real-world metres, polycount is the full-res scan).

## 1. Recommended kit (6-10 assets)

### A. No login needed (Poly Haven, CC0, direct glTF/FBX/Blend downloads, 1k-8k textures)
All are grey/brown/beige in the original, so they must be recoloured to orange-red Navajo (see caveats).

| # | Asset | URL | Real size | Role |
|---|-------|-----|-----------|------|
| 1 | Coastal Cliff 04 (`coastal_cliff_04`) | https://polyhaven.com/a/coastal_cliff_04 | 86.8 x 24.2 x 11 m, 2.88M tris | Main long wall panel, layered strata, ledges, boulders at base |
| 2 | Coastal Cliff 01 (`coastal_cliff_01`) | https://polyhaven.com/a/coastal_cliff_01 | 92 x 11 x 10.3 m, 866k tris | Long sheer wall with eroded overhangs, strata; best tiling length |
| 3 | Coastal Cliff 02 (`coastal_cliff_02`) | https://polyhaven.com/a/coastal_cliff_02 | 40.9 x 8.7 x 10.1 m, 1.77M tris | Wall variant / corner |
| 4 | Namaqualand Cliff 02 (`namaqualand_cliff_02`) | https://polyhaven.com/a/namaqualand_cliff_02 | 20.2 x 6.6 x 7.2 m, 364k tris | Warm brown tones, stacked blocks and cracked slabs; closest natural hue |
| 5 | Mountainside (`mountainside`) | https://polyhaven.com/a/mountainside | 10.2 x 5.3 x 10.5 m, 288k tris | Rock face piece, jagged layered blocks (lichen to paint out) |
| 6 | Rock Face 01 / 02 (`rock_face_01`, `rock_face_02`) | https://polyhaven.com/a/rock_face_01 | 7.1 x 5.6 x 5 m, only 20k tris (02: 30k) | Cheap, already low-poly sedimentary strata, good filler |
| 7 | Namaqualand Boulders 02-04 (+ Coast Land Rocks 02-04, 10 m wide) | https://polyhaven.com/a/namaqualand_boulder_03 | 2.4-3 m boulders, 110-200k tris | Rockfall / talus at the waterline |

### B. Needs the user to log in and download (Fab / Quixel Megascans, FREE since 5 Nov 2026)
Quixel made the full Megascans library free on Fab with no end date (quixel.com/news/update-megascans-are-going-free-again). Fab Standard License covers any engine/tool incl. Blender/Three.js, commercial use; you may ship assets inside a game but not redistribute raw files or commit them to a public repo. Needs an Epic account login on fab.com; pick "Download" in glTF/FBX (Bridge export) at a medium/high tier.

| # | Asset | URL | Real size | Role |
|---|-------|-----|-----------|------|
| 8 | Massive Sandstone Cliff | https://www.fab.com/listings/443a7b20-85f0-4af0-a687-e7b4a37910a0 (quixel id `vd3taew`) | 11.7 x 21.9 x 10.7 m, 5673 px/m | Real orange sandstone cliff face, the best hero wall piece |
| 9 | Massive Canyon Sandstone Butte Ledge | search "Canyon Sandstone Butte Ledge" on fab.com (quixel id `ulbrbdt`) | large (size not confirmed) | Ledge / rim piece |
| 10 | Desert Western Cliff Sheer XL 04, Ledge Rock/Sand Medium & Corner pieces (Desert Western series) | search "Desert Western Cliff" on fab.com | not confirmed (XL = tens of m) | Modular sheer walls, ledges, corners: this series is literally built for modular canyon walls |
| 11 | Canyon Sandstone Hoodoo | https://fab.com/listings/1891f0d5-7835-4a03-863c-a770747ace37 | 11.4 x 20.9 x 14.5 m | Tall formation / buttress piece |
| 12 | Canyon Sandstone Boulder; Sandstone Rock / Sandstone Boulder | https://fab.com/listings/366026f1-13b7-42e8-b0e1-6d64f6363440 | ~0.8 x 1 m (small) | Rockfall scatter (small; scale up modestly) |

## 2. Full candidate table

| Name | Source / URL | Licence | Login? | Formats / res | Rock | Size (m) | Fit 1-5 |
|---|---|---|---|---|---|---|---|
| Coastal Cliff 04 | polyhaven.com/a/coastal_cliff_04 | CC0 | No | glTF/FBX/blend, 8K tex, 2.88M tris | grey-tan layered coastal | 86.8x24.2x11 | 4 (recolour) |
| Coastal Cliff 01 | polyhaven.com/a/coastal_cliff_01 | CC0 | No | same, 866k tris | weathered strata, overhangs | 92x11x10 | 4 |
| Coastal Cliff 02 | polyhaven.com/a/coastal_cliff_02 | CC0 | No | 1.77M tris | strata | 41x8.7x10 | 4 |
| Namaqualand Cliff 01/02 | polyhaven.com/a/namaqualand_cliff_02 | CC0 | No | 177k / 364k tris | warm brown, cracked slabs | 8x4x5 / 20x6.6x7 | 4 |
| Mountainside | polyhaven.com/a/mountainside | CC0 | No | 288k tris | layered, lichen | 10x5x10 | 3 |
| Rock Face 01/02 | polyhaven.com/a/rock_face_01 | CC0 | No | 20-30k tris | sedimentary, slight red-blue tint | 7x5.6x5 | 3 (small) |
| Coast Rocks 01-03, Coast Line 01/02 | polyhaven.com (smugglers_cove) | CC0 | No | 1.0-2.4M tris | sea-rock platforms (very wide, flat, ~50 m) | 21-60 m wide, 2-3 m tall | 2 (shore bases only) |
| Coast Land Rocks 02-04 | polyhaven.com | CC0 | No | 2.0-2.4M tris | rock outcrops | ~10x5-11 | 3 |
| Namaqualand Boulders 01-06, Boulder 01, Rock 07/09, Stone 01 | polyhaven.com | CC0 | No | 77-205k tris | boulders | 0.7-3 | 3 (rockfall) |
| Sand Rocks Small 01 | polyhaven.com | CC0 | No | 1.39M tris | sandy rock | 4.6x3.9x0.5 | 2 |
| Massive Sandstone Cliff | fab.com listing 443a7b20 | Fab Std (free) | Yes (Epic) | Megascans, 8K, open mesh | orange sandstone | 11.7x21.9x10.7 | 5 |
| Canyon Sandstone Hoodoo | fab.com 1891f0d5 | Fab Std (free) | Yes | Megascans | canyon sandstone | 11.4x20.9x14.5 | 4 |
| Massive Canyon Sandstone Butte Ledge | quixel.com ?assetId=ulbrbdt | Fab Std (free) | Yes | Megascans | canyon sandstone | large | 5 |
| Desert Western Cliff Sheer XL / Ledge / Corner series | search fab.com | Fab Std (free) | Yes | Megascans | desert sandstone | XL | 5 |
| Canyon Sandstone Boulder / Rocky Ground | fab.com 366026f1 | Fab Std (free) | Yes | Megascans | sandstone | 0.8x1x0.4 | 3 |
| Sandstone Rock Formation | fab.com 6f56249b | Fab Std (free) | Yes | Megascans | sandstone | 2.4x3.6x1.4 | 3 |
| Red Desert Cliff Rock Overhang / Module Scan (PersScans) | fab.com 1e084a54 / c9cede9d | Fab Std; PAID (price not seen; seller sells at ~$10-50) | Yes | 8K PBR, fbx+obj+blend, 127 MB zip | red desert cliff, overhang | not stated | 4 (paid) |
| Sharp Cliff 2.0 (PersScans) | fab.com | Fab Std, $9.99 | Yes | scan | cliff | ? | 3 |
| sandformation_medium | fab.com 466e9b2c | Fab Std (price not seen) | Yes | 16k maps | ochre sandstone overhang w/ cave recess | ? | 4 (alcove) |
| Red Cliffs Conservation Area sandstone wall (tthorsted) | sketchfab.com/3d-models/red-cliffs-conservation-area-sandstone-wall-339e3c6ed757435484588aa20f0f10eb | CC BY-NC-SA 4.0 (non-commercial!) | Yes | 802k tris, Scaniverse phone scan (St George, Utah) | real Utah red sandstone | n/a | 2 (licence; reference only) |
| Handmade Red Rock Cliff Wall Photoscanned (Ben Simonsen) | sketchfab.com/3d-models/handmade-red-rock-cliff-wall-photoscanned-9fd8d9d13eb2460caa66e641c75c7329 | CC BY | Yes | 121k tris | sculpted red rock, scanned | n/a | 3 |
| Stratified Sandstone (Nathan Creates) | sketchfab.com/3d-models/stratified-sandstone-14bd4169e4c642fcba94a2bbefe6b36b | CC BY on Sketchfab, author says CC0 | Yes (or his Google Drive) | 50k / 500k / 9.3M tris variants | NZ stratified sandstone | small | 3 |
| Beach cliff sandstone rock face (333DDD) | sketchfab.com/3d-models/beach-cliff-sandstone-rock-face-a5f12c0b25754552a8501232ad5a383a | not shown (likely store-only) | Yes | 1.3M tris, 8K, 250 photos | Mediterranean calcarenite | n/a | 3 |
| Polygonal weathering, Navajo Sandstone (Z. Sylvester) | sketchfab.com/3d-models/polygonal-weathering-navajo-sandstone-d51aa0302f6546b6b05c96f1806e9037 | not verified | Yes | scan | true Navajo, small detail | small | 2 (detail only) |
| Univ. of Utah Geohazards (@shmarch), v3geo Red Hollow Canyon | sketchfab.com/shmarch ; v3geo.com/model/967 | not verified (likely CC-BY/NC) | Yes/no | geology scans | Navajo sandstone | large | 2 (check licence) |

Not found / not useful: OpenHeritage3D, Smithsonian, USGS had no relevant downloadable cliff-wall meshes surfaced; ambientCG is materials only (no cliff meshes). ambientCG "Rock" PBR surfaces (CC0) are still handy as tiling detail textures.

## 3. Licence / attribution notes
- Poly Haven: CC0, no attribution needed (credit is courteous: Rob Tuytel, Dario Barresi, Rico Cilliers).
- Megascans on Fab: Fab Standard License (free as of Nov 2026, no end date). Commercial use in any engine OK. Do not re-host raw files publicly (keep them out of a public repo; ship only the processed/decimated game assets). Verify the price still reads "Free" on each listing when the user claims it.
- Sketchfab CC BY: credit in-game / README ("Title by Author, CC BY 4.0, Sketchfab"). CC BY-NC-SA (tthorsted) forbids commercial use and requires share-alike: avoid unless the game is strictly non-commercial.
- Paid PersScans / others: Fab Standard (single seller licence), fine for shipping in a game.

## 4. Caveats
- Web performance: the Poly Haven cliffs are 0.9-2.9M tris each. Decimate to ~50-150k tris per piece (Blender Decimate / Meshopt / gltfpack, keep UV seams) and bake the full-res normal map from the original; use 2k-4k textures (KTX2/Basis). Reuse a few pieces with mirroring, rotation and non-uniform scaling to avoid repetition.
- Recolouring: Poly Haven cliffs are grey/brown. Drive tint in the shader: convert albedo to luminance and multiply by a Navajo palette (approx #C8602F orange to #8E3B22 red, with desert-varnish dark streaks and pale cross-bedding bands) and keep normal/roughness. Remove grass/moss at tops via vertex-colour or texture paint; hide the grassy rim under a flat sandy cap.
- Navajo/Wingate walls are mostly sheer, smooth and vertically streaked; these scans are more ledgey and layered. Combine with a tall vertical-streak detail texture and large-scale stretch (scale Y up 1.5-2.5x) to reach 40-75 m. Real scale: the biggest single scan is ~25 m tall, so stack two tiers (base + upper) with a ledge scan as the join.
- Megascans open meshes are single scanned patches, not closed; use them as wall facades plus back-faces/filler behind the visible surface.
- Fab/Epic and Sketchfab downloads require the user's own login; I did not log in or download anything. Megascans size figures for the Desert Western series and Butte Ledge were not confirmed from listing text.
