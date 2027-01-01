import { readFileSync } from 'node:fs';
import { GROCERY_STORES } from '../public/js/grocery-stores.js';

// GeoNames India postal directory (CC BY 4.0). District and prefix matches
// locate a metro area, never a promise of delivery to a particular address.
const directory = JSON.parse(readFileSync(new URL('./grocery-postcodes.json', import.meta.url)));
const cities = new Map(Object.entries(directory).flatMap(([city, pins]) => pins.map(pin => [pin, city])));
export const defaultPin = '560102';
export const cityPresets = Object.entries(directory).map(([city, pins]) => ({
  city, pin: ({ Bengaluru: defaultPin, Hyderabad: '500034', Noida: '201301' })[city] || pins[0]
}));

// Approximate neighbourhood centres, used only for area discovery. Never
// substitute central Bengaluru for a pincode without known coordinates.
const areas = {
  '560102': ['HSR Layout', 12.9121, 77.6446], '560034': ['Koramangala', 12.9352, 77.6245],
  '560038': ['Indiranagar', 12.9784, 77.6408], '560066': ['Whitefield', 12.9698, 77.7500],
  '560037': ['Marathahalli', 12.9569, 77.7011], '560103': ['Bellandur', 12.9304, 77.6784],
  '560076': ['BTM Layout', 12.9166, 77.6101], '560078': ['JP Nagar', 12.9063, 77.5857],
  '560100': ['Electronic City', 12.8452, 77.6602], '560024': ['Hebbal', 13.0358, 77.5970],
  '560003': ['Malleswaram', 13.0031, 77.5643], '560064': ['Yelahanka', 13.1007, 77.5963],
  '560001': ['MG Road', 12.9757, 77.6066], '560041': ['Jayanagar', 12.9250, 77.5938]
};
export const neighbourhoods = Object.entries(areas).map(([pin, [name]]) => ({ pin, name }));
export function coordinates(pin) {
  const a = areas[pin];
  return a ? { lat: String(a[1]), lng: String(a[2]) } : null;
}
export function parsePin(input) {
  if (input == null) return defaultPin;
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  return /^[1-9]\d{5}$/.test(String(input).trim()) ? String(input).trim() : null;
}
export function locate(pin) {
  return { pincode: pin, city: cities.get(pin) || null, area: areas[pin]?.[0] || null };
}

// Positive delivery signals and negative serviceability require fresh,
// explicit evidence for this exact pin. An empty search is never a denial.
export function coverageFor(pin, reports, offers, now = Date.now()) {
  const place = locate(pin);
  const stores = GROCERY_STORES.map(({ id, name }) => {
    const report = reports.get(pin + ':' + id);
    const age = now - Date.parse(report?.updatedAt);
    const valid = age >= 0 && age < 6 * 3600000;
    const observed = offers.some(o => o.storeId === id && o.pincode === pin && !o.approximate &&
      o.inStock !== false && Date.parse(o.updatedAt) <= now && now - Date.parse(o.updatedAt) < 24 * 3600000 &&
      (!report || Date.parse(o.updatedAt) > Date.parse(report.updatedAt)));
    const status = observed ? 'observed' : valid ? (report.available ? 'available' : 'unavailable')
      : place.city ? 'city' : 'unknown';
    return { id, name, status };
  });
  return { ...place, stores, unavailable: stores.every(s => s.status === 'unavailable') };
}
