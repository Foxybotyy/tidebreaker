# Desert Canyon River - Visual Reference (Lake Powell / Glen Canyon / Colorado slot canyons)

Rule: ZERO vegetation. Hex values and sizes below are art-direction estimates derived from reference photography and the cited sources, not measured data. Sourced facts are marked (src).

## 1. Reference links (look at these pages)
1. https://eros.usgs.gov/earthshots/lake-powells-bathtub-ring - satellite 1984 vs 2005, white band exposed as water drops (src: top of white = old high-water mark; only invisible when lake is full).
2. https://epod.usra.edu/blog/2017/04/bathtub-ring-around-lake-powell.html - close photo of the broad white swath at cliff base.
3. https://commons.wikimedia.org/wiki/Category:Navajo_Sandstone - many CC photos of cross-bedded Navajo walls, varnish streaks.
4. https://nps.gov/articles/nps-geodiversity-atlas-navajo-national-monument-arizona.htm - Navajo Sandstone and desert varnish (Mn/Fe oxide brown/black coat) text + photos.
5. http://npshistory.com/publications/glca/nrr-2016-1264.pdf - Glen Canyon NRA geology report; varnish outlines large cross-beds, darkens pale massive sandstone.
6. https://azgs.arizona.edu/photo/glen-canyon-group-exposed-north-black-mesa-arizona - Wingate (red, cliff-forming) over Kayenta ledges under Navajo, colour contrast of the three units.
7. https://www.lakepowelljetski.com/navajo-canyon/ - Navajo Canyon: 15-mile water ribbon between ~600 ft (180 m) walls streaked with dark varnish; closest match to a race canyon.
8. https://www.lakepowellxperience.com/blogs/photography-ideas-in-lake-powell - calm water as mirror, composition tips, light timing.
9. https://lakepowell.com/stay/houseboats and http://lakepowelltimeshare.com/houseboats.html - houseboat sizes (src: up to 75 ft x 22 ft beam; 46-75 ft typical; 59 x 18 ft monohull).
10. https://lomo.co.uk/products/racing-mark-sailing-triathlon-race-buoy-triangle-tetrahedron-2-4m - tetrahedron race mark (src: 3 m sides, 2.4 m tall).
11. http://etpracemarks.com/standard-race-marks - Tetra marks in 0.75 / 1.65 / 2.4 m heights.
12. https://nautos-usa.com/products/cylindrical-race-marker-buoy-120cm-x-80-cm-48-x-40-sb2040-holt - cylindrical buoy 120x80 cm, 850 gsm PVC, orange, grab handle and mooring straps.
13. https://galwaymaritime.com/product/plastimo-1-5-m-x-0-9-m-cylindrical-racing-mark-buoy - 1.5 x 0.9 m yellow cylinder.
14. https://covertex.co.nz/marine-specialist/sports - large cylindrical event markers (10 m x 1.6 m dia, 65 kg).
15. Also search Unsplash/Flickr: "Lake Powell Antelope Canyon boat", "Glen Canyon bathtub ring", "Reflection Canyon" for beauty shots.

## 2. Rock

### Formations and colours (stack, top to bottom)
- Navajo Sandstone (dominant on Lake Powell walls): massive, cliff-forming, fine quartz, huge cross-bed sets (src: preserved lee faces of dunes; trough cross-strata cut into lower layers). Colours pale buff to salmon-orange to red-brown; weathers tan/buff, can be near white in places.
- Kayenta Formation: ledgy/benchy, darker red-purple-brown, silty, breaks into stairsteps; sits below Navajo near water in upper Glen Canyon.
- Wingate Sandstone: vertical-cliff, deep red-orange, hard, smooth, joint-controlled (src: conspicuous red, cross-bedded).

| Role | Hex |
|---|---|
| Navajo shadow (deep) | #3E1E14 |
| Navajo core shadow (bounce-lit) | #7A3B24 |
| Navajo mid (sun-facing, diffuse) | #B8683A |
| Navajo lit (direct low sun) | #E08A4C |
| Navajo golden-hour peak | #F0A050 (push saturation, add slight magenta in shadow side) |
| Navajo bleached / sun-baked / top | #E6CBA4 to #EAD9BC |
| Kayenta | #6B3A2E mid, #4A2620 shadow, #8C5240 lit |
| Wingate | #A8472A mid, #C85A30 lit, #5A2418 shadow |
| Desert varnish streak | #1E1612 core, #2F2420 edge, with faint blue-violet sheen #3A3440 under spec |
| Varnish on pale rock (older, thin) | #6A4E3E (brownish, not black) |
| Slickrock wash/cap top | #D4A878 with lighter #E8D2AC dust |

