export const GROCERY_STORES = [
  {
    id: 'zepto',
    name: 'Zepto',
    short: 'Z',
    logo: '/images/stores/zepto.png',
    color: '#5B21B6',
    bg: '#F3E8FF',
    domain: 'zeptonow.com',
    domains: ['zeptonow.com', 'www.zeptonow.com', 'zepto.com', 'www.zepto.com'],
    searchUrl: (q) => `https://www.zeptonow.com/search?query=${encodeURIComponent(q)}`
  },
  {
    id: 'blinkit',
    name: 'Blinkit',
    short: 'B',
    logo: '/images/stores/blinkit.png',
    color: '#854D0E',
    bg: '#FEF08A',
    domain: 'blinkit.com',
    domains: ['blinkit.com', 'www.blinkit.com'],
    searchUrl: (q) => `https://blinkit.com/s/?q=${encodeURIComponent(q)}`
  },
  {
    id: 'instamart',
    name: 'Swiggy Instamart',
    short: 'IM',
    logo: '/images/stores/instamart.png',
    color: '#C2410C',
    bg: '#FFEDD5',
    domain: 'swiggy.com',
    domains: ['swiggy.com', 'www.swiggy.com'],
    searchUrl: (q) => `https://www.swiggy.com/instamart/search?custom_back=true&query=${encodeURIComponent(q)}`
  }
];
