// Downloads the CC0 Poly Haven assets the maps use into public/ph/.
// `node tools/fetchPolyHaven.mjs` (skips files already downloaded)
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('public/ph');
const TEX_RES = '2k';
const MODEL_RES = '2k';
const HDRI_RES = '4k';
const CLIFF_RES = '4k'; // canyon wall scans: max practical detail (decimated for the web afterwards)

export const ASSETS = {
  textures: ['coast_sand_01', 'aerial_beach_01', 'aerial_grass_rock', 'rock_face_03', 'cliff_side', 'sandstone_cracks', 'ganges_river_pebbles',
    // race props
    'plywood', 'rubber_tiles', 'rusty_metal_02', 'metal_plate', 'fabric_pattern_07',
    // canyon talus rubble
    'rocks_ground_05',
    // tropical resort
    'weathered_planks', 'rough_wood', 'thatch_roof_angled', 'white_rough_plaster', 'bamboo_wall'],
  models: ['namaqualand_boulder_03', 'namaqualand_boulder_04', 'boulder_01', 'island_tree_01', 'island_tree_02', 'pachira_aquatica_01',
    'wooden_stool_02', 'lifebuoy', 'wooden_crate_01'],
  hdris: ['kloofendal_48d_partly_cloudy_puresky', 'kloppenheim_06_puresky'],
  // photogrammetry cliff scans for the canyon walls (source files, see tools/buildCliffKit)
  cliffs: ['coastal_cliff_04', 'coastal_cliff_01', 'coastal_cliff_02', 'namaqualand_cliff_02', 'rock_face_01', 'rock_face_02', 'mountainside'],
};

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
}
async function save(url, file) {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const buf = Buffer.from(await (await get(url)).arrayBuffer());
  fs.writeFileSync(file, buf);
  console.log(`  ${path.relative(OUT, file)}  ${(buf.length / 1e6).toFixed(1)} MB`);
}

for (const id of ASSETS.textures) {
  console.log(id);
  const f = await (await get(`https://api.polyhaven.com/files/${id}`)).json();
  for (const [key, name] of [['Diffuse', 'diff'], ['nor_gl', 'nor'], ['arm', 'arm']]) {
    if (!f[key]) continue; // some fabrics ship col_N instead of Diffuse
    await save(f[key][TEX_RES].jpg.url, path.join(OUT, 'tex', id, `${name}.jpg`));
  }
}
for (const id of ASSETS.models) {
  console.log(id);
  const f = await (await get(`https://api.polyhaven.com/files/${id}`)).json();
  const g = f.gltf[MODEL_RES].gltf;
  const dir = path.join(OUT, 'models', id);
  await save(g.url, path.join(dir, path.basename(g.url)));
  for (const [rel, inc] of Object.entries(g.include)) await save(inc.url, path.join(dir, rel));
}
for (const id of (process.env.SKIP_CLIFFS ? [] : ASSETS.cliffs)) {
  console.log(id);
  const f = await (await get(`https://api.polyhaven.com/files/${id}`)).json();
  const g = f.gltf[CLIFF_RES].gltf;
  const dir = path.resolve('assets-src/cliffs', id); // outside public/: sources never ship
  await save(g.url, path.join(dir, path.basename(g.url)));
  for (const [rel, inc] of Object.entries(g.include)) await save(inc.url, path.join(dir, rel));
}
for (const id of ASSETS.hdris) {
  console.log(id);
  const f = await (await get(`https://api.polyhaven.com/files/${id}`)).json();
  await save(f.hdri[HDRI_RES].hdr.url, path.join(OUT, 'hdri', `${id}.hdr`));
}
console.log('done');