### Colour vs height and light
- Lower walls (near/just above waterline): darker, wetter-looking, redder; abruptly pale at the bathtub ring.
- Mid walls: richest orange-red; strongest varnish streaking.
- Rim / top: paler, more yellow-tan and bleached; rounded domes, little vertical streaking, scattered sand patches.
- Midday overhead sun: flat, washed to #D9A070-#E8C090, low contrast. Golden hour: walls glow #E8803C-#F59A50 on sun side; opposite wall in shade goes violet-brown #5A3A4A lit by bounce.
- Never use a single flat colour: modulate hue +-8 degrees and value +-12% with low-frequency noise per cross-bed layer.

### Cross-bedding
- Sets 2-15 m thick (up to 30 m in places); each set made of laminae 1-5 cm thick, dipping 20-30 degrees. Adjacent sets truncated against each other at sharp, curved, low-angle surfaces (bounding surfaces) forming sweeping S/arcs across the wall.
- Dip direction changes between sets (wedges, troughs). Visible as alternating light/dark fine banding because erosion sculpts laminae into tiny ledges 1-5 cm deep.
- Implementation: triplanar normal map with anisotropic fine line noise rotated per set; set boundaries via low-frequency Voronoi/curved plane id; laminae frequency ~20-60 per metre.

### Ledges, benches, alcoves
- Vertical walls 30-150 m high near the lake, 150-200+ m at deep canyons, with horizontal benches every 5-25 m (Kayenta-type weaker layers create overhangs).
- Alcoves: arched, amphitheatre scoops 10-60 m wide, 5-30 m high, smooth concave back wall, curving into "wind-sculpted" fluting; floor often has sand drift and rock-fall.
- Overhangs and undercut notches at waterline 0.5-3 m deep (wave/dissolve erosion), often darker.
- Rounded domes and "popcorn" knobs on rim; fins and narrow ridges; narrow side slots 2-10 m wide (Antelope-style) with smooth flowing walls scalloped by water.
- Vertical joints/fractures every 10-40 m splitting walls into buttresses; edges rounded, not razor sharp.

### Desert varnish streaks
- Run vertically from rim/ledge lips downward where runoff flows. Width 0.3-3 m (clusters up to 10 m), length 10-100 m, most strands 20-60 m. Thin at the top, wider and softer-edged at the bottom, often forking.
- Edge: crisp on one side, feathered other side. Strongest below bench lips and alcove rims; also drip lines from cracks.
- Colour #1E1612 to #3A2A22, slightly glossy (roughness 0.5, rock roughness 0.9). Streaks stop at the bathtub ring or lap over it (varnish on top of white is rare).

### Bathtub ring (Lake Powell)
- White-to-pale-grey band of calcium carbonate / mineral salts (src). Colour #F2EEE4 (fresh/thick) to #D8D2C4 (patchy), over red rock. Top edge: sharp, nearly horizontal contour line (slight wobble +-0.2 m, follows rock texture and sinks into cracks); bottom edge: continues down to waterline, gradual thinning; partly re-reddened/dusty near the top.
- Height: 10-30 m (30-100 ft) visible in recent low-water years; classic photos show 50+ m. LA Times (src): ring ~170 ft (52 m) above present water. Use 15-40 m for the race canyon and vary by position.
- Texture: chalky, dry-mud look, slightly cracked on sand bars; blotchy streaks carry runoff from above. Fully opaque in shadows, strongly reflective in sun.
- Below the ring near the waterline: damp darker band 0.2-0.5 m (wave wash).

