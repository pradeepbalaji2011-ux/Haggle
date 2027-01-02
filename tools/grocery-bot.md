# Haggle Grocery Bot

This operator tool runs on a trusted computer with a visible desktop. Use accounts and stores that allow automated price collection and public display. It does not make purchases. Changing delivery areas can also affect other devices signed into those accounts. Use dedicated accounts when possible.

## Set up once

1. Install Node.js 24. Extract the bot ZIP into a private folder. Open a terminal in that folder and run these commands.

   ```sh
   npm install
   npx playwright install chromium
   npm run grocery:login
   ```

2. Sign in directly on each retailer website. Finish any OTP or verification there. Choose the delivery area and press Enter in the terminal after each store is ready. Browser sessions stay in the local Chromium profile under `~/.haggle/grocery-profile`. Keep that folder private. Never upload or share it.

3. Set `GROCERY_PINS` to your chosen six-digit PINs, separated by commas. The default is 560102 in Bengaluru. Start with one PIN. For example, in Windows PowerShell run `$env:GROCERY_PINS="560102,560034"`. On macOS or Linux run `export GROCERY_PINS=560102,560034`.

4. Run `npm run grocery:preview`. It checks three catalogue searches per store and PIN without publishing. The bot only changes location when it finds one matching suggestion and the store then displays the exact PIN. If the site shows only a neighbourhood, requests verification, or hides the relevant price, the bot skips that check. Run the login command again to resolve expired sessions.

## Enable publishing

As Haggle's operator, generate a random 32-byte secret in a password manager. Add the same value as `GROCERY_BOT_TOKEN` to the Haggle hosting environment and your local bot environment. Restart the server to apply the variable. This separate upload token is for Haggle only. Never use a store password or share this token in chat. The bot sends prices only to https://www.haggledeals.in.

- `npm run grocery:once` runs one full scan.
- `npm run grocery:bot` runs now and again at 6 am India time each day while the computer is awake and the command is running. Stop with Ctrl+C. Keep the browser free for the bot. Avoid running multiple copies.

The bot reads visible product cards. Only the product name, pack, public product link, price, retailer, verified PIN, observation time and availability flags are sent. No login credentials, session cookies, saved address labels, or screenshots are uploaded. Visible membership deals, coupons and ambiguous listings are skipped. Account-specific prices without a visible label may still differ at checkout.

## Check results

Open https://www.haggledeals.in/grocery and expand **Price checks**. Store observations expire after 24 hours. City references are separate from PIN-based savings. The engine reports its latest checks at https://www.haggledeals.in/api/grocery/monitor.

To revoke access, stop the process, rotate or remove the upload token on Haggle and sign out of the dedicated browser profile on each store.
