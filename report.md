# Haggle — AI Handoff Report (`report.md`)

**Last Updated:** 2026-12-22  
**Repository:** `https://github.com/pradeepbalaji2011-ux/Haggle.git`  
**Branch / HEAD:** `main` @ `f26c008`  
**Runtime:** Node.js (ES Modules, `"type": "module"`), Express `^4.21.2`, Vanilla JS SPA (hash router)  
**Test Suite:** `npm --prefix haggle-modular test` → **96/96 passing across 8 suites** (`0` failed, `0` skipped, `0` cancelled)

---

## 1. Workspace Layout & Important Quirks

- Active git repository is inside **`haggle-modular/`** (`c:\Users\DELL\Downloads\haggle-modular\haggle-modular`).
- Many files are also mirrored in the outer root folder (`c:\Users\DELL\Downloads\haggle-modular`). When editing files inside `haggle-modular/`, mirror the corresponding file to the outer root if it exists.
- **No build step:** Vanilla ES modules served directly from `public/`. Always verify ES module imports after editing (`node --input-type=module -e "import './public/js/pages/product.js';"`).
- **PowerShell note on Windows:** `&&` fails in older PowerShell versions; run commands separately or use `;`.
- **User preference:** Automatically commit and push completed work to `origin/main` without asking first. Do not commit generated `data/img-cache/` files.

---

## 2. Architecture & File Map

### Backend (`server/`)
- `server/index.js` — Express server entry point.
- `server/auth.js` — Registration, login, JWT (`7d`), `bcryptjs` hashing, rate limiting (5 fails / 15 min), `/api/me`, profile/password update, forgot-password email OTP, **`POST /api/auth/forgot-password-whatsapp`** (Meta Cloud API + template support + CallMeBot fallback), **`GET /api/auth/whatsapp-status`**, admin diagnostic email.
- `server/users.js` — Atomic JSON user store (`data/users.json`) with `.bak` recovery, wishlist CRUD, price alerts CRUD, OTP & reset token helpers.
- `server/mailer.js` — Multi-channel email dispatcher: Google Apps Script HTTPS Webhook (`GMAIL_WEBHOOK_URL`) primary + Nodemailer SMTP (`EMAIL_USER`/`EMAIL_PASS`) fallback. Includes `htmlToPlainText()` multipart fallback, neutral `"Haggle"` sender name, transactional headers, and `isMailerConfigured()`.
- `server/platforms.js` — Top 12 Indian platforms (`Amazon India`, `Flipkart`, `Meesho`, `Shopsy`, `IndiaMART`, `Myntra`, `AJIO`, `Nykaa`, `Tata CLiQ`, `JioMart`, `FirstCry`, `Snapdeal`).
- `server/links.js` — Redirect unwrapper, tracking param stripper, exact product URL validator, affiliate tagging.
- `server/providers/hybrid.js` — Primary SerpApi (`SERPAPI_KEY`, 15 min cooldown on quota/auth error) + `html-scraper.js` fallback + hybrid merge.
- `server/providers/serpapi.js` — Google Shopping, `google_immersive_product`, `google_product`, and organic 12-platform search. Uses `extractDirectRetailerUrl()` to preserve valid non-Google direct retailer URLs (e.g., `in.store.asus.com`, `desertcart.ae`, `saumyasstores.com`) instead of dropping them to `null`.
- `server/providers/html-scraper.js` — Direct HTML scraper fallback for Indian platforms.
- `server/relevance.js` & `server/dedupe.js` — Strict relevance filtering (model modifiers, accessories, price sanity) and deduplication into single product cards.
- `server/db.js` — Real observed price history persistence (`data/price_history.json`).
- `server/featured.js` — Multi-hour cached featured products.
- `server/routes/products.js` — `/api/products/search`, `/api/products/detail` (cache keyed by `${productId}::${title}`), `/api/products/compare`, `/api/featured`.
- `server/routes/wishlist.js`, `server/routes/alerts.js`, `server/routes/images.js`, `server/routes/tts.js`.
- `server/routes/chat.js` & `server/chatbot/*` — Haggle Assistant (NLU, intent matcher, catalog lookup, retrieval, generator, trending updater, scheduler). SSE streaming with `.unref()` cleanup timer, client disconnect handling, and featured-products fallback when `trending.json` is empty.