### Talus and rockfall
- At cliff bases: wedges of angular blocks from sand-grain debris up to boulders. Sizes: 0.3-2 m majority, 3-8 m some, rare 10-15 m monsters. Distribution: power-law (many small, few huge); big ones near cliff face, smaller downslope; pile slope 30-35 degrees.
- Colours match parent rock but paler dusty on top (#C98F60), fresh broken faces more orange, with white bathtub coating on the lower half of boulders. Blocks half buried in sand; rounded edges (not crisp), cross-bed lines visible in each block.
- Small beach/fan deltas of coarse sand and gravel spill at gully mouths.

### Sand
| Type | Hex |
|---|---|
| Dry sand (sunlit) | #D9B27A to #E3C08E |
| Dry sand (shade) | #A87848 |
| Wet sand (near water) | #8A5A38, darker and glossier, roughness 0.3 |
| Sandbar / beach under water (shallow) | #C9A878, shows through water as lighter olive-turquoise |
| Windblown drift on ledges | #D8B484 with ripples |
- Dunes/ripples: wind ripples spaced 5-15 cm, 1-2 cm tall; ledge drifts as smooth curved wedges, thickest in rock corners, with a crisp slip-face on lee side. Beaches slope 5-12 degrees, fan out at canyon mouths, with tidemark line of debris (dead driftwood sticks, foam).
- Sand is NOT vegetation: keep dead driftwood scarce and grey #8A7F72; no plants.

## 3. Water
- Deep channel (Lake Powell, main channel): deep blue-teal #0F4A5E to #0B3A4E; slightly green at depth #146A66. Colorado River (flowing, silt-loaded, below dam is clearer green; upstream muddy): upstream turbid #7A5A3A / #8B6A48.
- Over sand/shallows: light turquoise-green #5FC4B8 to #7FD6C4, fading to sand colour at depth <1 m. Over pale sand bars you get a luminous #8EE0D0 band.
- Lake Powell is famously clear-ish but with fine suspended sediment: visibility 3-8 m in main lake; colour shifts to jade/emerald #1E7F70 near red walls (reflected rock tint).
- Reflections: very strong at calm; cliffs mirrored with fresnel at grazing angles, rock colour darkened and desaturated 20-30%; sun glitter columns at low sun. Reflection of the walls is the main reason it looks "real" - use SSR/planar reflection or cubemap of the canyon.
- Ripples: wind ripples 2-6 cm high, wavelengths 0.3-1.5 m, patchy: calm in the lee of cliffs, rougher in open reaches where wind funnels up-canyon (afternoon wind). Cat's-paw patches. In slots, almost glassy.
- Boat wakes: long, straight-edged V wakes persisting 200-500 m, white at the cusp for the first 20-30 m, then transparent turquoise ridges; slap and reflect off cliff walls and return as chaotic cross-waves for 30-90 s; shoreline slosh. Powerboat prop wash: aerated milky-teal #A8E4D8 foam trail 30-60 m long, plus rooster tail from fast boats.
- Shore: no surf, water laps at the rock with a thin dark wet band; floating debris line (foam scum, driftwood) near narrow coves.

## 4. Atmosphere and light
- Midday sky: deep blue at zenith #2F6FB8, paler near horizon #A9CBE8 (very clean, dry air). Little cloud; occasional high cirrus.
- Golden hour: zenith #3C5F9A, mid #8FA5C8, horizon band #F4B27A / #E88F5C, low sun disc warm #FFD9A0. Sun below rim most of the day at canyon bottom, so only the rim/upper opposite wall is lit.
- Haze: thin, warm, mostly dust: density low (visibility 50+ km), colour #C8B8A0 at distance, aerial perspective mostly blue-violet at far ridges #8A92B0 in morning, tan #D0B090 in afternoon. Exponential fog height ~100 m, subtle.
- Heat shimmer: only near the horizon over hot rock/ sand; subtle UV distortion 1-2 px at distance, strongest 12:00-16:00 over sunlit rock; none over water.
- Deep-canyon shadows: NOT black. Shadow side is lit by bounce from sunlit opposite wall: warm orange-pink #8A4A35 (floor) to #5C3A48 (cooler, from sky). Ambient from sky is blue #4A6FA0 at low weight. Ratio: sunlit : shade about 4:1 to 8:1 in stops, shadow terminator soft (penumbra 1-3 m at 100 m). Slot canyons: light beams (god rays) dust-lit, yellow shafts #FFD890 on the floor, glowing orange bounce ("Antelope" look) with dark blue-violet at the edges.
- Best time: 1-2 h after sunrise or before sunset (golden hour); late afternoon with low sun grazing cliffs brings out cross-bed relief and varnish. Midday looks flat.

## 5. Props realistically on such a course (real dimensions)
Racing marks (PVC-coated polyester inflatable, 650-1000 gsm, UV-stabilised, matte-satin):
- Tetrahedron mark: 3 m sides, 2.4 m high (src: Lomo); smaller 1.65 m or 0.75 m versions. Colours: fluorescent orange #FF5A1F, yellow #FFD400, red #D81E1E, white. Anchor line to a weight; slight lean; one flag/pennant.
- Cylinder mark: 1.2 x 0.8 m (src: 850 gsm PVC orange, strap handle) up to 1.5 x 0.9 m (yellow) and large 10 m x 1.6 m event tubes. Floating horizontal or upright, with a printed sponsor band and black text.
- Large turning-mark spheres / cubes: 1.5-2 m dia orange with black band; hold above the water with 20-30% submerged.
Navigation buoys: US lateral system. Red nuns and green cans on small plastic foam buoys, 0.6-1 m dia, with white/black numbers; yellow special-purpose "no-wake" cylinders (orange band with a diamond) 0.5-1 m; white buoys with orange diamond for exclusion zones and a small orange cross for "boats keep out". Reflective tape, bird-poop streak (grey-white) for realism.
Start/finish structures:
- Inflatable arch: 10-20 m span, 5-8 m high, 0.8-1.2 m thick tubes, white/red/black/blue sponsor print, tied off with 4-6 anchors; slight wobble in wind.
- Pontoon race-control tower: floating deck 6 x 12 m on tubular aluminium pontoons, 2-storey (3-6 m), flags, timing gantry, white fibreglass hull #E8E8E0 with blue tarps.
- Start line: line of 5-8 orange cylinder marks every 20-40 m, timer boat, red/green lights.
Floating jump ramp (boat/jetski shows): modular HDPE pontoon ramp, 6-10 m long, 3-4 m wide, 1.5-2.5 m rise, yellow/orange or blue/white painted plywood or fibreglass surface, black non-slip tread, side rails, mooring lines.
Floating docks / marinas (Lake Powell): modular concrete/foam pontoon docks 1.5-2.5 m wide, grey-weathered decking #A59A88 with galvanised rails, white fibreglass boats nested; fuel dock; marina cluster at coves; anchored buoys. Floating restrooms (white/tan pods), boat ramps (long concrete or asphalt strip running into water, left stranded when lake drops).
Houseboats: 46-75 ft (14-23 m) long, up to ~22 ft (6.7 m) beam (src), white fibreglass/aluminium, flat roofs with slides and awnings, 2 decks; shore-moored by anchor lines and cables to rocks, often stern-first on the beach.
Support/safety: white-hulled RIBs (grey tubes, 5-7 m), safety patrol boats with yellow flashing light, jet-ski rescue sleds; media boat with antennas; race-control pontoon.
Signage and markings: brown NPS wayside signs on poles (1 x 0.5 m); white "No Wake" signs on floating poles; mile-marker numerals painted white (0.5-1.5 m high) on cliff faces, typically "Mile 12" in red text; channel mile boards; cable bridges are rare - use a suspended steel catwalk or pedestrian rope walkway only in slot-canyon variants; power cable / water intake pipeline crossing (steel, 0.6-1.2 m diameter) and Glen Canyon bridge/dam on a larger race map. Avoid anything green except buoys.
Other: dead drift-log mats, white foam scum lines, litter-free, no trees. Tied-off kayaks and sandy campsites with tarps (tan/blue) on sandbars; small pit-stop barges with fuel drums.

## 6. Top 10 features that make it read as REAL (priority order)
1. Strong, sharp-topped white bathtub ring at a constant contour with water-height variation (the single most iconic Lake Powell tell).
2. Vivid cliff reflections in calm water with correct fresnel; colour of water tinted by the rock (jade/teal vs. deep blue).
3. Correct cliff form: tall vertical Navajo walls with big sweeping cross-bed arcs, ledges, alcoves, rounded rims (not noisy fractal terrain).
4. Long vertical desert-varnish streaks, thin at top, widening and feathering at the bottom.
5. Warm bounce light in shadows and a strong orange-vs-blue colour contrast between rock and sky/water; golden-hour lighting.
6. Talus/boulder fans and sand/beaches at cliff bases with proper power-law size distribution, half buried, with white coating on the lower half.
7. Realistic wake behaviour: long V wake with whitewater cusp, reflected cross-waves from the walls, calm vs. wind-roughened patches.
8. Atmospheric perspective: dust haze tint, softly layered far ridges, clean dry sky gradient, subtle heat shimmer.
9. Scale cues: houseboats, docks, boats, signage, and tiny people-sized props against 100+ m walls; marina clusters with grey docks and white boats.
10. Surface detail: sand ripples, dust on ledges, wet-line band at the waterline, small debris/foam lines, and total absence of green.
