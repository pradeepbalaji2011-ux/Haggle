// Count only time in a visible tab, including across reloads and BFCache restores.
export function scheduleCompanion() {
  if (!/Chrome\/|Chromium\//.test(navigator.userAgent) || /Android|Mobile/.test(navigator.userAgent)
      || matchMedia('(display-mode: standalone)').matches || !window.HTMLDialogElement) return;
  const key = 'hg-companion-visit';
  const read = () => { try { return Number(sessionStorage.getItem(key)) || 0; } catch { return 0; } };
  const save = value => { try { sessionStorage.setItem(key,String(value)); } catch {} };
  let elapsed = read(), start = null, timer;
  if (elapsed < 0) return;
  function stop() {
    clearTimeout(timer);
    if (start !== null) {
      elapsed += performance.now() - start;
      start = null;
      save(elapsed);
    }
  }
  function resume() {
    if (document.hidden || start !== null) return;
    start = performance.now();
    timer = setTimeout(show, Math.max(0,300000-elapsed));
  }
  function show() {
    if (document.hidden) return stop();
    if ([...document.querySelectorAll('dialog[open],.chat-panel.open,[aria-modal=true]:not([hidden]),input:focus,textarea:focus,select:focus,[contenteditable=true]:focus')].some(el => el.getClientRects().length)) {
      timer = setTimeout(show,10000);
      return;
    }
    stop();
    save(-1);
    document.removeEventListener('visibilitychange',sync);
    window.removeEventListener('pagehide',stop);
    window.removeEventListener('pageshow',resume);
    if (document.documentElement.dataset.haggleCompanion || /^(extension|login|profile|register)/.test((location.hash || location.pathname).replace(/^#?\/?/,''))) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'companion-invite';
    dialog.setAttribute('aria-labelledby','companionTitle');
    dialog.innerHTML = '<img src="/images/haggle-icon.png" width="46" height="46" alt=""><h2 id="companionTitle">Take Haggle shopping with you</h2><p>Compare prices while you shop on supported stores. Get the free Chrome Companion ZIP and follow the installation steps.</p><a href="#/extension">Get Haggle Companion</a><button type="button">Maybe later</button>';
    document.body.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.addEventListener('click',e=>{
      if (e.target===dialog || e.target.closest('a,button')) dialog.close();
    });
    dialog.showModal();
  }
  function sync() { if (document.hidden) stop(); else resume(); }
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', resume);
  resume();
}