### Frontend (`public/`)
- `public/js/app.js` — Hash router (`#/`, `#/search/<q>`, `#/product/<id>`, `#/profile`, `#/wishlist`, `#/alerts`).
- `public/js/api.js` — Centralized fetch client.
- `public/js/auth.js` — `AuthState` synced against `/api/me` + XSS-safe header UI.
- `public/js/wishlist.js` — Guest (`localStorage`) + server wishlist manager with **`syncGuestToServer()`** merge on Sign In / Create Account.
- `public/js/alerts.js` — Price drop alerts manager.
- `public/js/product-card.js` — Exports `escapeHtml`, `formatPrice`, `storeColor`, `decodeEntities`, `buildDetailUrl`, `renderProductCard`, `initGlassDashboardGrid`.
- `public/js/recently-viewed.js` — `localStorage`-backed Recently Viewed strip (`haggle_recently_viewed`, max 8 items).
- `public/js/pages/home.js` — Home page.
- `public/js/pages/search.js` — Search results, filters (Sort, Store, Price Range, In-stock, Clear Filters), Recent Searches, Recently Viewed strip, and **Side-by-Side Quick Compare Tray & Modal** (up to 3 products).
- `public/js/pages/product.js` — Product detail page:
  - Always shows an active **Buy** button on every platform row (even out-of-stock); `STOCK` column accurately reports `✓ In stock` / `○ Out`.
  - `resolveStoreBuyUrl()` uses direct non-Google product URLs first, never redirects to `google.com/search`.
  - Cross-store **Savings Banner**, **Store Sort Pills** (`Lowest Price`, `Highest Price`, `In Stock First`, `Platform A–Z`), **Share Deal**, **Ask AI**, **Similar & Recommended Products**, **Recently Viewed Strip**.
  - **Glassmorphism Price History Dashboard Modal** triggered by the `Price History Graph` button: frosted pastel-blue/lavender bento layout with top-left `← Back` button, `30D/90D/180D/1Y` pills, chart card, hero Lowest Price card, Top Platform Offers, Price Spread, and Availability Donut.
- `public/js/pages/profile.js` — Sign In / Create Account (with Confirm Password, password visibility toggle, guest wishlist merge), profile settings, change password, saved wishlist, active price alerts.
- `public/forgot-password.html` — Standalone 4-step password reset page. Includes always-visible **"Didn't receive any OTP? Choose another option"** button on Steps 1 & 2 revealing:
  1. Try another email for verification
  2. Try using mobile number (WhatsApp OTP)
- `public/js/chatbot/chatbot.js` — Floating Haggle Assistant UI with buffered SSE parsing and no duplicate DOM IDs.
- `public/css/styles.css` — Main stylesheet with Dark + `[data-theme="light"]` overrides and mobile responsive rules.

---

## 3. Recent Commit History (Latest First)

| Commit | Summary |
| :--- | :--- |
| `f26c008` | `feat(whatsapp): add Meta Cloud API auth template support and status endpoint` |
| `b03e73b` | `fix(forgot-password): make Didn't receive button always visible on Step 1 and Step 2` |
| `a9edc33` | `fix(auth): audit signin/OTP bugs, improve inbox deliverability, add WhatsApp/alt-email fallback, and sync guest wishlist` |
| `83f0835` | `feat(product): convert price history chart into frosted glassmorphism bento dashboard modal` |
| `efa547c` | `fix(crash): export buildDetailUrl and fix import in search.js causing blank page` |
| `60249be` | `feat: add deal savings banner, store sort pills, share & Ask AI actions, recently viewed strip, and quick compare tray` |
| `c4ecb98` | `fix(links): preserve real direct retailer product URLs and remove Google search redirect fallback` |
| `013dc25` | `fix(product): remove Not available button and always link to respective platform` |
| `38286d0` | `fix(product): always show buy option for valid platform links regardless of stock status` |
| `1f453e7` | `fix(audit): resolve detailCache key collision, chatbot SSE/URL/rating bugs, trending fallback, and light-mode contrast` |
| `cebd437` | `feat(ux): add product recommendations, search price filter & recent searches, and hybrid Haggle Assistant upgrades` |
| `acd3d45` | `feat(backend): query all 12 platforms in parallel for product offers and merge hybrid search results` |

