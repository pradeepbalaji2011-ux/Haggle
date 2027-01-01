/**
 * server/chatbot/knowledge.js — Verified Haggle Platform Knowledge Base
 *
 * Strictly truthful answers about Haggle, its 12 supported Indian platforms,
 * Chrome Extension, installable web app (PWA), price history, alerts,
 * wishlist, Google sign-in, support email, privacy/terms, and conversational intents.
 * Zero fabricated claims, zero WhatsApp sign-in references.
 */

import { readFileSync } from 'node:fs';
import { TOP_PLATFORMS } from '../platforms.js';

const SUPPORT_EMAIL = 'haggledeals26@gmail.com';
const EXTENSION_VERSION = JSON.parse(readFileSync(new URL("../../extension/manifest.json", import.meta.url))).version;

export function buildPlatformSummaryLines(stats = null) {
  const byPlatform = stats?.byPlatform || {};
  return TOP_PLATFORMS.map(p => {
    const count = Number(byPlatform[p.id] || 0);
    const countLabel = stats ? (count > 0 ? ` — ${count.toLocaleString('en-IN')} products` : ' — live search') : '';
    return `• **${p.name}** (${p.category})${countLabel}`;
  }).join('\n');
}

export function detectKnowledgeTopic(rawQuery = '') {
  const q = String(rawQuery || '').toLowerCase().trim();
  if (!q) return null;

  // Conversational short intents
  if (/^(hi+|hello+|hey+|hlo|namaste|vanakkam|hola|sup|yo|good\s+(morning|afternoon|evening)|greetings?)[!.?\s]*$/i.test(q)) {
    return 'greeting';
  }
  if (/^(thanks?|thank\s+you|thx|ty|tysm|appreciate\s+it|great\s+help|awesome|nice)[!.?\s]*$/i.test(q)) {
    return 'thanks';
  }
  if (/^(bye+|goodbye|see\s+ya|cya|take\s+care|exit|quit)[!.?\s]*$/i.test(q)) {
    return 'goodbye';
  }

  // Supported platforms / stores list (check before "contact" so "stores does Haggle support" matches cleanly)
  if (/\b(which|what|all|list|supported|connected|how\s+many)\s+(stores?|platforms?|sites?|retailers?|websites?)\b/i.test(q) ||
      /\b(stores?|platforms?|sites?|retailers?)\s+(do\s+you|does\s+haggle|are\s+supported|supported|covered|tracked)\b/i.test(q)) {
    return 'platforms';
  }

  // Contact & Support
  if (/\b(contact|customer\s+support|haggle\s+support|support\s+(email|team|form|page)|need\s+support|email|reach\s+out|feedback|bug|report\s+(a\s+)?(bug|issue|wrong\s+price)|complaint|customer\s+care|help\s*desk|mail)\b/i.test(q)) {
    return 'contact';
  }

  // Chrome Extension
  if (/\b(extension|chrome\s+ext|browser\s+ext|companion|zip|load\s+unpacked|turbo\s+mode|auto[- ]?check)\b/i.test(q)) {
    return 'extension';
  }

  // Downloadable Web App / PWA
  if (/\b(pwa|web\s*app|install\s+(haggle|app)|download\s+(haggle|app)|home\s+screen|mobile\s+app|android\s+app|ios\s+app|iphone\s+app|desktop\s+app)\b/i.test(q)) {
    return 'pwa';
  }

  // Sign in / Account / Auth / WhatsApp removal clarity
  if (/\b(sign\s*in|log\s*in|login|account|google\s*(oauth|login|sign\s*in|account)|oauth|whatsapp|otp|password|delete\s+account|logout|sign\s*out|profile)\b/i.test(q)) {
    return 'account';
  }

  // Price Alerts & Email Notifications
  if (/\b(price\s+alert|target\s+price|notify|notification|drop\s+alert|email\s+alert|track\s+(a\s+)?product|how\s+(do|to)\s+i?\s*track)\b/i.test(q)) {
    return 'alerts';
  }

  // Wishlist & Recently Viewed
  if (/\b(wishlist|wish\s*list|saved\s+item|save\s+(a\s+)?product|favourite|favorite|bookmark|recently\s+viewed|heart)\b/i.test(q)) {
    return 'wishlist';
  }

  // Price History, Charts, Deal Score & Buy Signals
  if (/\b(price\s+history|price\s+chart|price\s+graph|deal\s+score|price\s+assessment|how\s+(are|do).*history|all[- ]?time\s+low|buy\s+signal)\b/i.test(q) &&
      !/(?:of|for)\s+[a-z0-9]{3,}/i.test(q.replace(/\b(haggle|a\s+product|products?)\b/gi, ''))) {
    return 'price_history_faq';
  }

  // Privacy / Terms / Legal / Safety / Legit / Commission
  if (/\b(privacy|terms(\s+of\s+service)?|legal|data\s+safety|sell\s+my\s+data|cookies?)\b/i.test(q)) {
    return 'privacy_terms';
  }
  if (/\b(affiliate|commission|how\s+does\s+haggle\s+make\s+money|is\s+haggle\s+free|pricing|cost\s+to\s+use|subscription|ads?|sponsored)\b/i.test(q)) {
    return 'business_model';
  }
  if (/\b(safe|legit|trust|fake|scam|verified|authentic|does\s+haggle\s+sell|direct\s+link|buy\s+directly|delivery\s+by\s+haggle|return\s+to\s+haggle)\b/i.test(q)) {
    return 'trust_safety';
  }

  // Price Accuracy / Sync / Different Price on Retailer Site
  if (/\b(wrong\s+price|different\s+price|price.{0,12}(different|wrong|mismatch|outdated|not\s+matching)|price\s+mismatch|outdated|how\s+often.*updat|refresh|stale|real\s+price|live\s+price)\b/i.test(q)) {
    return 'accuracy';
  }

  // Dark mode / Theme / Currency / Language
  if (/\b(dark\s+mode|light\s+mode|theme|currency|inr|rupee|usd|dollar|language|hinglish)\b/i.test(q)) {
    return 'preferences';
  }

  // About Haggle / How to use / Capabilities / Who are you
  if (/\b(what\s+is\s+haggle|about\s+haggle|how\s+(does\s+haggle|to\s+use\s+haggle|do\s+i\s+use)|who\s+are\s+you|what\s+can\s+you\s+do|your\s+features?|capabilities|help\s+me|guide|tutorial|haggle\s+bot|haggle\s+assistant)\b/i.test(q)) {
    return 'about_haggle';
  }

  return null;
}

