# Haggle Companion (Chrome Extension)

A lightweight Manifest V3 companion extension (the same crowdsourcing model used by BuyHatke and Keepa) that reads **real product prices, titles, images, ratings, and direct URLs** from your own browser session across all **12 Indian retailers**—avoiding cloud datacenter bot blocks—and syncs them into Haggle's verified product catalog (`POST /api/products/catalog/ingest`).

## Supported Retailers
Amazon India, Flipkart, Myntra, AJIO, Tata CLiQ, JioMart, Nykaa, Meesho, Shopsy, Snapdeal, FirstCry, and IndiaMART.

## 1. Set the server token
Generate a random token (at least 16 characters) and add it to your Haggle server environment:

```env
CATALOG_INGEST_TOKEN=your_random_32_char_secret_here
```

Restart your Haggle server after setting it. (Without this token, the ingestion endpoint stays locked.)

## 2. Load the extension in Chrome / Edge / Brave
1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this `extension/` folder.

## 3. Connect it to Haggle
1. Click the **Haggle Companion** icon in your toolbar.
2. Open **Connection settings**:
   - **Haggle Server URL**: your running Haggle URL (e.g. `https://ais-dev-tzin2xw2ti4ykaneuwvi65-689098973925.asia-east1.run.app` or `http://localhost:3000`).
   - **Ingest Token**: paste the same `CATALOG_INGEST_TOKEN` you set on the server.
   - Leave **Auto-sync** checked to index prices passively as you shop.
3. Click **Save & test**.

## Privacy & Data Honesty
- Reads only public product details (name, price, image, rating, link) on the 12 supported shopping domains.
- Never reads cookies, login tokens, payment info, or browsing history on any other site.
- Never fabricates missing prices or ratings.

## Local grocery prices in version 1.2.5

For an authorised manual sync, select the delivery area in Zepto, Blinkit or Instamart first. Confirm the exact pincode there, then open Companion on a listing page. Enter the same pincode in the popup and choose **Sync this page**. Companion reads the visible cards again. It skips cards without a clear price or pack size. Check the accepted count and the pincode status on Haggle.

The optional field is cleared when the popup closes. Automatic sync does not attach a pincode. Do not share a personal address, login, cookies or retailer credentials with Haggle. Only trusted operators should have the server ingest token.
