# Walkthrough — UI/UX Polish, SEO, Product Images, Logout & Security Hardening

This update completes a full visual, content, SEO, logout, and security pass across Haggle, keeping every price, rating, and listing grounded in verified data.

## What Changed

- **Visual & UX polish**: Removed leftover neon magenta/orange gradients on Search and Retailer Storefront buttons (now cohesive brand cobalt), fixed dark-on-cobalt button contrast across Product Detail and Alert actions (from ~1.7:1 to >7:1 with crisp white text), replaced decorative colored dots, sparkle/fire emojis, and inline style clutter with monochrome inline SVG icons and consistent hairline cards across Home, Search, Contact, Profile, Extension, and Platform pages.
- **Product images & details**: Filtered out non-product SVGs, star icons, arrows, and placeholder domains while preserving valid product photos; decoded HTML entities (`&amp;`, `&quot;`, numeric/hex entities); fixed cross-store offer mismatches; replaced the dark silhouette "Haggle" server fallback SVG with a clean transparent shopping-bag placeholder (`Photo unavailable`) that adapts to both light and dark themes; added a proper retailer `Referer` map in `/api/img`; hid `(0)` review counts on Product Detail pages; and refined category matching for `duopods` and MacBook sleeves/covers.
- **Logout button after sign-in**: Added a **Profile + Log out** control to the desktop header and mobile navigation drawer (synced with the Profile page Sign Out button). Signing out clears the local session/cache and revokes the token server-side so it cannot be reused.
- **SEO optimization**: Upgraded sitewide structured data in `public/index.html` to a `@graph` (`WebApplication` + `WebSite` + `SearchAction`), added per-route dynamic `<title>`, `<meta name="description">`, OpenGraph, Twitter, and canonical updates (with proper retailer brand capitalization such as `Tata CLiQ`, `AJIO`, `JioMart`), and injected dynamic `Product` structured data on `#/product/<id>` pages.
- **Extension bundle**: Rebuilt `public/downloads/haggle-companion-extension.zip` (v1.2.2) with the updated image filter in `extension/parser.js`.

---

# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 5
**Dependency Audit (`bun audit`)**: No vulnerabilities found (checked 87 packages).

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Session Revocation & Signing Algorithm | `server/auth.js`, `server/middleware/auth.js` | 202–268, 595; 7, 19 | Signing out only cleared browser storage; an old session token remained accepted until expiration, and token verification did not pin a single signing algorithm. | Medium | Fixed | Added unique token IDs (`jti`), pinned `HS256` on sign and verify, tracked signed-out tokens in a bounded expiry-pruned map, and wired `POST /api/auth/logout` to revoke the caller's token immediately. |
| Missing Browser Content Policy | `server/index.js` | 54 | Pages did not send a `Content-Security-Policy` header to restrict untrusted script, object, or base-URI origins. | Medium | Fixed | Added a baseline iframe-compatible `Content-Security-Policy` (`object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, restricted script/style/font/connect sources). |
| Profile Name Sanitization | `server/auth.js` | 528 | Profile name updates accepted raw control characters and unbounded lengths. | Low | Fixed | Stripped control/newline characters, collapsed whitespace, and clamped names to 100 characters before saving. |
| Alert Payload Allowlist | `server/routes/alerts.js` | 35–46 | Price-drop alert creation spread raw request object properties into persisted records. | Low | Fixed | Replaced object spreading with an explicit allowlisted object containing only validated alert fields. |
| Client Link & Image Validation | `public/js/recently-viewed.js`, `public/js/img.js` | 39, 74; 75 | Saved history links and remote product images needed strict scheme/format checks before rendering. | Low | Fixed | Restricted recently-viewed links to internal `#/` hash routes and rejected non-product SVGs and placeholder image domains across cards, galleries, wishlists, and comparisons. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Image Proxy Outbound Safety | `server/routes/images.js` | Accepts `https://` public domain names only, blocks IP literals/local/private/cloud-metadata ranges via DNS lookup, caps redirects (max 2) and size (5 MB), rejects SVG responses, and serves images with `nosniff` and `sandbox` CSP headers. |
| API Keys & Secrets | `server/auth.js`, `server/index.js` | Signing secrets and third-party API credentials stay in server environment variables; none are embedded in frontend code. |
| Response Headers | `server/index.js` | Sends `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Content-Security-Policy`. |
| HTML Output Escaping | `public/js/auth.js`, `public/js/product-card.js`, `public/js/pages/product.js` | Decoded product titles, brands, and user names are escaped before rendering into HTML templates. |

---

## PoC Verification

### Signed-Out Token Reuse
#### Summary
| Field | Value |
|---|---|
| Issue Type | Reusable Session Token After Logout |
| Impact | Medium |
| Affected File | `server/auth.js:243`, `server/auth.js:595`, `server/middleware/auth.js:19` |
| Test Scenario | Sign a session token with `signSessionToken()`, verify it passes `verifySessionToken()`, pass it to `revokeToken()`, then verify again and test an altered signing algorithm. |

#### How It Was Fixed
Every newly issued session token includes a unique `jti` signed with `HS256`. Calling `POST /api/auth/logout` extracts the Bearer token and stores its `jti` until expiry in a bounded map. Protected routes call `verifySessionToken()`, which rejects non-`HS256` tokens and any revoked `jti`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client sends `POST /api/auth/logout` with `Authorization: Bearer <token>` | Route reaches `server/auth.js:595` and calls `revokeToken(token)` |
| 2 | `revokeToken()` decodes the verified `jti` and expiration, storing it in `revokedTokenJtis` | Token ID marked revoked until expiry |
| 3 | Client replays `<token>` against any protected route (`server/middleware/auth.js:19`) | `verifySessionToken()` checks `isTokenRevoked(jti)` and throws; route responds with `401 Unauthorized` |

#### Conclusion
**Fix Verified** — Automated test suite (`tests/polish-security.test.js`) confirms revoked tokens and non-`HS256` tokens are rejected immediately.

### Content-Security-Policy Header Enforcement
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Content-Security-Policy Header |
| Impact | Medium |
| Affected File | `server/index.js:54` |
| Test Scenario | `curl -sI http://localhost:3000/` inspecting response headers. |

#### How It Was Fixed
Added a baseline `Content-Security-Policy` middleware allowing only self-hosted scripts/forms/base URLs plus Google Fonts and `cdn.jsdelivr.net`, while disallowing `<object>`/`<embed>` plugins (`object-src 'none'`) and preserving iframe preview compatibility.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Browser requests `/` | Request passes through security headers middleware at `server/index.js:54` |
| 2 | Response sets `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy` | Verified via `curl -sI http://localhost:3000/` |
| 3 | Live app renders cleanly in Chromium | Zero policy violations or broken resources observed |

#### Conclusion
**Fix Verified** — Response headers confirm the active policy while keeping fonts, charts, images, and iframe preview working.

### Unexpected Alert Fields & Unsafe History Links
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unfiltered Request Properties & Unchecked Client Links |
| Impact | Low |
| Affected File | `server/routes/alerts.js:35`, `public/js/recently-viewed.js:39` |
| Test Scenario | Submit extra unexpected keys to alert creation; store a `javascript:` URL in recently-viewed history. |

#### How It Was Fixed
`server/routes/alerts.js` constructs `safeAlertPayload` strictly from allowlisted fields. `public/js/recently-viewed.js` runs `sanitizeHashUrl()` so only `#/` internal hash paths are rendered.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unexpected property arrives in alert creation body | Ignored when constructing `safeAlertPayload` at `server/routes/alerts.js:35–46` |
| 2 | Non-`#/` link arrives in recently-viewed history | Rejected and replaced with safe internal product route by `sanitizeHashUrl()` |

#### Conclusion
**Fix Verified** — Only validated alert fields are stored and only internal `#/` links are rendered from client history.

## Verification Results
- **Automated Tests**: `npm test` — **168/168 passed, 0 failed**.
- **Dependency Audit**: `bun audit` — **No vulnerabilities found (87 packages checked)**.
- **Build & Syntax**: `compile_applet` succeeded; `node --check` passed on all modified JS modules.
- **Browser Visual Check (`playwright-cli`)**: Verified desktop (`1440×900`) and mobile (`390×844`) across Home, Tata CLiQ storefront, Product Detail (cobalt button contrast, `↓ All-Time Low`, no `(0)` reviews, `Product` JSON-LD present), Extension, Contact, logged-in header **Profile + Log out**, mobile drawer **Log out** (`106px` header / `12.6%` viewport), and Dark Mode. Clicking **Log out** cleared `haggle_token` and restored `Sign In`.

## Redeploy Note
Redeploy your Render service (`https://haggle-2mki.onrender.com/`) to publish these updated server headers, logout revocation, image proxy fallback, catalog cleanup, SEO metadata, and extension ZIP.
