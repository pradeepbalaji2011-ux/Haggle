# Haggle mobile layout audit

At 375 × 812, the original header used about 210 pixels before the first shopping content. The revised home header uses about 110 pixels. The most common shopping shortcuts sit in a 62-pixel bottom bar with extra room for the device safe area. The mobile layout applies through 768 CSS pixels.

## Findings and fixes

| Area | Finding | Change |
| --- | --- | --- |
| Navigation | Marketing copy, five small icons and a clipped navigation strip competed with search. The floating assistant covered prices. | Kept the logo, alerts, theme, menu and search above the content. Added Home, Deals, Grocery, Saved and Ask below it. Store links remain in the menu. |
| Home | The banner occupied most of the first screen. Category labels ran off the edge. The next button disappeared on narrow screens. | Put the headline and action beside the photo. Made all eight categories visible, paired the previous and next controls, and grouped the nine retailer logos into three columns. |
| Search and stores | Duplicate searches, tall filters and stock badges competed with comparison controls. | Showed a single relevant search box, arranged the filters in two columns and moved comparison buttons below the price. Fixed overflow in the retailer switcher at 320 pixels. |
| Comparisons | The selection panel obscured the results. Two products stacked vertically. | Put removable selections above the shortcuts and aligned two offers side by side. Swipe to see a third on small phones. |
| Product and assistant | Oversized images pushed prices below long titles. The Ask Assistant button relied on an obsolete accessible label. | Limited image height while preserving the full title and the image aspect ratio. Fixed the chat trigger and gave chat the whole mobile viewport. |
| Grocery | The store search and site search competed. A 260-pixel gap separated the location notice from results. City listings added a very long scroll. | Kept local search, availability and pincode controls together. Removed the gap and made additional city listings expandable. The local dairy example went from about 15,480 to 2,206 pixels of main content when collapsed. Counts and heights depend on available listings. |
| Forms and legal pages | The legal header clipped Explore Deals at 320 pixels. Small text fields could trigger automatic zoom. | Simplified the narrow legal header, enlarged text inputs and increased the size of common tap targets. |

## Verification

The Playwright check passed 144 layout combinations in touch-enabled Chromium. It covers 320, 360, 375, 390, 412, 430, 640, 768 and 1024 CSS pixels on home, deals, search, product, retailer, grocery, dairy, grocery item, wishlist, alerts, sign-in, contact, extension, password reset, privacy and terms.

Interaction checks cover the mobile menu, store links, Escape, theme switching, chat, product questions, grocery navigation, Bengaluru area selection, the shopping list, two- and three-product comparison and clearing the selection. The layout run blocks third-party photos and sign-in, and intercepts the product chat request after the question appears. It exercises fallback rendering. It does not validate retailer feeds, chat answer quality, authenticated accounts or physical iOS and Android devices.

## Running the checks

Run the app locally with the seed catalogue, install Playwright Chromium if needed, and run `node verify-responsive.js`. The default server is `http://localhost:3000`. Set `SITE` for another local URL, `CHROMIUM_PATH` for a system browser or `SCREENSHOTS` for a screenshot directory. Run `npm test` separately for the application tests.
