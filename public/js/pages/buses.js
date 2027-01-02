import { bindPlaces } from '../bus-places.js?v=2';
import { cachedResult, loadResult } from '../bus-results.js';
import { escapeHtml as esc } from '../product-card.js?v=2';
import { cityKey, cityName, groupDepartures, travelDay, indiaTime, validPlace, validTravelDate } from '../bus.js?v=2';

const sites = ['Paytm', 'MakeMyTrip', 'AbhiBus', 'Cleartrip', 'redBus'];
const cities = 'Bengaluru Chennai Mumbai Pune Delhi Hyderabad Jaipur Mysuru Kochi Coimbatore Madurai Tirupati Goa Mangalore Vijayawada Ahmedabad Kolkata Lucknow Nagpur Hubli Chandigarh Manali Varanasi Indore Bhopal Ooty Pondicherry Visakhapatnam Surat Agra'.split(' ');
const popular = [['Bengaluru','Chennai'],['Mumbai','Pune'],['Delhi','Jaipur Rajasthan'],['Hyderabad','Bengaluru']];
const money = n => '₹' + Number(n).toLocaleString('en-IN',{maximumFractionDigits:2});
const dayLabel = d => new Date(d+'T12:00:00+05:30').toLocaleDateString('en-IN',{day:'numeric',month:'short',weekday:'short',timeZone:'Asia/Kolkata'});
const time = stamp => stamp.slice(11);
const link = (url,text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
const calculator = `<details class="bt-calc"><summary>Compare totals after fees and coupons</summary>
  <p>Enter amounts for the same seat on two sites. Include taxes in fees. Only count discounts you qualify for.</p>
  ${['A','B'].map(v=>`<fieldset><legend>Quote ${v}</legend>${['Fare','Fees','Discount'].map(field=>`<label>${field} (₹)<input type="number" inputmode="decimal" min="0" max="100000" step=".01" placeholder="0"></label>`).join('')}</fieldset>`).join('')}
  <output aria-live="polite"></output></details>`;

function bindCalculator(el) {
  el.oninput = () => {
    const totals = [...el.querySelectorAll('fieldset')].map(row => {
      const [fare, fees, discount] = [...row.querySelectorAll('input')].map(i=>i.validity.valid ? Math.round(Number(i.value)*100) : NaN);
      return fare>0 && discount<=fare+fees ? fare+fees-discount : NaN;
    });
    const [a,b]=totals;
    el.querySelector('output').textContent = !totals.every(Number.isFinite) ? 'Enter two valid quotes.' :
      `A ${money(a/100)} · B ${money(b/100)} · ${a===b?'Same total':(a<b?'A':'B')+' saves '+money(Math.abs(a-b)/100)}`;
  };
}

const photoPath = slug => '/images/buses/' + slug + '.webp';
function busPhoto(row, index) {
  const site = row.offers.find(o => o.servicePhoto);
  const fleet = row.offers.find(o => o.fleetPhoto)?.fleetPhoto;
  const sample = row.sleeper && !row.seater ? 'sleeper' : row.ac ? 'airavat' : 'express';
  const options = [
    site && [site.servicePhoto, site.site + ' photo'],
    fleet && [photoPath(fleet), 'Operator fleet'],
    [photoPath(sample), 'Sample bus'],
    [photoPath('coach'), 'Sample bus']
  ].filter(Boolean);
  const [src, label] = options.shift();
  return `<figure class="bt-photo">
    <img src="${esc(src)}" alt="${esc(label)}" width="156" height="100"
      data-backups="${esc(JSON.stringify(options))}" loading="${index<4?'eager':'lazy'}"
      decoding="async" referrerpolicy="no-referrer">
    <figcaption>${esc(label)}</figcaption></figure>`;
}

function recoverPhoto(event) {
  const img = event.target;
  if (!img.dataset.backups) return;
  const options = JSON.parse(img.dataset.backups);
  if (!options.length) return;
  const [src,label] = options.shift();
  img.dataset.backups = JSON.stringify(options);
  img.nextElementSibling.textContent = img.alt = label;
  img.src = src;
}

export function renderBuses(root, params) {
  const from = cityName(cityKey(params.get('from') || 'Bengaluru'));
  const to = cityName(cityKey(params.get('to') || 'Chennai'));
  const date = params.get('date') || travelDay(1);
  const search = params.has('date');
  root.innerHTML = `<section class="bt ${search?'bt-results':''}">
    <header><div><small>HAGGLE &nbsp; / &nbsp; BUS TICKETS</small><h1>${search?'Compare departures':'Where to next?'}</h1>
      ${search?'':'<p>Compare bus fares, stops and travel times across booking sites.</p>'}</div>
      <img src="/images/buses/coach.webp" alt=""></header>
    <form class="bt-route">
      <div class="bt-place"><label>From<input autocomplete="off" name="origin" required maxlength="80" value="${esc(from)}"></label><button type="button" data-place="origin" aria-label="Choose departure city" aria-haspopup="dialog">⌄</button></div>
      <button type="button" aria-label="Swap cities" class="bt-swap">⇄</button>
      <div class="bt-place"><label>To<input autocomplete="off" name="destination" required maxlength="80" value="${esc(to)}"></label><button type="button" data-place="destination" aria-label="Choose arrival city" aria-haspopup="dialog">⌄</button></div>
      <label>Travel date<input name="date" type="date" required min="${travelDay()}" value="${esc(date)}"></label>
      <button class="bt-go">Search buses</button>
      <dialog class="bt-picker" aria-labelledby="bt-place-title"><div>
        <button type="button" aria-label="Close places">×</button><h2 id="bt-place-title"></h2>
        <input type="search" placeholder="Search all places" aria-label="Search all places" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="bt-options">
        <small aria-live="polite"></small>
        <div class="bt-viewport" id="bt-options" role="listbox" aria-label="Places"><div></div></div>
      </div></dialog>
    </form>
    <div class="bt-body"></div>
    <details><summary>About bus photos</summary><p>Booking sites may supply a photo for a departure. Operator fleet photos show another coach from the same company. Sample buses illustrate the type of vehicle. The bus assigned may vary. <a href="/images/buses/credits.txt" target="_blank" rel="noopener">Photo credits</a></p></details>
    ${calculator}
    <details><summary>Which fares can I compare?</summary><p>We check your travel date on Paytm and read published schedules on MakeMyTrip, AbhiBus and Cleartrip. redBus opens separately. Place suggestions do not guarantee service. A site may publish only some departures or just one day. We show only future departures for your chosen date in Indian time.</p></details>
    <details><summary>How do I choose a seat or cancel a booking?</summary><p>Links open booking results or a route page. Choose the operator and departure time shown here, then confirm the date, coach, boarding point and seat, then check the total and refund terms before paying. For changes, contact the site where you booked.</p></details>
    </section>`;
  const form = root.querySelector('.bt-route');
  bindPlaces(form,cities);
  const body = root.querySelector('.bt-body');
  bindCalculator(root.querySelector('.bt-calc'));
  const {origin, destination, date:day} = form.elements;
  const go = (a,b,d) => {
    const hash = '#/buses?' + new URLSearchParams({from:cityKey(a),to:cityKey(b),date:d});
    if (location.hash === hash) renderBuses(root,new URLSearchParams(hash.split('?')[1]));
    else location.hash = hash;
  };
  form.querySelector('.bt-swap').onclick = () => {
    [origin.value,destination.value]=[destination.value,origin.value];
    destination.setCustomValidity('');
    if (search && form.checkValidity()) form.requestSubmit();
  };
  form.oninput = () => destination.setCustomValidity('');
  form.onsubmit = e => {
    e.preventDefault();
    if (![origin,destination].every(i=>validPlace(cityKey(i.value))) || cityKey(origin.value)===cityKey(destination.value)) {
      destination.setCustomValidity('Enter two different city names.'); form.reportValidity(); return;
    }
    go(origin.value,destination.value,day.value);
  };
  if (search) day.onchange=()=>{if(day.value && form.checkValidity())form.requestSubmit();};
  if (!search) {
    body.innerHTML = `<h2>Popular routes</h2><div class="bt-pop">${popular.map(([a,b],i)=>`<button data-route="${i}">${a} <span>→</span> ${b}</button>`).join('')}</div>
      <h2>Before you book</h2><p>Check the exact pickup point and overnight arrival date. Compare the same seat type and include service fees.</p>`;
    body.querySelectorAll('button').forEach((btn,i)=>btn.onclick=()=>go(...popular[i],day.value || travelDay(1)));
    return;
  }
  if (!form.checkValidity() || !validTravelDate(date) || !validPlace(cityKey(from)) || !validPlace(cityKey(to)) || cityKey(from)===cityKey(to)) {
    body.textContent='Choose two different cities and today or a later date.'; return;
  }
  body.innerHTML=`<div class="bt-dates">${[-1,0,1].map(offset=>{
    const d = new Date(Date.parse(date)+offset*86400000).toISOString().slice(0,10);
    return `<button data-day="${d}" ${!validTravelDate(d)?'disabled':''} aria-pressed="${!offset}">${dayLabel(d)}</button>`;
  }).join('')}</div>
  <small class="bt-refresh" aria-live="polite"></small><div class="bt-choices"></div><div class="bt-available"></div>
  <div class="bt-tools"><select aria-label="Sort buses" name="sort"><option value="fare">Lowest fare</option><option value="start">Earliest departure</option><option value="minutes">Shortest trip</option><option value="end">Earliest arrival</option></select>
    <select name="site" aria-label="Booking site"><option value="">All sites</option>${sites.filter(site=>site!=='redBus').map(site=>`<option>${site}</option>`).join('')}</select>
    <input name="stop" placeholder="Operator or stop" aria-label="Operator or stop">
    <select name="hour" aria-label="Departure time"><option value="">Any departure</option><option value="0">Before 6 am</option><option value="1">6 am – noon</option><option value="2">Noon – 6 pm</option><option value="3">After 6 pm</option></select></div>
  <div class="bt-chips">${['AC','Non-AC','Sleeper','Seater','Volvo','4★ & up','Live tracking','2+ sites'].map(label=>`<button aria-pressed="false">${label}</button>`).join('')}</div>
  <p role="status"></p><div class="bt-sites"></div><div class="bt-note"></div><div class="bt-list"></div><button class="bt-more" hidden>Show more buses</button>`;
  for (const btn of body.querySelectorAll('[data-day]')) btn.onclick=()=>go(from,to,btn.dataset.day);
  const calendar=body.querySelector('.bt-available');
  calendar.onclick=e=>{if(e.target.dataset.day) go(from,to,e.target.dataset.day);};
  const responses = new Map();
  for(const site of sites) {
    const hit=cachedResult(from,to,date,site);
    if(hit)responses.set(site,hit);
  }
  const list=body.querySelector('.bt-list'), more=body.querySelector('.bt-more');
  list.addEventListener('error',recoverPhoto,true);
  let limit=16;
  const value=name=>body.querySelector(`[name="${name}"]`).value;
  const draw=()=>{
    if (!body.isConnected) return;
    const filters=[...body.querySelectorAll('.bt-chips [aria-pressed=true]')].map(el=>el.textContent);
    const pending=sites.filter(site=>site!=='redBus' && !responses.has(site)).length;
    const siteFilter=value('site'), hour=value('hour');
    const sort=value('sort'), query=value('stop').trim().toLowerCase();
    const now=indiaTime(Date.now());
    const all=[...responses.values()].flatMap(r=>r.rows).filter(r=>r.start>now && r.start.startsWith(date));
    const rows=groupDepartures(all.filter(r=>{
      if (siteFilter && r.site!==siteFilter) return false;
      if (hour && Math.floor(Number(time(r.start).slice(0,2))/6)!==Number(hour)) return false;
      if (query && ![r.operator,r.coach,...r.boarding,...r.dropping,...r.amenities].join(' ').toLowerCase().includes(query)) return false;
      return filters.every(k=>({'AC':r.ac,'Non-AC':!r.ac,Sleeper:r.sleeper,Seater:r.seater,Volvo:/volvo/i.test(r.coach),'4★ & up':r.rating>=4,'Live tracking':r.tracking,'2+ sites':true})[k]);
    })).filter(r=>!filters.includes('2+ sites')||r.offers.length>1)
      .sort((a,b)=>a[sort]===b[sort]?a.fare-b.fare:a[sort]<b[sort]?-1:1);
    const responding = [...responses.values()].filter(x=>all.some(r=>r.site===x.site));
    const status = pending ? `Checking ${pending} more…` : responding.length === 1
      ? 'Fares from '+responding[0].site+' only'
      : responding.length ? 'Fares from '+responding.length+' sites' : 'No confirmed fares';
    body.querySelector('[role=status]').textContent=`${rows.length} ${rows.length===1?'departure':'departures'} · ${status} · Starting fares per person, fees may vary`;
    const note = body.querySelector('.bt-note');
    note.innerHTML = !pending && responding.length===1
      ? '<p>No second site confirmed a fare for this date. Check the route links or <button type="button">compare your own quotes</button>.</p>' : '';
    if (responding.some(x=>x.snapshot)) note.insertAdjacentHTML('beforeend','<p>Published fares from the last two hours. Check the time under each offer and confirm availability before booking.</p>');
    const manual = note.querySelector('button');
    if (manual) manual.onclick = () => {
      const calculator = root.querySelector('.bt-calc');
      calculator.open = true;
      calculator.scrollIntoView({block:'center'});
      calculator.querySelector('input').focus({preventScroll:true});
    };
    const ambiguous=responses.get('Paytm');
    if (ambiguous?.choices?.length) {
      const choices=body.querySelector('.bt-choices');
      choices.textContent='Choose a location for Paytm results ';
      for (const place of ambiguous.choices.filter(validPlace)) {
        const button=document.createElement('button');
        button.textContent=cityName(place);
        button.onclick=()=>ambiguous.place===cityKey(from)?go(place,to,date):go(from,place,date);
        choices.append(button);
      }
    }
    const days=new Map();
    for (const item of responses.values()) {
      for (const day of item.dates || []) {
        if (!validTravelDate(day)) continue;
        if (!days.has(day)) days.set(day,[]);
        days.get(day).push(item.site);
      }
    }
    calendar.innerHTML=days.size ? '<small>Recently observed dates · Select a date to check availability</small><div>'+
      [...days.keys()].sort().map(d=>`<button data-day="${d}" aria-pressed="${d===date}">${dayLabel(d)} · ${days.get(d).join(', ')}</button>`).join('')+'</div>' : '';
    const booking = offer => {
      const data=responses.get(offer.site);
      // Text fragments can highlight the operator in supporting browsers. The rider still chooses the departure.
      const url=data.url+'#:~:text='+encodeURIComponent(offer.operator).replaceAll('-','%2D');
      return link(url,(data.dated?'Find on ':'Open route on ')+offer.site+' · '+money(offer.fare)+' ↗');
    };
    const links = sites.map(site=>{
      const data=responses.get(site);
      const logo=`<img src="/images/bus-sites/${site}.png" alt="" width="22" height="22">`;
      if (!data?.url) return `<span>${logo}${site} · ${data?'Unavailable':'Checking…'}</span>`;
      const label=all.filter(r=>r.site===site).length || (data.unavailable?'Open site':data.dated?'Search date':'Check date');
      return `<a href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">${logo}${site} · ${label}</a>`;
    });
    body.querySelector('.bt-sites').innerHTML=links.join('');
    more.hidden=rows.length<=limit;
    const open = new Set([...list.querySelectorAll('details[open]')].map(el=>el.dataset.key));
    list.innerHTML=rows.slice(0,limit).map((r,index)=>{
      const key=esc([r.operator,r.start,r.end,r.coach].join('|'));
      const multiple=r.offers.length>1;
      return `<article>
        <div class="bt-trip">
          ${busPhoto(r,index)}
          <div><h3>${esc(r.operator)} ${r.rating?`<small>★ ${r.rating}</small>`:''}</h3><p>${esc(r.coach)}${r.tracking?' · Live tracking':''}</p></div>
          <div class="bt-time"><strong>${time(r.start)}</strong><span>${Math.floor(r.minutes/60)}h ${r.minutes%60}m</span><strong>${time(r.end)}${r.start.slice(0,10)!==r.end.slice(0,10)?` <small>${dayLabel(r.end.slice(0,10))}</small>`:''}</strong></div>
          <div><strong>${money(r.fare)}</strong><p>${r.seats?r.seats+' seats left':esc(r.site)}</p></div>
        </div>
        <div class="bt-book"><span>Match ${esc(r.operator)} · ${dayLabel(date)}, ${time(r.start)} IST</span>${booking(r.offers[0])}</div>
        <details data-key="${key}" ${open.has(key)?'open':''}><summary>${multiple?'Compare '+r.offers.length+' sites':'Stops & fare'} · ${r.offers.map(o=>o.site+' '+money(o.fare)).join(' · ')}</summary>
        <p>${multiple?'Operator, times and class match. Confirm the exact service and seat. ':''}Select ${dayLabel(date)} on the booking site.</p>
        ${r.offers.map(o=>`<section><strong>${booking(o)}</strong> · Checked ${new Date(responses.get(o.site).checked).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'})} IST
          <p>${esc(o.coach)} · ${esc(o.amenities.join(' · ').replaceAll('_',' '))}</p>
          ${o.boarding.length?`<p><b>Boarding</b> ${esc(o.boarding.join(' · '))}</p>`:''}
          ${o.dropping.length?`<p><b>Drop-off</b> ${esc(o.dropping.join(' · '))}</p>`:''}</section>`).join('')}</details>
        </article>`;
    }).join('') || `<p>${pending?'Looking up dated fares…':all.length?'No departures match these filters.':'No dated fares could be verified. Try another date or check the booking sites above.'}</p>`;
  };
  body.querySelector('.bt-tools').oninput=()=>{limit=16;draw();};
  body.querySelectorAll('.bt-chips button').forEach(btn=>btn.onclick=()=>{
    btn.setAttribute('aria-pressed',btn.getAttribute('aria-pressed')!=='true');
    limit=16;draw();
  });
  more.onclick=()=>{limit+=16;draw();};
  draw();
  let frame;
  const refresh=body.querySelector('.bt-refresh');
  const identities=()=>new Set([...responses.values()].flatMap(r=>r.rows)
    .map(r=>JSON.stringify([r.site,r.operator,r.coach,r.start,r.end])));
  async function poll(first) {
    if(!body.isConnected)return;
    if(first || !document.hidden) {
      const before=identities();
      await Promise.all(sites.map(async site=>{
        if(first && responses.has(site))return;
        const data=await loadResult(from,to,date,site);
        if(!body.isConnected)return;
        responses.set(site,data);
        if(!frame) frame=requestAnimationFrame(()=>{frame=null;draw();});
      }));
      if(!body.isConnected)return;
      const added=first?0:[...identities()].filter(k=>!before.has(k)).length;
      const checked=Math.max(0,...[...responses.values()].filter(r=>r.rows.length).map(r=>r.checked || 0));
      const stamp=checked?new Date(checked).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'}):'';
      refresh.textContent=(added?added+(added===1?' new listing · ':' new listings · '):'')+(stamp?'Latest fare check '+stamp+' IST · ':'')+'Refreshes automatically while open';
    }
    setTimeout(()=>poll(false),120000);
  }
  poll(true);
  // Start the most useful request on intent, without polling every route.
  for (const button of body.querySelectorAll('[data-day]')) {
    const warm=()=>{if(!button.disabled)loadResult(from,to,button.dataset.day,'Paytm');};
    button.onpointerenter=warm;
    button.onfocus=warm;
  }
}
