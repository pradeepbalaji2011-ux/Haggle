import { cityKey } from './bus.js?v=2';

let catalogue, nextCheck=0, additions=Promise.resolve([]);
function newPlaces() {
  if (Date.now()>=nextCheck) {
    nextCheck=Date.now()+300000;
    additions=fetch('/api/buses/places',{signal:AbortSignal.timeout(5000)})
      .then(r=>r.ok?r.json():[]).then(list=>Array.isArray(list)?list:[]).catch(()=>[]);
  }
  return additions;
}
const rowHeight = 44;
export function bindPlaces(form, popular) {
  const dialog = form.querySelector('dialog');
  const find = dialog.querySelector('input');
  const viewport = dialog.querySelector('.bt-viewport');
  const rows = viewport.firstElementChild;
  let field, places = popular, matches = places, active = 0;
  catalogue ||= fetch('/bus-places.txt').then(r=>{
    if (!r.ok) throw Error('Place index unavailable');
    return r.text();
  }).then(text=>[...new Set([...popular,...text.trim().split('\n')])]).catch(()=>{
    catalogue=null;
    return popular;
  });
  const draw = () => {
    const first = Math.max(0,Math.floor(viewport.scrollTop/rowHeight)-3);
    const count = Math.ceil(viewport.clientHeight/rowHeight)+7;
    rows.style.height = matches.length*rowHeight+'px';
    rows.replaceChildren(...matches.slice(first,first+count).map((name,i)=>{
      const option=document.createElement('div');
      const index=first+i;
      option.textContent=name;
      option.id='bus-place-'+index;
      option.dataset.index=index;
      option.setAttribute('role','option');
      option.setAttribute('aria-selected',index===active);
      option.setAttribute('aria-posinset',index+1);
      option.setAttribute('aria-setsize',matches.length);
      option.style.top=index*rowHeight+'px';
      return option;
    }));
    if (rows.querySelector('#bus-place-'+active)) find.setAttribute('aria-activedescendant','bus-place-'+active);
    else find.removeAttribute('aria-activedescendant');
  };
  function filter() {
    const q=cityKey(find.value);
    matches=q?places.filter(p=>cityKey(p).includes(q)):places;
    active=0;
    viewport.scrollTop=0;
    dialog.querySelector('small').textContent=matches.length?
      matches.length.toLocaleString('en-IN')+' places · Service depends on route and date':'No match. You can also type a place in the route form.';
    draw();
  }
  function select(index) {
    if (!matches[index]) return;
    field.value=matches[index];
    field.dispatchEvent(new Event('input',{bubbles:true}));
    dialog.close();
  }
  viewport.onscroll=draw;
  rows.onclick=e=>select(Number(e.target.dataset.index));
  find.oninput=filter;
  find.onkeydown=e=>{
    if (e.key==='Enter') {e.preventDefault();select(active);return;}
    const step={ArrowDown:1,ArrowUp:-1,PageDown:7,PageUp:-7}[e.key];
    if (!step || !matches.length) return;
    e.preventDefault();
    active=Math.max(0,Math.min(matches.length-1,active+step));
    const y=active*rowHeight;
    if(y<viewport.scrollTop) viewport.scrollTop=y;
    if(y+rowHeight>viewport.scrollTop+viewport.clientHeight) viewport.scrollTop=y+rowHeight-viewport.clientHeight;
    draw();
  };
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.onclick=e=>{if(e.target===dialog)dialog.close();};
  for(const trigger of form.querySelectorAll('[data-place]')) {
    const input=form.elements[trigger.dataset.place];
    trigger.onclick=()=>{
      updatePlaces();
      field=input;
      dialog.querySelector('h2').textContent=trigger.getAttribute('aria-label');
      find.value='';
      dialog.showModal();
      find.focus();
      filter();
    };
    input.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();trigger.click();}};
  }
  function updatePlaces(){
    const show=list=>{
      if(!form.isConnected || list.length<=places.length)return;
      places=list;
      if(dialog.open)filter();
    };
    const base=catalogue;
    if(!base)return;
    base.then(show);
    Promise.all([base,newPlaces()]).then(([all,extra])=>show([...new Set([...all,...extra])].sort((a,b)=>a.localeCompare(b))));
  }
  updatePlaces();
}
