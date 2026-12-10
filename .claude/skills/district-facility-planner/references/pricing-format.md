# Price-book content format

Validated by `priceBookContentSchema` and `validatePriceBook` in `src/schema/index.ts`. Products and work
scopes live in the catalog (Admin → Products); the price book references them by id.

```json
{
  "baseYear": 2026,
  "escalationRate": 0.035,
  "items": [{
    "id": "trk-resurf", "scopeId": "track-resurface", "productId": null, "unit": "SF",
    "tierMode": "whole",
    "tiers": [{ "minQty": 0, "maxQty": 40000, "unitPrice": { "low": 0, "base": 0, "high": 0 } }],
    "lumpSum": null, "minimumCharge": null, "mobilization": null,
    "baseYear": 2026, "sourceDate": "YYYY-MM-DD", "sourceRef": "document name / quote number", "status": "approved"
  }],
  "bundleRules": [], "allowances": [], "deferralRules": [], "categoryDefaults": {}, "notes": ""
}
```

- `tierMode`: `whole` (the band containing the total prices every unit) or `marginal` (each band prices only its slice). Always explicit.
- `productId: null` applies to every product for that scope; a product-specific item wins.
- `low/base/high` is an uncertainty range, not a size band.
- Escalation runs once, from the item's `baseYear` to the year of work.
- Only enter approved prices with a source. Anything missing stays out and shows as unpriced.