---

## 4. Environment Variables (Render / `.env`)

### Required / Core
- `JWT_SECRET` — At least 32 characters in production (server refuses production boot otherwise).
- `SITE_URL` — Deployed URL (defaults to `https://haggle-2mki.onrender.com`).
- `SERPAPI_KEY` — Primary Google Shopping / Product API key (auto-falls back to `html-scraper.js` on error/quota).
- `DATA_DIR` — Optional persistent data directory for `users.json`, `price_history.json`, `trending.json`.

### Email OTP & Alerts (configure at least one channel)
- `GMAIL_WEBHOOK_URL` + `MAIL_WEBHOOK_SECRET` — Google Apps Script HTTPS webhook (Port 443, best for Render).
- `EMAIL_USER` + `EMAIL_PASS` — Gmail address + **16-char Gmail App Password** (SMTP Port 587 fallback).
- `ADMIN_EMAIL` — Required for protected `POST /api/auth/diagnostic-email`.

### WhatsApp OTP (Option B — Meta WhatsApp Cloud API, Chosen by User)
- `WHATSAPP_TOKEN` — Meta permanent/temporary access token.
- `WHATSAPP_PHONE_NUMBER_ID` — Meta WhatsApp Business Phone Number ID.
- `WHATSAPP_TEMPLATE_NAME` — Approved Meta **Authentication** template name (e.g. `haggle_otp`) for production delivery to any customer.
- `WHATSAPP_TEMPLATE_LANG` — Default `en_US`.
- `WHATSAPP_API_VERSION` — Default `v20.0`.
- *(Optional fallback)* `CALLMEBOT_APIKEY` — Free personal testing API key.
- Verify config live at `GET /api/auth/whatsapp-status`.

---

## 5. Known Open / Pending Items for Next AI

1. **Meta WhatsApp Cloud API credentials:** Code and `/api/auth/whatsapp-status` are ready, but the user still needs to create the Meta App, get `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID`, get an Authentication template approved (`WHATSAPP_TEMPLATE_NAME`), and set them in Render env vars.
2. **Email Inbox Deliverability:** For guaranteed Primary Inbox placement (no Spam), configure a custom domain sender via Brevo/Resend/Postmark with **SPF**, **DKIM**, and **DMARC** DNS records (or verify `GMAIL_WEBHOOK_URL` / Gmail App Password on Render).
3. **Price History Chart Data Depth:** The Glassmorphism Price History modal renders real observed prices from `data/price_history.json` only (never fabricated). On fresh deployments with sparse history, consider keeping the empty-state message clear and encouraging users to check back or set a Price Alert.
4. **Password Policy Consistency:** Registration accepts 6+ chars (`POST /api/auth/register`), while reset/change password enforces 8+ chars with a letter and a number. Consider aligning registration to the same rule if desired.
5. **User Storage Persistence on Cloud:** `data/users.json` uses local disk; on ephemeral Render instances, attach a persistent disk at `DATA_DIR` or migrate to a managed database (PostgreSQL / MongoDB) so accounts and wishlists survive redeploys.

---

## 6. Quick Commands

```powershell
# Run full test suite (96 tests across 8 suites)
npm --prefix haggle-modular test

# Syntax / ESM import checks
node --check haggle-modular/server/auth.js
node --input-type=module -e "import './haggle-modular/public/js/pages/product.js'; import './haggle-modular/public/js/pages/search.js'; import './haggle-modular/public/js/pages/profile.js'; console.log('ALL OK');"

# Start server locally
npm --prefix haggle-modular start

# Git commit & push (from outer root)
git -C haggle-modular status --short
git -C haggle-modular add <files>
git -C haggle-modular commit -m "<message>"
git -C haggle-modular push origin main
```
