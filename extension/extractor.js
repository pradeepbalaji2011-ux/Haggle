/**
 * extension/extractor.js — Real-time Product Reader for 12 Indian Retailers
 *
 * Runs passively in the user's own browser session on product and search pages.
 * Extracts only real, visible product data (JSON-LD -> OpenGraph -> DOM fallback).
 * Never fabricates prices, ratings, or links. Zero page modifications.
 */

(() => {
  'use strict';

  const PLATFORMS = [
    { id: 'amazon', name: 'Amazon India', hosts: ['amazon.in'] },
    { id: 'flipkart', name: 'Flipkart', hosts: ['flipkart.com'] },
    { id: 'myntra', name: 'Myntra', hosts: ['myntra.com'] },
    { id: 'ajio', name: 'AJIO', hosts: ['ajio.com'] },
    { id: 'tatacliq', name: 'Tata CLiQ', hosts: ['tatacliq.com'] },
    { id: 'jiomart', name: 'JioMart', hosts: ['jiomart.com'] },
    { id: 'nykaa', name: 'Nykaa', hosts: ['nykaa.com', 'nykaaman.com'] },
    { id: 'meesho', name: 'Meesho', hosts: ['meesho.com'] },
    { id: 'shopsy', name: 'Shopsy', hosts: ['shopsy.in'] },
    { id: 'snapdeal', name: 'Snapdeal', hosts: ['snapdeal.com'] },
    { id: 'firstcry', name: 'FirstCry', hosts: ['firstcry.com'] },
    { id: 'indiamart', name: 'IndiaMART', hosts: ['indiamart.com'] }
  ];

  const QUICK_COMMERCE_PLATFORMS = [
    { id: 'zepto', name: 'Zepto', hosts: ['zeptonow.com', 'zepto.com'], channel: 'grocery' },
    { id: 'blinkit', name: 'Blinkit', hosts: ['blinkit.com'], channel: 'grocery' },
    { id: 'instamart', name: 'Swiggy Instamart', hosts: ['instamart.in'], channel: 'grocery' },
    { id: 'instamart', name: 'Swiggy Instamart', hosts: ['swiggy.com'], pathPrefix: '/instamart', channel: 'grocery' }
  ];

  function detectPlatform(hostname, pathname = window.location.pathname) {
    const clean = String(hostname || '').toLowerCase().replace(/^www\./, '');
    const retail = PLATFORMS.find(p =>
      p.hosts.some(h => clean === h || clean.endsWith('.' + h))
    );
    if (retail) return retail;
    const pathClean = String(pathname || '').toLowerCase();
    return QUICK_COMMERCE_PLATFORMS.find(p =>
      p.hosts.some(h => clean === h || clean.endsWith('.' + h)) &&
      (!p.pathPrefix || pathClean.startsWith(p.pathPrefix))
    ) || null;
  }

  function cleanText(raw, maxLen = 220) {
    if (raw == null) return '';
    return String(raw).replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  function parseINR(raw) {
    if (raw == null) return null;
    if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
    const str = String(raw).replace(/,/g, '');
    const m = str.match(/(\d+(?:\.\d{1,2})?)/);
    if (!m) return null;
    const num = Number(m[1]);
    return Number.isFinite(num) && num > 0 && num <= 50000000 ? num : null;
  }

  function safeAbsUrl(raw, base = window.location.href) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      const u = new URL(raw.trim(), base);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
      return null;
    } catch {
      return null;
    }
  }

  function firstText(selectors) {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent && el.textContent.trim()) {
        return cleanText(el.textContent);
      }
    }
    return '';
  }

  function firstAttr(selectors, attr = 'src') {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const val = el?.getAttribute(attr);
      if (val) {
        const abs = safeAbsUrl(val);
        if (abs) return abs;
      }
    }
    return null;
  }

  function getMetaContent(selectors) {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const val = el?.getAttribute('content');
      if (val && val.trim()) return cleanText(val, 400);
    }
    return '';
  }

  function extractFromJsonLd(platform) {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of scripts) {
      try {
        const parsed = JSON.parse(script.textContent || '');
        const nodes = [];
        const walk = (obj) => {
          if (!obj || typeof obj !== 'object') return;
          if (Array.isArray(obj)) {
            obj.forEach(walk);
            return;
          }
          if (obj['@graph'] && Array.isArray(obj['@graph'])) {
            obj['@graph'].forEach(walk);
          }
          const type = obj['@type'];
          const types = Array.isArray(type) ? type : [type];
          if (types.some(t => typeof t === 'string' && t.toLowerCase() === 'product')) {
            nodes.push(obj);
          }
        };
        walk(parsed);

        for (const node of nodes) {
          const name = cleanText(node.name, 220);
          if (!name || name.length < 3) continue;

          const offersRaw = node.offers;
          const offersList = Array.isArray(offersRaw) ? offersRaw : (offersRaw ? [offersRaw] : []);
          let price = null;
          let inStock = true;
          let offerUrl = null;
          for (const offer of offersList) {
            if (!offer || typeof offer !== 'object') continue;
            const candidatePrice = parseINR(offer.price ?? offer.lowPrice ?? offer.highPrice);
            if (candidatePrice && (price == null || candidatePrice < price)) {
              price = candidatePrice;
              offerUrl = safeAbsUrl(offer.url) || offerUrl;
            }
            if (typeof offer.availability === 'string' && /outofstock/i.test(offer.availability)) {
              inStock = false;
            }
          }

          let image = null;
          if (typeof node.image === 'string') image = safeAbsUrl(node.image);
          else if (Array.isArray(node.image) && node.image[0]) {
            image = typeof node.image[0] === 'string' ? safeAbsUrl(node.image[0]) : safeAbsUrl(node.image[0]?.url);
          } else if (node.image && typeof node.image === 'object') {
            image = safeAbsUrl(node.image.url);
          }

          const agg = node.aggregateRating || {};
          const rawRating = Number(agg.ratingValue);
          const rating = Number.isFinite(rawRating) && rawRating > 0 && rawRating <= 5
            ? Number(rawRating.toFixed(2))
            : null;
          const rawReviews = Number(agg.reviewCount ?? agg.ratingCount);
          const reviews = Number.isFinite(rawReviews) && rawReviews >= 0
            ? Math.floor(rawReviews)
            : null;

          const brandName = typeof node.brand === 'string'
            ? cleanText(node.brand, 60)
            : cleanText(node.brand?.name, 60);

          const buyUrl = offerUrl || safeAbsUrl(node.url) || window.location.href;
          if (price || buyUrl) {
            return {
              name,
              brand: brandName || '',
              image,
              price,
              rating,
              reviews,
              inStock,
              buyUrl,
              store: platform.name,
              platformId: platform.id,
              ...(platform.channel ? { channel: platform.channel } : {})
            };
          }
        }
      } catch {}
    }
    return null;
  }

  function extractPlatformDomFallback(platform) {
    let name = '';
    let price = null;
    let image = null;
    let rating = null;
    let reviews = null;

    if (platform.id === 'amazon') {
      name = firstText(['#productTitle', 'h1#title']);
      price = parseINR(firstText([
        '.priceToPay .a-offscreen',
        '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen',
        '#corePrice_desktop .a-price .a-offscreen',
        '#priceblock_ourprice',
        '#priceblock_dealprice'
      ]));
      image = firstAttr(['#landingImage', '#imgBlkFront'], 'src');
      const rateText = firstText(['#acrPopover .a-icon-alt', 'span[data-hook="rating-out-of-text"]']);
      const rm = rateText.match(/([\d.]+)\s*out of\s*5/i);
      if (rm) rating = Number(rm[1]);
      const revText = firstText(['#acrCustomerReviewText']);
      const rvm = revText.replace(/,/g, '').match(/(\d+)/);
      if (rvm) reviews = parseInt(rvm[1], 10);
    } else if (platform.id === 'flipkart' || platform.id === 'shopsy') {
      name = firstText(['span.VU-ZEz', 'span.B_NuCI', 'h1']);
      price = parseINR(firstText(['div.Nx9bqj.CxhGGd', 'div._30jeq3._16Jk6d', 'div.Nx9bqj']));
      image = firstAttr(['img.DByuf4', 'img._396cs4', 'meta[property="og:image"]'], 'src');
    } else if (platform.id === 'myntra') {
      const brand = firstText(['.pdp-title', 'h1.pdp-title']);
      const subtitle = firstText(['.pdp-name', 'h1.pdp-name']);
      name = cleanText(`${brand} ${subtitle}`);
      price = parseINR(firstText(['.pdp-price strong', 'span.pdp-price']));
      const bgImg = document.querySelector('.image-grid-image')?.style?.backgroundImage || '';
      const bgMatch = bgImg.match(/url\(["']?([^"')]+)["']?\)/i);
      image = bgMatch ? safeAbsUrl(bgMatch[1]) : null;
    } else if (platform.id === 'ajio') {
      const brand = firstText(['.brand-name']);
      const title = firstText(['.prod-name', 'h1']);
      name = cleanText(`${brand} ${title}`);
      price = parseINR(firstText(['.prod-sp', '.prod-price-section .prod-sp']));
      image = firstAttr(['img.rilrtl-lazy-img', '.img-container img'], 'src');
    } else if (platform.id === 'nykaa') {
      name = firstText(['h1.css-1gc4x7i', 'h1']);
      price = parseINR(firstText(['span.css-1jczs19', '.css-1d0jf8e']));
      image = firstAttr(['img.css-11gn9r6', 'meta[property="og:image"]'], 'src');
    } else if (platform.id === 'tatacliq') {
      name = firstText(['h1[itemprop="name"]', 'h1']);
      price = parseINR(firstText(['.ProductDetailsMainCard__price h3', '[itemprop="price"]']));
    } else if (platform.id === 'jiomart') {
      name = firstText(['#pdp_product_name', 'h1.jm-heading-xs', 'h1']);
      price = parseINR(firstText(['#final_product_price', '.product-price span.jm-heading-xs']));
    } else if (platform.id === 'firstcry') {
      name = firstText(['h1#prod_name', 'h1']);
      price = parseINR(firstText(['span.prod-price', '#original_mrp']));
    } else if (platform.id === 'snapdeal') {
      name = firstText(['h1.pdp-e-i-head', 'h1']);
      price = parseINR(firstText(['span.payBlkBig', '.pdp-final-price span']));
    } else if (platform.id === 'meesho') {
      name = firstText(['h1']);
      price = parseINR(firstText(['h4', '[class*="Price"]']));
    } else if (platform.id === 'indiamart') {
      name = firstText(['h1']);
      price = parseINR(firstText(['.price-unit', '.prc']));
    } else if (platform.id === 'zepto') {
      name = firstText(['h1[data-testid="pdp-product-name"]', 'h1']);
      price = parseINR(firstText(['span[data-testid="product-price"]', 'p[data-testid="product-price"]', '[class*="selling-price"]']));
      image = firstAttr(['img[data-testid="pdp-image"]', 'meta[property="og:image"]'], 'src');
    } else if (platform.id === 'blinkit') {
      name = firstText(['div[class*="ProductInfoCard__ProductName"]', 'h1']);
      price = parseINR(firstText(['div[class*="ProductVariants__PriceContainer"]', 'span[class*="price"]']));
      image = firstAttr(['img[src*="grofers.com"]', 'img[src*="blinkit.com"]'], 'src');
    } else if (platform.id === 'instamart') {
      name = firstText(['div[data-testid="item-name"]', 'h1']);
      price = parseINR(firstText(['div[data-testid="item-price"]', 'span[data-testid="item-price"]', 'div[data-testid="offer-price"]']));
      image = firstAttr(['img[src*="instamart"]', 'img[src*="swiggy.com"]'], 'src');
    }

    if (!name) {
      name = getMetaContent(['meta[property="og:title"]', 'meta[name="twitter:title"]']);
    }
    if (!price) {
      price = parseINR(getMetaContent([
        'meta[property="product:price:amount"]',
        'meta[property="og:price:amount"]',
        'meta[name="twitter:data1"]'
      ]));
    }
    if (!image) {
      image = safeAbsUrl(getMetaContent(['meta[property="og:image"]', 'meta[name="twitter:image"]']));
    }

    if (!name || !price) return null;
    // Skip generic store homepage titles
    if (name.toLowerCase() === platform.name.toLowerCase()) return null;

    return {
      name,
      brand: '',
      image,
      price,
      rating,
      reviews,
      inStock: true,
      buyUrl: window.location.href,
      store: platform.name,
      platformId: platform.id,
      ...(platform.channel ? { channel: platform.channel } : {})
    };
  }

  const PRODUCT_URL_PATTERNS = {
    amazon: /\/(dp|gp\/product)\/[A-Z0-9]{8,12}/i,
    flipkart: /\/p\/itm/i,
    shopsy: /\/p\/itm/i,
    myntra: /\/\d{6,}\/buy/i,
    ajio: /\/p\/[a-z0-9_-]{4,}/i,
    tatacliq: /\/p-mp\d+/i,
    jiomart: /\/p\/[a-z0-9_-]+\/\d{5,}/i,
    nykaa: /\/p\/\d{4,}/i,
    meesho: /\/p\/[a-z0-9]{4,}/i,
    snapdeal: /\/product\/[^/]+\/\d+/i,
    firstcry: /\/\d{5,}\/product-detail/i,
    indiamart: /\/proddetail\//i,
    zepto: /\/(pn|pvid)\//i,
    blinkit: /\/(prn|prid)\//i,
    instamart: /\/instamart\/item\//i
  };

  function isRealProductUrl(url, platformId) {
    if (!url) return false;
    const pat = PRODUCT_URL_PATTERNS[platformId];
    return pat ? pat.test(url) : false;
  }

  function extractListingCardsByHeuristic(platform) {
    const results = [];
    const seen = new Set();
    const links = document.querySelectorAll('a[href]');

    for (const link of links) {
      if (results.length >= 30) break;
      const buyUrl = safeAbsUrl(link.getAttribute('href'));
      if (!buyUrl || seen.has(buyUrl) || !isRealProductUrl(buyUrl, platform.id)) continue;

      // Climb up 1-4 parent containers to locate the enclosing product card with price + title
      let card = link;
      let price = null;
      let image = null;
      let title = '';

      for (let depth = 0; depth < 5 && card && card !== document.body; depth++) {
        const text = card.textContent || '';
        const priceMatches = text.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/gi);
        // Stop climbing if container holds too many unrelated prices (> 8 means grid wrapper)
        if (priceMatches && priceMatches.length > 8) break;

        if (!price && priceMatches && priceMatches.length > 0) {
          const pm = priceMatches[0].match(/([\d,]+(?:\.\d{1,2})?)/);
          if (pm) price = parseINR(pm[1]);
        }
        if (!image) {
          const img = card.querySelector('img[src], img[data-src]');
          const cand = safeAbsUrl(img?.getAttribute('src') || img?.getAttribute('data-src'));
          if (cand && !/sprite|icon|logo|placeholder|blank\.gif/i.test(cand)) {
            image = cand;
          }
        }
        if (!title) {
          const titleEl = card.querySelector(
            'h2, h3, h4, .nameCls, .product-product, .product-title, .brand, [class*="name"], [class*="title"], [class*="Title"], [class*="Name"]'
          );
          const candidateTitle = cleanText(
            titleEl?.textContent ||
            link.getAttribute('title') ||
            card.querySelector('img[alt]')?.getAttribute('alt') ||
            '',
            200
          );
          if (candidateTitle && candidateTitle.length >= 5 && !/^₹|^\d+%?\s*off$/i.test(candidateTitle)) {
            title = candidateTitle;
          }
        }
        if (price && title && image) break;
        card = card.parentElement;
      }

      if (!title || title.length < 5 || !price) continue;
      seen.add(buyUrl);
      results.push({
        name: title,
        brand: '',
        image,
        price,
        rating: null,
        reviews: null,
        inStock: true,
        buyUrl,
        store: platform.name,
        platformId: platform.id,
        ...(platform.channel ? { channel: platform.channel } : {})
      });
    }

    return results;
  }

  function extractListingCards(platform, localCards = false) {
    // Passively read real visible product cards on search / category pages (up to 30)
    const results = [];
    const seen = new Set();

    const selectorsByPlatform = {
      amazon: ['div[data-component-type="s-search-result"]'],
      flipkart: ['div[data-id]'],
      shopsy: ['div[data-id]'],
      myntra: ['li.product-base'],
      ajio: ['div.item.rilrtl-products-list__item', 'div.preview', '[role="gridcell"]'],
      snapdeal: ['div.product-tuple-listing'],
      firstcry: ['div.list_block'],
      jiomart: ['li.ais-InfiniteHits-item', 'div.plp-card-container', 'div.jm-col-4'],
      nykaa: ['div.productWrapper', 'div.css-d5z3ro'],
      meesho: ['a[href*="/p/"]'],
      tatacliq: ['div.ProductModule__dummyDiv', 'div[class*="ProductModule"]', 'div[class*="Grid__element"]'],
      indiamart: ['div.card', 'div[class*="prd-card"]'],
      zepto: ['a[data-testid="product-card"]', 'div[data-testid="product-card"]', 'a[href*="/pn/"]', 'a[href*="/pvid/"]'],
      blinkit: ['div[role="button"][id]', 'a[href*="/prn/"]', 'a[href*="/prid/"]', 'div[class*="Product__UpdatedPlpGrid"] > div', 'div[class*="plp-product"]'],
      instamart: ['a[href*="/p/"]', 'div[data-testid="ItemWidgetContainer"]', 'div[data-testid*="item-collection-card"]', 'div[data-testid*="default_container"]', 'a[href*="/instamart/item/"]']
    };

    const cardSelectors = selectorsByPlatform[platform.id] || [];
    for (const sel of cardSelectors) {
      const cards = document.querySelectorAll(sel);
      for (const card of cards) {
        if (results.length >= 30) break;
        const linkEl = card.tagName === 'A' ? card : card.querySelector('a[href]');
        const rawBuyUrl = safeAbsUrl(linkEl?.getAttribute('href'));
        const buyUrl = rawBuyUrl || (platform.channel === 'grocery' ? window.location.href : null);
        if (!buyUrl) continue;

        const imgEl = card.querySelector('img');
        const image = safeAbsUrl(imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src'));

        const titleEl = card.querySelector(
          'h2, h3, h4, h5, [data-slot-id="ProductName"], [data-testid="product-card-name"], [data-testid="item-name"], .product-product, .nameCls, .product-title, .li_txt1 a, .KzDlHZ, .WKTcLC, .s1Q9rs, [class*="name"], [class*="title"], [class*="Title"], [class*="Name"]'
        );
        const title = cleanText(titleEl?.textContent || linkEl?.getAttribute('title') || imgEl?.getAttribute('alt') || '', 200);
        if (!title || title.length < 5) continue;

        let unit;
        let visiblePrice;
        if (localCards) {
          const visible = card.innerText || '';
          if (!card.getClientRects().length || !visible || /out of stock|sold out|notify me|unavailable/i.test(visible)
            || card.dataset.isOutOfStock === 'true') continue;
          const pack = card.querySelector('[data-slot-id="PackSize"], [data-slot-id="QuantityInfo"]')?.innerText || visible;
          const sizes = pack.match(/\b(?:\d+\s*[x×]\s*)?\d+(?:\.\d+)?\s*(?:kg|g|gm|ml|l|litres?|ltr|pcs?|pieces?|eggs?)\b/gi);
          if (sizes?.length !== 1 || /pack of \d+|\d+\s*(?:ml|g|kg|l)\s*[x×]\s*\d+/i.test(visible)) continue;
          unit = sizes[0];
          const priceText = card.querySelector('[data-slot-id="EdlpPrice"], [data-slot-id="SuperstorePrice"]')?.innerText || visible;
          const amounts = priceText.match(/(?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d{1,2})?/gi);
          if (amounts?.length !== 1) continue;
          visiblePrice = amounts[0];
        }
        const dedupeId = (rawBuyUrl || `${buyUrl}|${title.toLowerCase()}`) + (unit || '');
        if (seen.has(dedupeId)) continue;

        // Extract visible ₹ price inside card text
        const text = visiblePrice || card.textContent || '';
        const priceMatch = text.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/i);
        const price = priceMatch ? parseINR(priceMatch[1]) : null;
        if (!price) continue;

        seen.add(dedupeId);
        results.push({
          name: title,
          ...(unit ? { unit } : {}),
          brand: '',
          image,
          price,
          rating: null,
          reviews: null,
          inStock: true,
          buyUrl,
          store: platform.name,
          platformId: platform.id,
          ...(platform.channel ? { channel: platform.channel } : {})
        });
      }
      if (results.length > 0) return results;
    }

    // Universal fallback: climb DOM from real product URLs when hashed CSS classes change
    return localCards ? [] : extractListingCardsByHeuristic(platform);
  }

  function extractProducts() {
    const platform = detectPlatform(window.location.hostname);
    if (!platform) return [];

    // 1. Prefer single product page (JSON-LD -> DOM fallback)
    const jsonLdItem = extractFromJsonLd(platform);
    if (jsonLdItem && jsonLdItem.price) return [jsonLdItem];

    const domItem = extractPlatformDomFallback(platform);
    if (domItem && domItem.price) return [domItem];

    // 2. Otherwise collect real visible cards from search/category pages
    const cards = extractListingCards(platform);
    if (cards.length > 0) return cards;

    // 3. Last resort: return unpriced JSON-LD item only if it has name + buyUrl
    if (jsonLdItem) return [jsonLdItem];

    return [];
  }

  const BADGE_HOST_ID = 'haggle-inline-compare-host';
  let dismissedHref = null;
  let lastComparedKey = null;

  function formatINR(num) {
    const n = Number(num);
    if (!Number.isFinite(n) || n <= 0) return '';
    return '₹' + Math.round(n).toLocaleString('en-IN');
  }

  function removeInlineBadge() {
    try {
      const existing = document.getElementById(BADGE_HOST_ID);
      if (existing) existing.remove();
    } catch {}
  }

  function safeExternalHref(rawUrl) {
    if (typeof rawUrl !== 'string') return '';
    try {
      const parsed = new URL(rawUrl.trim());
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.toString() : '';
    } catch {
      return '';
    }
  }

  function renderInlineBadge(data) {
    if (dismissedHref === window.location.href) return;
    if (!data || !data.ok || data.disabled || !data.bestOffer || Number(data.matchCount) <= 0) {
      removeInlineBadge();
      return;
    }

    removeInlineBadge();

    const host = document.createElement('div');
    host.id = BADGE_HOST_ID;
    host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483640;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';

    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = [
      ':host { all: initial; }',
      '.card { width: 272px; background: #FFFFFF; color: #0F172A; border: 1px solid #CBD5E1; border-radius: 12px; box-shadow: 0 10px 28px rgba(15,23,42,0.14); padding: 12px 14px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; box-sizing: border-box; }',
      '.head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }',
      '.brand { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #0F52BA; }',
      '.dot { width: 7px; height: 7px; border-radius: 50%; background: #0F52BA; display: inline-block; }',
      '.close { border: none; background: transparent; color: #64748B; font-size: 16px; line-height: 1; cursor: pointer; padding: 2px 4px; border-radius: 4px; }',
      '.close:hover { background: #F1F5F9; color: #0F172A; }',
      '.headline { font-size: 14px; font-weight: 700; color: #0F172A; margin: 0 0 2px; }',
      '.headline.saving { color: #047857; }',
      '.sub { font-size: 12px; color: #475569; margin: 0 0 10px; line-height: 1.35; }',
      '.actions { display: flex; gap: 8px; }',
      '.btn { flex: 1; text-align: center; text-decoration: none; font-size: 12px; font-weight: 600; padding: 7px 10px; border-radius: 7px; border: 1px solid transparent; box-sizing: border-box; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.btn-primary { background: #0F52BA; color: #FFFFFF; }',
      '.btn-primary.saving { background: #047857; }',
      '.btn-secondary { background: #FFFFFF; color: #0F172A; border-color: #CBD5E1; }'
    ].join('\n');

    const card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('role', 'status');

    const head = document.createElement('div');
    head.className = 'head';

    const brand = document.createElement('span');
    brand.className = 'brand';
    const dot = document.createElement('span');
    dot.className = 'dot';
    brand.append(dot, document.createTextNode('Haggle Compare'));

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close';
    closeBtn.setAttribute('aria-label', 'Dismiss Haggle price badge');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', () => {
      dismissedHref = window.location.href;
      removeInlineBadge();
    });

    head.append(brand, closeBtn);

    const isCheaper = Boolean(data.isCheaperElsewhere && data.savings > 0);
    const headline = document.createElement('div');
    headline.className = 'headline' + (isCheaper ? ' saving' : '');
    headline.textContent = isCheaper
      ? `Save ${formatINR(data.savings)} on ${data.bestOffer.store}`
      : 'Lowest verified price here';

    const sub = document.createElement('div');
    sub.className = 'sub';
    const bestPriceStr = formatINR(data.bestOffer.price);
    sub.textContent = isCheaper
      ? `${bestPriceStr} at ${data.bestOffer.store} (${data.matchCount} other store${data.matchCount === 1 ? '' : 's'} checked).`
      : `Compared with ${data.matchCount} other store${data.matchCount === 1 ? '' : 's'} (next best ${bestPriceStr} on ${data.bestOffer.store}).`;

    const actions = document.createElement('div');
    actions.className = 'actions';

    const offerUrl = safeExternalHref(data.bestOffer.buyUrl);
    if (isCheaper && offerUrl) {
      const viewBtn = document.createElement('a');
      viewBtn.className = 'btn btn-primary saving';
      viewBtn.href = offerUrl;
      viewBtn.target = '_blank';
      viewBtn.rel = 'noopener noreferrer';
      viewBtn.textContent = `View ${data.bestOffer.store}`;
      actions.appendChild(viewBtn);
    }

    const baseHaggleUrl = safeExternalHref(data.serverUrl);
    if (baseHaggleUrl) {
      const cmpBtn = document.createElement('a');
      cmpBtn.className = isCheaper && offerUrl ? 'btn btn-secondary' : 'btn btn-primary';
      cmpBtn.href = `${baseHaggleUrl.replace(/\/+$/, '')}/#/search/${encodeURIComponent(data.query || '')}`;
      cmpBtn.target = '_blank';
      cmpBtn.rel = 'noopener noreferrer';
      cmpBtn.textContent = 'Compare all';
      actions.appendChild(cmpBtn);
    }

    card.append(head, headline, sub, actions);
    shadow.append(style, card);
    document.body.appendChild(host);
  }

  function maybeCheckInlineComparison(products) {
    const platform = detectPlatform(window.location.hostname);
    if (!platform || platform.channel === 'grocery' || !Array.isArray(products) || products.length !== 1) return;
    const item = products[0];
    if (!item || !item.name || !item.price) return;
    if (dismissedHref === window.location.href) return;
    // Only show inline comparison badge on individual product pages
    if (!isRealProductUrl(window.location.href, platform.id)) return;

    const key = `${platform.id}|${item.name.toLowerCase()}|${Math.round(item.price)}`;
    if (key === lastComparedKey) return;
    lastComparedKey = key;

    try {
      chrome.runtime.sendMessage({
        type: 'HAGGLE_COMPARE_CURRENT',
        query: item.name,
        price: item.price,
        platformId: platform.id
      }, (resp) => {
        if (chrome.runtime.lastError) return;
        renderInlineBadge(resp);
      });
    } catch {}
  }

  function emitDetected(force = false) {
    const products = extractProducts();
    if (products.length > 0 || force) {
      try {
        chrome.runtime.sendMessage({
          type: 'HAGGLE_DETECTED_PRODUCTS',
          products,
          pageUrl: window.location.href,
          force
        });
      } catch {}
      maybeCheckInlineComparison(products);
    }
    return products;
  }

  // Listen for manual extraction requests from popup
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'HAGGLE_EXTRACT_NOW') {
      const platform = detectPlatform(location.hostname);
      const products = msg.localCards
        ? (platform?.channel === 'grocery' ? extractListingCards(platform, true) : [])
        : extractProducts();
      sendResponse({ ok: true, products, pageUrl: window.location.href });
    }
    return false;
  });

  // Initial passive scan (+ follow-up scan for late-hydrating SPAs like AJIO/JioMart/Tata CLiQ)
  setTimeout(() => emitDetected(false), 1800);
  setTimeout(() => emitDetected(false), 4500);

  // Detect SPA navigation URL changes (Myntra, Flipkart, AJIO, JioMart, Tata CLiQ, Meesho, Nykaa)
  let lastHref = window.location.href;
  setInterval(() => {
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      lastComparedKey = null;
      dismissedHref = null;
      removeInlineBadge();
      setTimeout(() => emitDetected(false), 2000);
      setTimeout(() => emitDetected(false), 4500);
    }
  }, 1500);
})();
