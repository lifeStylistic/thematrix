# District-wide satellite takeoff (Google Earth)

Fills the surface quantities the planner needs (track SF, turf SF, court SF and EA) for every
campus in a district, using the Beynon athletic-facility takeoff method. Code: `src/takeoff/`.
Admin page: **Admin → Takeoffs**. CLI: `npm run dfp -- takeoff-kit | takeoff | osm-query`.

## Steps
1. **Find surfaces (optional).** Admin → Takeoffs → choose the district → enter the towns it covers
   (e.g. `Clovis; Fresno`, state `California`) → *Find in OpenStreetMap*. The browser asks the public
   Overpass API for every school and every mapped track / pitch in those towns, and matches schools to
   the planner's campuses by name. OSM outlines are drafts traced by volunteers (estimates,
   © OpenStreetMap contributors, ODbL), never measurements.
2. **Download the Google Earth kit (.kml).** One folder per campus, one sub-folder per planner surface,
   drawing instructions in each folder, a "fly here" pin per campus (when OSM found it), and the OSM
   drafts in the right folders. Open it in Google Earth Pro.
3. **Measure.** For each campus: read the imagery date from the status bar and type `imagery: 2024-05-10`
   into the campus folder's description. In each surface folder draw polygons (Add → Polygon):
   - Track: `Track outer edge` + `Track infield edge` (lanes = outer − infield), or one `Track lanes`
     polygon with a hole; `D-zone north`, `D-zone south`, `Runway`.
   - Turf: `Turf field` (whole carpet). Courts: `Tennis courts x4` (number of courts in the block).
   - Exchange zones, colored lanes, striping: add `subset` to the name (listed, never added).
   - Check each OSM draft against the imagery, fix it, then delete the word `unverified` from its description.
   - Indoor gym floors cannot be measured from imagery.
4. **Save** the top folder as KMZ (right-click → Save Place As) and upload it on the same page.
5. **Review** the table (proposed quantity, what it is made of, current quantity) and the *Check before
   saving* list (unclear names, overlaps that could double count, campuses not found, courts that look
   like more than one court). Download the takeoff CSV (takeoff-skill quantity schema) if needed.
6. **Save as proposed**, then **Approve** (here, or on each facility page). Only approved quantities
   price work. Approving replaces an older approved quantity in the same unit.

## Rules
- Measured quantities are `status: 'proposed'` with `measurement` metadata (method, surveyed /
  imagery_measured / geometry_calculated / estimated, imagery date, polygon count, source, date).
  The engine ignores proposed quantities (`assetQuantity`), so blank stays unknown until approved.
- Imagery-derived quantities are preliminary, not construction-grade. Areas are rounded to 10 SF
  (whole SF when every polygon is marked `status: surveyed`).
- Areas use a local projection on the WGS84 ellipsoid at each polygon's centre (error far below imagery accuracy).
- Matching: campus folders by name (exact token match, or a close unique match; "Clovis East" never
  matches "Clovis"), surface folders by name, otherwise the only surface of that type on the campus.
  A folder that contains campus folders is treated as a container.
- Claude cannot drive Google Earth Pro (desktop). It can build the kit, run the OSM pass, read the KMZ and
  prepare the review; James (or whoever measures) draws and saves in Google Earth Pro.

## From Claude Code (offline, before a district is imported)
```
npm run dfp -- parse private/clovis/Clovis.xlsx --district clovis-usd --name "Clovis Unified School District" --out private/clovis/bundle.json
npm run dfp -- osm-query --area "Clovis; Fresno" --state California      # run the query where OSM is reachable, save JSON
npm run dfp -- takeoff-kit private/clovis/bundle.json --osm private/clovis/overpass.json --out private/clovis/kit.kml
npm run dfp -- takeoff private/clovis/measured.kmz private/clovis/bundle.json --csv private/clovis/takeoff.csv
```
Keep district files in `private/` (git-ignored). Saving and approval happen on the site.
