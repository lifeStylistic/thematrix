# District Facility Matrix → planner mapping

Workbook tabs read by `src/import/facilityMatrix.ts`. Header rows are found by their first header, so
title rows above a table are fine. Every non-empty row is read.

| Tab | Column | Becomes | Notes |
|---|---|---|---|
| Setup | District / Owner Name | district name | `--name` overrides |
| Setup | Prepared By, Report Year Override | import metadata | |
| Sites | School / Site | campus (key = slug of the name) | required; rows without it are skipped |
| Sites | Address | campus address | blank never erases an existing address |
| Sites | Asset Type | surface category | Running Track, Synthetic Turf Field, Tennis Courts, Pickleball Courts, Gym Floor, Other |
| Sites | Company, Surface System | existing product (manufacturer, name) | kept verbatim; no catalog mapping is inferred |
| Sites | Colors, Texture | existing product details | |
| Sites | Year Installed / Resurfaced | lead component install year | |
| Sites | Expected Life Cycle (yrs) | lead component life | always status `placeholder` |
| Sites | Background Notes (internal) | internal note | administrators only |
| Inspection Log | Inspection Date, School / Site, Asset Type | inspection key | append-only |
| Inspection Log | Inspected By, Condition, Current Condition (summary), Recommendations | inspection | Condition: Good / Fair / Poor / Critical |
| Inspection Log | Work Type + cost columns | historical estimates | blank = unknown, 0 = genuine zero; inspection-year dollars; not quotations |
| Inspection Log | Priority Adjust (+/-) | priority adjustment | |
| Inspection Log | Inspection Report (file / link) | report reference | |
| Service History | Year, Date (optional), School / Site, Asset Type, Work Type, Performed By, Description, Cost (optional) | service record | append-only; blank cost = unknown |

Work types: Repair → repair, FastTrack (Wash & Restripe) → wash_restripe, Restripe Only → restripe,
Resurface → resurface, Replacement → replacement.

Not in the workbook (must come from James or measurement): surface quantities (SF/SY/LF/EA), product
mapping to the Tarkett catalog, confirmed life spans, prices.
