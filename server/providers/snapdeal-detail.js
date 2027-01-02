// Only follow canonical Snapdeal product paths, including older catalogue IDs.
export function snapdealUrl(value) {
  const path = String(value).match(/^(?:url:snapdeal:|https:\/\/)(?:www\.)?snapdeal\.com(\/product\/[a-z0-9_-]+\/\d+)\/?(?:\?[^#]*)?$/i)?.[1];
  return path ? 'https://www.snapdeal.com' + path : '';
}

export function readSnapdealDetail(html, url) {
  for (const [, json] of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>(.*?)<\/script>/gis)) {
    let item;
    try { item = JSON.parse(json); } catch { continue; }
    const offer = item?.offers;
    if (item?.['@type'] !== 'Product' || !item.name || !url || snapdealUrl(offer?.url) !== url) continue;
    const thumbnails = [item.image].flat().filter(x => typeof x === 'string')
      .map(x => x.replace(/^\/?imgs\//, 'https://g.sdlcdn.com/imgs/'))
      .filter(x => /^https:\/\/[\w-]+\.sdlcdn\.com\/imgs\//.test(x)).slice(0, 8);
    const price = Number(offer.price);
    const stores = offer.priceCurrency === 'INR' && Number.isFinite(price) && price > 0 && /\/InStock$/.test(offer.availability)
      ? [{ platformId: 'snapdeal', store: 'Snapdeal', title: item.name, price, currency: 'INR',
          buyUrl: url, inStock: true, lastUpdatedAt: new Date().toISOString() }] : [];
    return { title: item.name, brand: item.brand?.name, category: item.category, thumbnails, stores, activeProvider: 'snapdeal' };
  }
  return null;
}

export async function loadSnapdealDetail(id) {
  const url = snapdealUrl(id);
  if (!url) return null;
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3200) });
  return res.ok ? readSnapdealDetail(await res.text(), url) : null;
}
