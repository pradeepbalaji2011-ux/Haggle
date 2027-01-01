import { escapeHtml } from './product-card.js?v=2';

const key = 'haggle_grocery_pincode';
let selected;
export function readPincode() {
  try { selected ??= localStorage.getItem(key); } catch {}
  return /^[1-9]\d{5}$/.test(selected) ? selected : '560102';
}

export function locationControl() {
  return `<section class="groc-location" aria-label="Grocery location">
    <button id="grocPinBtn" class="groc-pin-btn" type="button" aria-haspopup="dialog" aria-controls="grocPinPanel">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 1 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>
      <strong id="grocPinLabel">${readPincode()}</strong><span>Change</span>
    </button>
    <div class="groc-service" aria-live="polite">Checking delivery coverage…</div>
    <dialog id="grocPinPanel" class="groc-location-dialog" aria-labelledby="grocLocationTitle">
      <button type="button" class="groc-location-close" aria-label="Close location selector">×</button>
      <h2 id="grocLocationTitle">Choose your area</h2>
      <form id="grocPinForm" class="groc-pin-form">
        <input id="grocPinInput" required type="text" maxlength="6" inputmode="numeric" autocomplete="postal-code"
          pattern="[1-9][0-9]{5}" title="Enter six digits starting with 1–9" placeholder="Enter pincode" aria-label="Six-digit Indian pincode" value="${readPincode()}">
        <button type="submit">Apply</button>
      </form>
      <div class="groc-places"></div>
      <p>City listings don’t guarantee delivery to every address. Enter your exact pincode for local prices.</p>
    </dialog>
  </section>`;
}

function canBrowse(area) {
  return area.stores.some(s => ['city', 'observed', 'available'].includes(s.status));
}
export function areaMessage(area) {
  if (area.unavailable) return `Zepto, Blinkit and Swiggy Instamart do not deliver to ${area.pincode} right now. Choose another area.`;
  if (!canBrowse(area)) return `Haggle has no verified coverage for ${area.pincode} yet. Try another pincode or check delivery directly with the stores.`;
  const unavailable = area.stores.filter(s => s.status === 'unavailable').map(s => s.name);
  if (unavailable.length) return `Unavailable in ${area.pincode} · ${unavailable.join(', ')}. Check your address with the remaining stores.`;
  const available = area.stores.filter(s => s.status === 'available' || s.status === 'observed');
  if (available.length) return `Local results for ${area.pincode} · ${available.map(s => s.name).join(', ')}. Confirm delivery at checkout.`;
  return `All three stores list ${area.city}. Delivery to ${area.pincode} is unconfirmed.`;
}
export function showArea(root, area) {
  if (!area || area.pincode !== readPincode()) return;
  const label = root.querySelector('#grocPinLabel');
  if (!label) return;
  label.textContent = [area.area, area.city, area.pincode].filter(Boolean).join(' · ');
  const message = root.querySelector('.groc-service');
  message.textContent = areaMessage(area);
  message.classList.toggle('is-warning', !canBrowse(area) || area.stores.some(s => s.status === 'unavailable'));
}

export async function bindLocation(root, onChange) {
  const control = root.querySelector('.groc-location');
  const dialog = control.querySelector('dialog');
  const input = control.querySelector('input');
  const pin = readPincode();
  control.querySelector('#grocPinBtn').onclick = () => {
    dialog.showModal();
    input.select();
  };
  control.querySelector('.groc-location-close').onclick = () => dialog.close();
  function apply(next) {
    if (!/^[1-9]\d{5}$/.test(next)) return;
    dialog.close();
    if (next === pin) return;
    selected = next;
    try { localStorage.setItem(key, next); } catch {}
    onChange();
  }
  control.querySelector('form').onsubmit = e => { e.preventDefault(); apply(input.value); };
  dialog.addEventListener('click', e => {
    const value = e.target.closest('[data-pin]')?.dataset.pin;
    if (value) apply(value);
  });
  try {
    const res = await fetch('/api/grocery/location?pincode=' + pin, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error();
    const area = await res.json();
    if (!control.isConnected || pin !== readPincode()) return;
    showArea(control, area);
    const group = (heading, entries) => `<h3>${heading}</h3><div class="groc-pin-presets">${entries.map(place =>
      `<button class="groc-pin-preset" type="button" data-pin="${escapeHtml(place.pin)}" aria-pressed="${place.pin === pin}">
        ${escapeHtml(place.name || place.city)} <small>${escapeHtml(place.pin)}</small></button>`).join('')}</div>`;
    control.querySelector('.groc-places').innerHTML = group('Bengaluru neighbourhoods', area.neighbourhoods)
      + group('City shortcuts', area.cityPresets);
    return area;
  } catch {
    control.querySelector('.groc-service').textContent = 'Delivery coverage could not be checked. Try again shortly.';
  }
}
