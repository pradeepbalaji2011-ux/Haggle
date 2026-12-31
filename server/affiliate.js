/**
 * server/affiliate.js — Affiliate Tag, Deep-Link & Tracking Status Manager
 *
 * Attaches official partner/affiliate parameters across all 12 approved Indian
 * platforms, with optional CueLinks deep-link fallback for stores without a
 * direct partner tag. Rejects invalid tags and unapproved redirect targets.
 */

import { TOP_PLATFORMS, matchPlatform } from './platforms.js';

const SAFE_TAG_RE = /^[A-Za-z0-9._-]{2,80}$/;
const SAFE_CID_RE = /^[A-Za-z0-9_-]{2,40}$/;

const PLATFORM_PARAM_MAP = {
  amazon: { param: 'tag', env: 'AMAZON_AFFILIATE_TAG' },
  flipkart: { param: 'affid', env: 'FLIPKART_AFFILIATE_TAG' },
  tatacliq: { param: 'aff', env: 'TATACLIQ_AFFILIATE_TAG' },
  myntra: { param: 'aff', env: 'MYNTRA_AFFILIATE_TAG' },
  ajio: { param: 'aff', env: 'AJIO_AFFILIATE_TAG' },
  nykaa: { param: 'aff', env: 'NYKAA_AFFILIATE_TAG' },
  meesho: { param: 'aff', env: 'MEESHO_AFFILIATE_TAG' },
  shopsy: { param: 'affid', env: 'SHOPSY_AFFILIATE_TAG' },
  snapdeal: { param: 'aff_id', env: 'SNAPDEAL_AFFILIATE_TAG' },
  firstcry: { param: 'aff', env: 'FIRSTCRY_AFFILIATE_TAG' },
  jiomart: { param: 'aff', env: 'JIOMART_AFFILIATE_TAG' },
  indiamart: { param: 'aff', env: 'INDIAMART_AFFILIATE_TAG' },
  vijaysales: { param: 'aff', env: 'VIJAYSALES_AFFILIATE_TAG' },
  bigbasket: { param: 'aff', env: 'BIGBASKET_AFFILIATE_TAG' },
  vivo: { param: 'aff', env: 'VIVO_AFFILIATE_TAG' },
  snapmint: { param: 'aff', env: 'SNAPMINT_AFFILIATE_TAG' },
  paiinternational: { param: 'aff', env: 'PAIINTERNATIONAL_AFFILIATE_TAG' },
  poorvika: { param: 'aff', env: 'POORVIKA_AFFILIATE_TAG' },
  sangeetha: { param: 'aff', env: 'SANGEETHA_AFFILIATE_TAG' }
};

// Bounded in-memory outbound click counters per approved platform (reset on restart)
const clickCounts = Object.create(null);

function sanitizeTag(raw, pattern = SAFE_TAG_RE) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !pattern.test(trimmed)) return null;
  return trimmed;
}

function getAffiliateConfig(platformId) {
  const entry = PLATFORM_PARAM_MAP[String(platformId || '').toLowerCase()];
  if (!entry) return null;
  const tag = sanitizeTag(process.env[entry.env]);
  return { param: entry.param, tag };
}

function getCuelinksPubId() {
  return sanitizeTag(process.env.CUELINKS_PUB_ID, SAFE_CID_RE);
}

/**
 * Validates that a target URL is strictly HTTP(S), credential-free, and belongs
 * to one of Haggle's 12 approved Indian shopping platforms (prevents open redirects).
 */
export function resolveApprovedOutboundUrl(rawUrl, platformHint = '') {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim().slice(0, 2048);
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
    return null;
  }

  const platform = matchPlatform(parsed.toString(), platformHint);
  if (!platform) return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const domainOk = platform.domains.some(d => {
    const cleanD = d.replace(/^www\./, '').toLowerCase();
    return host === cleanD || host.endsWith('.' + cleanD);
  });
  if (!domainOk) return null;

  return { url: parsed.toString(), platform };
}

/**
 * Cleanly attaches official affiliate tags to a validated product or search URL.
 * Preserves all original parameters and hashes. Never adds ref_source unless an
 * affiliate tag is actually configured.
 *
 * When no direct partner tag is configured for a store and CUELINKS_PUB_ID is set,
 * wraps the validated retailer URL via CueLinks' official linksredirect.com gateway.
 */
export function applyAffiliateTag(url, platformId) {
  if (!url || typeof url !== 'string') return url;

  try {
    const parsed = new URL(url.trim());
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
      return url;
    }

    const pid = String(platformId || '').toLowerCase().trim() || (matchPlatform(parsed.toString())?.id || '');
    const config = getAffiliateConfig(pid);

    if (config && config.param && config.tag) {
      parsed.searchParams.set(config.param, config.tag);
      if (!parsed.searchParams.has('ref_source')) {
        parsed.searchParams.set('ref_source', 'haggle');
      }
      return parsed.toString();
    }

    // Fallback to CueLinks deep-link only for approved retailer URLs
    const cuelinksCid = getCuelinksPubId();
    if (cuelinksCid && resolveApprovedOutboundUrl(parsed.toString(), pid)) {
      return `https://linksredirect.com/?cid=${encodeURIComponent(cuelinksCid)}&source=linkkit&url=${encodeURIComponent(parsed.toString())}`;
    }

    return parsed.toString();
  } catch {
    return url;
  }
}

export function recordOutboundClick(platformId) {
  const pid = String(platformId || '').toLowerCase().trim();
  if (!PLATFORM_PARAM_MAP[pid]) return;
  clickCounts[pid] = (clickCounts[pid] || 0) + 1;
}

/**
 * Safe, non-secret status summary of affiliate monetization coverage (never exposes tag values).
 */
export function getAffiliateStatus() {
  const cuelinksConfigured = Boolean(getCuelinksPubId());
  const platforms = TOP_PLATFORMS.map(p => {
    const cfg = getAffiliateConfig(p.id);
    const direct = Boolean(cfg && cfg.tag);
    return {
      id: p.id,
      name: p.name,
      configured: direct || cuelinksConfigured,
      mode: direct ? 'direct' : (cuelinksConfigured ? 'cuelinks' : 'unconfigured'),
      clicks: clickCounts[p.id] || 0
    };
  });

  const directCount = platforms.filter(p => p.mode === 'direct').length;
  const configuredCount = platforms.filter(p => p.configured).length;
  const totalClicks = platforms.reduce((sum, p) => sum + p.clicks, 0);

  return {
    configuredCount,
    directCount,
    totalPlatforms: TOP_PLATFORMS.length,
    cuelinksConfigured,
    totalClicks,
    platforms
  };
}
