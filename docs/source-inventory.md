# Source inventory

District source files are never committed. Keep them in `private/<district-slug>/` (git-ignored).

| District | File | Kind | Used for | Status |
|---|---|---|---|---|
| Clovis USD | District Facility Matrix workbook (.xlsx) | Sites, Inspection Log, Service History | campuses, surfaces, inspections, service history | Held privately by James; not yet imported to a live database |
| Northfield Unified (synthetic) | `src/demo/demoData.ts` | Code | demo, tests, previews | Synthetic; never production |

Pricing sources: none approved yet. The production catalog (`src/catalog/productionSeed.ts`) has work
scopes and two unapproved Beynon products with no prices.
