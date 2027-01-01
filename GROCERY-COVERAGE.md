# Haggle grocery coverage

Checked 1 January 2027 UTC. [Grocery Compare](https://www.haggledeals.in/grocery) starts in HSR Layout, Bengaluru (560102) for new visitors. Shoppers can choose a neighbourhood, a city shortcut or a six-digit pincode. A shortcut selects a sample pincode, so customers should enter their own for a local comparison. The selection stays in browser storage.

## What the data supports

All 25 cities below appear in the [Zepto city sitemap](https://www.zepto.com/sitemap/city-categories.xml), [Blinkit FAQ](https://blinkit.com/faq) and [Instamart city list](https://www.swiggy.com/instamart/city/bangalore). City names include local aliases such as Bangalore, Mysore, Gurgaon, Vizag and Pondicherry. These city listings do not establish delivery to each address.

The table counts public price references at collection time. A dash means no verified price reference in this sample. The pincode count measures directory entries only. No retailer supplied address-level delivery guarantees.

| City | Pincodes mapped | Zepto | Blinkit | Swiggy Instamart |
|---|---:|---:|---:|---:|
| Bengaluru | 106 | 600 | — | 38 |
| Mumbai | 89 | 32 | — | — |
| Delhi | 98 | 32 | — | — |
| Hyderabad | 100 | 32 | — | — |
| Chennai | 57 | 32 | — | — |
| Pune | 55 | 32 | — | — |
| Kolkata | 79 | 32 | — | — |
| Ahmedabad | 33 | 32 | — | — |
| Gurugram | 34 | 32 | 120 | — |
| Noida | 17 | 32 | — | — |
| Jaipur | 31 | 32 | — | — |
| Kochi | 70 | 32 | — | — |
| Lucknow | 43 | 32 | — | — |
| Visakhapatnam | 37 | 32 | — | — |
| Vijayawada | 11 | 32 | — | — |
| Surat | 15 | 32 | — | — |
| Indore | 16 | 32 | — | — |
| Mysuru | 29 | 32 | — | — |
| Chandigarh | 24 | 32 | — | — |
| Coimbatore | 96 | 32 | — | — |
| Dehradun | 35 | 32 | — | — |
| Thiruvananthapuram | 132 | 32 | — | — |
| Faridabad | 20 | 32 | — | — |
| Bhubaneswar | 31 | 32 | — | — |
| Puducherry | 23 | 32 | — | — |

### Findings

- The Bengaluru sample includes 600 Zepto references across 14 departments and 38 Instamart references. Bengaluru has 14 named shortcuts. [Zepto's Bengaluru page](https://www.zepto.com/delivery-in-bengaluru) lists multiple localities. Even within a pincode, delivery depends on the store and street.
- Zepto published identical sets of 32 milk listings for all 25 cities. Each city was checked separately. Treat these as public catalogue references. For example, the 500 ml Amul Taaza fresh milk pouch and 1 L homogenised carton are separate products.
- [Blinkit category pages](https://blinkit.com/sitemaps/dc_categories.xml) reported Gurugram as the default locality. The 120 accepted rows are limited to Gurugram. [Instamart](https://instamart.in/) returned Doddakannelli, Bengaluru even through a Mumbai link. Those prices are limited to Bengaluru. Source URLs and UTC collection times are recorded in server/grocery-city-seed.json.
- Direct price endpoints returned HTTP 202 challenges or HTTP 403 responses during investigation. A blocked request cannot establish stock or serviceability. Full local coverage requires reliable authorised price, stock and serviceability data from each retailer or a licensed provider.

## How comparisons work

- The app sends a pincode on every grocery search and item request. National observations are excluded from these requests. Only known Bengaluru neighbourhoods have approximate search coordinates. Unknown locations never use central Bengaluru as a fallback.
- Public city listings show the store and pack. They are excluded from lowest price, price history and savings. Pages refresh on demand after an hour. A challenge pauses that public source for an hour. References disappear after 24 hours unless refreshed. Each source can change its markup or decline requests.
- Local observations expire after 24 hours. Results from neighbourhood coordinates are labelled nearby. An exact pincode observation takes precedence. A fresh explicit non-delivery report removes that store, and three such reports show an unavailable message. Delivery reports expire after six hours. Empty results, timeouts and unmapped areas have separate messages.
- A positive observation establishes evidence of an offer at a pincode. Customers must still confirm the final price, fees, stock and delivery for their address in the retailer app.

## Operating the local price feed

Check [HSR Layout coverage](https://www.haggledeals.in/api/grocery/location?pincode=560102) and [price counts](https://www.haggledeals.in/api/grocery/status?pincode=560102). The counts separate pincode observations, nearby observations and city references. Multiple observations can describe one product.

Send authenticated JSON to POST `/api/grocery/ingest` with the server's `CATALOG_INGEST_TOKEN` as a Bearer token. Keep it private. Use verified observations only.

| Array | Fields per entry | Batch limit |
|---|---|---:|
| items | storeId, pincode, name, unit, positive INR price, buyUrl, updatedAt (ISO 8601), optional category slug, image and mrp | 500 |
| coverage | storeId, pincode, available (boolean), updatedAt (ISO 8601) | 300 |

Use store IDs `zepto`, `blinkit` and `instamart`. Send explicit coverage only when the store has checked that pincode. An item being out of stock does not imply the store cannot deliver. Use the actual observation time to prevent refreshing old prices. Check the returned accepted and coverageAccepted counts. Configure persistent DATA_DIR storage for observations and coverage reports. Batches must also fit the server’s 256 KB JSON request limit. The current store retains up to 20,000 recent offer records. A full nationwide feed would require indexed persistent storage and a higher capacity.

For individual checks, trusted operators can use [Haggle Companion](extension/README.md) version 1.2.5 on supported listing pages. The optional manual field attaches the pincode selected at the store. Automatic sync remains unlocated.

## Data attribution

The 1,281 pincode associations are a filtered subset of [GeoNames Indian postal codes](https://download.geonames.org/export/zip/IN.zip), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Haggle filtered by prefix and district, grouped by metro and normalised names. Postal districts can include outlying places or omit parts of a metro. This directory is a lookup aid and has no delivery boundaries.
