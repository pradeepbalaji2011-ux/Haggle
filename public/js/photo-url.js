// Some retailers publish relative JSON-LD paths rather than a full CDN URL.
// Correct only the known product image subtree on the retailer's own host.
export function normalizePhotoUrl(value) {
  if (typeof value !== 'string') return '';
  return value.trim()
    .replace(/^https?:\/{1,2}([\w-]+\.sdlcdn\.com\/imgs\/)/i, 'https://$1')
    .replace(/^https?:\/\/(?:www\.)?snapdeal\.com\/(?:product\/[^/?#]+\/(?:\d+\/)?)?imgs\//i, 'https://g.sdlcdn.com/imgs/');
}