/**
 * Generates a structured, verified Haggle knowledge-base response.
 */
export function buildKnowledgeResponse(topic, stats = null, userQuery = '') {
  const totalProducts = Number(stats?.totalProducts || 0);
  const countText = totalProducts > 0 ? `${totalProducts.toLocaleString('en-IN')}` : 'hundreds of';

  switch (topic) {
    case 'greeting':
      return {
        text: `Hi! I'm **Haggle Assistant**, your shopping guide for comparing real prices across **top Indian stores**.\n\nI can help you:\n• Check live & catalog prices (${countText} tracked listings right now)\n• Inspect real product specifications, RAM, storage, battery, material & colors\n• Compare offers across stores and spot price history trends\n• Answer anything about Haggle — alerts, wishlist, extension, web app, or support\n\nWhat are you looking for today?`,
        spokenSummary: "Hi, I'm Haggle Assistant. Ask me about any product, price, spec, or Haggle feature.",
        actionLinks: [
          { label: 'Browse Deals', href: '#/deals' },
          { label: 'Price Alerts', href: '#/alerts' }
        ],
        chips: [
          { label: 'Biggest deals', msg: 'What are the best deals right now?' },
          { label: 'Catalog overview', msg: 'How many products are in Haggle?' },
          { label: 'How Haggle works', msg: 'How do I use Haggle?' }
        ]
      };

    case 'thanks':
      return {
        text: `Happy to help! Let me know if you want to compare another product, check specs, or set a target price drop alert.`,
        spokenSummary: 'Happy to help! Let me know what you want to compare next.',
        actionLinks: [],
        chips: [
          { label: 'Trending today', msg: "What's trending today?" },
          { label: 'Best deals', msg: 'What are the best deals right now?' }
        ]
      };

    case 'goodbye':
      return {
        text: `See you soon! Bookmark or install Haggle anytime you want to double-check a price before buying.`,
        spokenSummary: 'See you soon! Happy smart shopping on Haggle.',
        actionLinks: [],
        chips: [
          { label: 'Install Haggle app', msg: 'How do I install the Haggle web app?' }
        ]
      };

    case 'about_haggle':
      return {
        text: `**Haggle** is a free Indian price-comparison and tracking platform covering **top Indian retailers** — with zero ads, zero sponsored rankings, and zero fake prices.\n\n**How to use Haggle:**\n1. **Search** any product, brand, or model (or browse a store directly from the homepage).\n2. **Compare Prices** side-by-side across retailers that carry the same listing.\n3. **Inspect Specs & Price Assessment** on every product page, including observed price history and real savings.\n4. **Set a Price Alert** to get an email notification when the price drops to your target.\n5. **Buy Directly** on the official retailer site via the store link.\n\nRight now, the verified catalog holds **${countText} priced listings**, and search checks live retailers in real time.`,
        spokenSummary: 'Haggle compares real prices, specs, and observed price history across top Indian retailers for free.',
        actionLinks: [
          { label: 'Browse Deals', href: '#/deals' },
          { label: 'Chrome Extension', href: '#/extension' },
          { label: 'Contact Support', href: '#/contact' }
        ],
        chips: [
          { label: 'Supported stores', msg: 'Which stores does Haggle support?' },
          { label: 'Set a price alert', msg: 'How do I set a price alert?' },
          { label: 'Catalog overview', msg: 'How many products are in Haggle?' }
        ]
      };

    case 'platforms':
      return {
        text: `**Top Supported Indian Retailers on Haggle:**\n\n${buildPlatformSummaryLines(stats)}\n\nClick any retailer below to browse its verified catalog directly, or ask me like *"Show products on Flipkart"* or *"Cheapest item on IndiaMART"*.`,
        spokenSummary: 'Haggle supports top Indian retailers including Amazon India, Flipkart, Myntra, AJIO, Tata CLiQ, JioMart, Nykaa, Meesho, Shopsy, Snapdeal, FirstCry, and IndiaMART.',
        actionLinks: [
          { label: 'Amazon India', href: '#/platform/amazon' },
          { label: 'Flipkart', href: '#/platform/flipkart' },
          { label: 'AJIO', href: '#/platform/ajio' },
          { label: 'Myntra', href: '#/platform/myntra' },
          { label: 'Tata CLiQ', href: '#/platform/tatacliq' },
          { label: 'IndiaMART', href: '#/platform/indiamart' }
        ],
        chips: [
          { label: 'Flipkart products', msg: 'Show products on Flipkart' },
          { label: 'IndiaMART products', msg: 'Show products on IndiaMART' },
          { label: 'Catalog overview', msg: 'How many products are in Haggle?' }
        ]
      };

    case 'extension':
      return {
        text: `**Haggle Price Sync Companion (v${EXTENSION_VERSION})** is our Chrome/Edge extension that helps verify real store prices as you browse:\n\n• **One-click page sync** — capture the live price on any of our top supported Indian retailers\n• **Automatic round-robin queue** — checks queued catalog products with store-safe spacing and CAPTCHA pause\n• **Local grocery prices** — enter the delivery pincode selected at the store for a manual sync.\n• **Catalog counters** — displays both price checks synced by you and unique listings in the Haggle catalog\n\n**How to install:**\n1. Open **Extension** in Haggle's top menu and download the ZIP.\n2. Unzip the folder, open \`chrome://extensions\`, and turn on **Developer mode**.\n3. Click **Load unpacked** and select the unzipped folder. For an update, extract into the same folder and click **Reload** on the extension card.`,
        spokenSummary: `Haggle Price Sync Companion version ${EXTENSION_VERSION} syncs real store prices from top supported Indian retailers.`,
        actionLinks: [
          { label: 'Open Extension Page', href: '#/extension' }
        ],
        chips: [
          { label: 'Download web app', msg: 'How do I install the Haggle web app?' },
          { label: 'Supported stores', msg: 'Which stores does Haggle support?' }
        ]
      };

    case 'pwa':
      return {
        text: `**Install Haggle as a Web App (PWA):**\n\n• **Desktop (Chrome / Edge):** Click the **Install** icon in the Haggle top bar (or in the browser address bar) and confirm.\n• **Android (Chrome):** Tap the top-bar **Install** button, or open the browser menu (⋮) → **Install app / Add to Home screen**.\n• **iPhone / iPad (Safari):** Tap **Share** → **Add to Home Screen**.\n\nIt launches full-screen like a native app, loads fast, and uses the exact same account, alerts, and wishlist.`,
        spokenSummary: 'You can install Haggle as a web app from the top-bar download icon on Android and desktop, or Add to Home Screen on Safari.',
        actionLinks: [
          { label: 'Browse Deals', href: '#/deals' }
        ],
        chips: [
          { label: 'Chrome extension', msg: 'Tell me about the Haggle Chrome extension' },
          { label: 'How Haggle works', msg: 'How do I use Haggle?' }
        ]
      };

    case 'account': {
      const mentionsWhatsApp = /whatsapp/i.test(userQuery);
      const waNote = mentionsWhatsApp
        ? `**Note:** WhatsApp sign-in and recovery have been removed — **Google sign-in is the only sign-in method** on Haggle, and every user can sign in with their Google account.\n\n`
        : '';
      return {
        text: `${waNote}**Signing in to Haggle:**\n• Sign in with **Google OAuth** from **Profile / Sign In** in the top bar.\n• Your **wishlist**, **target price alerts**, and **recently viewed history** stay synced across devices.\n• No Haggle password or phone number is required.\n• Need help with your account or want your data removed? Email **${SUPPORT_EMAIL}** or use the Contact page.`,
        spokenSummary: 'Haggle uses Google sign-in only to sync your wishlist and price alerts across devices.',
        actionLinks: [
          { label: 'Sign In / Profile', href: '#/profile' },
          { label: 'Contact Support', href: '#/contact' }
        ],
        chips: [
          { label: 'Price alerts', msg: 'How do I set a price alert?' },
          { label: 'Privacy policy', msg: 'Tell me about Haggle privacy policy' }
        ]
      };
    }

    case 'alerts':
      return {
        text: `**How Price Drop Alerts work on Haggle:**\n1. Open any product page and scroll to **Price Drop Alert** (below the product photo).\n2. Pick a quick target drop preset (**-5%**, **-10%**, **-15%**, **-20%**) or enter your own target price in ₹.\n3. Sign in with Google so alerts link to your email.\n4. When a live verified price check records a price at or below your target, Haggle emails you with a direct link to that offer.\n\nManage all active alerts anytime on the **Alerts** page.`,
        spokenSummary: 'Open any product, pick a target drop percentage or rupee amount in Price Drop Alert, and Haggle will email you when it hits your target.',
        actionLinks: [
          { label: 'Manage Alerts', href: '#/alerts' },
          { label: 'Sign In', href: '#/profile' }
        ],
        chips: [
          { label: 'Wishlist help', msg: 'How does the wishlist work?' },
          { label: 'Price history', msg: 'How does price history work on Haggle?' }
        ]
      };

    case 'wishlist':
      return {
        text: `**Wishlist & Saved Products:**\n• Tap the **heart icon** on any product page or product card to save it.\n• View everything you saved inside **Wishlist** in the top navigation bar.\n• Sign in with Google to sync saved items across desktop, mobile, and the installed web app.`,
        spokenSummary: 'Tap the heart icon on any product to save it to your wishlist, and sign in with Google to sync across devices.',
        actionLinks: [
          { label: 'Open Wishlist', href: '#/wishlist' },
          { label: 'Sign In', href: '#/profile' }
        ],
        chips: [
          { label: 'Price alerts', msg: 'How do I set a price alert?' },
          { label: 'Browse deals', msg: 'What are the best deals right now?' }
        ]
      };

    case 'price_history_faq':
      return {
        text: `**How Price History & Price Assessment work:**\n• Haggle only plots **real observed price points** collected from live store checks and catalog updates — never simulated curves.\n• Each product page shows **Lowest Recorded**, **Average**, **Highest Recorded**, and a **Price Assessment** comparing today's offer against observed history and MRP.\n• Newly tracked products start with their first observed price and grow richer automatically over time.`,
        spokenSummary: 'Haggle tracks real observed price points only — never fake graphs — and compares today’s price against recorded history.',
        actionLinks: [
          { label: 'Browse Deals', href: '#/deals' }
        ],
        chips: [
          { label: 'Price alerts', msg: 'How do I set a price alert?' },
          { label: 'Best deals', msg: 'What are the best deals right now?' }
        ]
      };

    case 'contact':
      return {
        text: `**Contact Haggle Support:**\n• Email us directly at **${SUPPORT_EMAIL}**\n• Or send a message using the **Contact & Support** form inside Haggle — messages go straight to our support inbox with your reply-to email attached.\n\nYou can report price mismatches, suggest a feature, share feedback, or ask account/privacy questions.`,
        spokenSummary: 'You can reach Haggle Support at haggledeals26@gmail.com or through the Contact & Support page.',
        actionLinks: [
          { label: 'Open Contact Form', href: '#/contact' }
        ],
        chips: [
          { label: 'Report wrong price', msg: 'Why is a price different on the store page?' },
          { label: 'About Haggle', msg: 'How does Haggle work?' }
        ]
      };

    case 'privacy_terms':
      return {
        text: `**Privacy & Terms:**\n• Haggle uses Google OAuth solely for sign-in, wishlist sync, and price-alert emails — we do **not** ask for passwords or WhatsApp numbers.\n• Product listings and prices link directly to the official Indian retailer where checkout happens.\n• Read the full policies below.`,
        spokenSummary: 'Review Haggle’s full Privacy Policy and Terms of Service using the links below.',
        actionLinks: [
          { label: 'Privacy Policy', href: '/privacy' },
          { label: 'Terms of Service', href: '/terms' },
          { label: 'Contact Support', href: '#/contact' }
        ],
        chips: [
          { label: 'How Haggle makes money', msg: 'Is Haggle free?' },
          { label: 'Sign in info', msg: 'How do I sign in to Haggle?' }
        ]
      };

    case 'business_model':
      return {
        text: `**Is Haggle free?**\nYes — Haggle is **100% free** to use, with **no subscriptions, no pop-up ads, and no sponsored product placement**.\n\nWhen you click through to a supported retailer and buy something, Haggle may earn a small **affiliate commission** from that store at **no extra cost to you**. Rankings are always sorted by real price and relevance.`,
        spokenSummary: 'Haggle is completely free with no ads or paid rankings. It may earn an affiliate commission at no extra cost to you.',
        actionLinks: [
          { label: 'Terms of Service', href: '/terms' },
          { label: 'Browse Deals', href: '#/deals' }
        ],
        chips: [
          { label: 'Is Haggle safe?', msg: 'Does Haggle sell products directly?' },
          { label: 'Supported stores', msg: 'Which stores does Haggle support?' }
        ]
      };

    case 'trust_safety':
      return {
        text: `**How Haggle keeps prices trustworthy:**\n• Haggle **does not sell products** and never takes payment details — every Buy button opens the **official retailer's product page** directly.\n• Shipping, returns, COD, and warranties are always fulfilled by the retailer you purchase from (e.g., Amazon India, Flipkart, Myntra, AJIO).\n• Haggle strictly filters out non-approved sites and never invents fake ratings, reviews, or specs.`,
        spokenSummary: 'Haggle never sells products directly — every link sends you straight to the official Indian retailer.',
        actionLinks: [
          { label: 'Browse Deals', href: '#/deals' },
          { label: 'Contact Support', href: '#/contact' }
        ],
        chips: [
          { label: 'Why prices differ', msg: 'Why is a price different on the store page?' },
          { label: 'Supported stores', msg: 'Which stores does Haggle support?' }
        ]
      };

    case 'accuracy':
      return {
        text: `**Why might a store price differ slightly from Haggle?**\nIndian retailers update prices, lightning coupons, bank offers, and pincode-specific stock in real time.\n\n• Haggle displays the **last live-verified price** captured from public listings or companion syncs.\n• Always confirm the final price, delivery estimate, and bank/coupon discount on the official retailer checkout page.\n• Spotted a mismatch? Let us know on the **Contact & Support** page so we can refresh it!`,
        spokenSummary: 'Retailers change prices and coupons frequently, so always confirm the final price on the store checkout page.',
        actionLinks: [
          { label: 'Report via Contact', href: '#/contact' },
          { label: 'Chrome Extension', href: '#/extension' }
        ],
        chips: [
          { label: 'Price history', msg: 'How does price history work on Haggle?' },
          { label: 'How Haggle works', msg: 'How do I use Haggle?' }
        ]
      };

    case 'preferences':
      return {
        text: `**Display & Language Settings:**\n• **Light / Dark mode:** Click the moon/sun toggle in the top header bar anytime — Haggle remembers your preference.\n• **Currency:** All prices on Haggle are shown in **Indian Rupees (₹ / INR)** matching top Indian stores.\n• **Chat language:** You can ask me in English or simple Hinglish (like *"iPhone 16 ka price batao"* or *"Flipkart pe cheapest laptop"*).`,
        spokenSummary: 'Toggle Light or Dark mode in the top bar. All prices are in INR, and you can chat in English or Hinglish.',
        actionLinks: [],
        chips: [
          { label: 'Trending deals', msg: "What's trending today?" },
          { label: 'Supported stores', msg: 'Which stores does Haggle support?' }
        ]
      };

    default:
      return null;
  }
}
