/**
 * public/js/chatbot/chatbot.js — Haggle Assistant Widget
 * Clean, context-aware shopping guide matching Haggle's retail design system.
 * Streams verified responses with specs tables, store cards, verdicts, price charts,
 * copy actions, opt-in voice playback, voice input, and Escape/keyboard accessibility.
 */

import { formatPrice } from '../config.js';
import { proxyImg } from '../img.js';

const DEFAULT_STARTERS = [
  { label: 'Best deals', desc: 'Lowest observed prices today', msg: 'What are the best deals right now?' },
  { label: 'Shop by budget', desc: 'Find products in your range', msg: 'Show me phones under ₹20,000' },
  { label: 'Compare groceries', desc: 'Compare packs and prices', msg: 'How does grocery comparison work?' },
  { label: 'How Haggle works', desc: 'Alerts, extension & web app', msg: 'How do I use Haggle?' }
];

const PRODUCT_STARTERS = [
  { label: 'Full specs & details', desc: 'Every verified attribute', msg: 'Tell me everything about this product' },
  { label: 'Compare prices', desc: 'Check offers across stores', msg: 'Compare prices for this product on all sites' },
  { label: 'Should I buy now?', desc: 'Observed price assessment', msg: 'Should I buy this product now?' },
  { label: 'Similar options', desc: 'Comparable alternatives', msg: 'Show similar cheaper alternatives to this product' }
];

const CHAT_ICONS = {
  chat: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 14.5a2 2 0 0 1-2 2H8l-4 3.5V5.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z"/></svg>',
  close: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  expand: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
  collapse: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
  trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
  volOn: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
  volOff: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
  mic: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>',
  send: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>',
  copy: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  box: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
  arrow: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>'
};

function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(url, fallback = '#') {
  if (!url || typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return escapeHtml(trimmed);
  }
  return fallback;
}

function readPageContext() {
  const hash = String(window.location.hash || '');
  const pathname = String(window.location.pathname || '');
  const ctx = { route: hash || pathname || '/' };

  try {
    const pin = localStorage.getItem('haggle_grocery_pincode');
    if (/^[1-9]\d{5}$/.test(pin || '')) ctx.pincode = pin;
  } catch { /* Storage is optional. */ }
  if (ctx.route.includes('/grocery')) {
    ctx.productTitle = document.querySelector('.gpdp-title')?.textContent?.trim().slice(0, 200);
    ctx.pincode ||= '560102';
    return ctx;
  }
  const hashProd = hash.match(/^#\/product\/([^?]+)/);
  const pathProd = pathname.match(/^\/product\/([^/?#]+)/);
  const rawId = hashProd ? hashProd[1] : (pathProd ? pathProd[1] : '');
  if (rawId) {
    try { ctx.productId = decodeURIComponent(rawId); } catch { ctx.productId = rawId; }
    const h1 = document.querySelector('.pdp-title, main h1');
    if (h1?.textContent?.trim()) {
      ctx.productTitle = h1.textContent.trim().slice(0, 200);
    } else {
      const initEl = document.getElementById('haggleInitialProduct');
      if (initEl?.textContent) {
        try {
          const parsed = JSON.parse(initEl.textContent);
          if (parsed?.name || parsed?.title) ctx.productTitle = String(parsed.name || parsed.title).slice(0, 200);
        } catch { /* ignore */ }
      }
    }
  }

  const hashPlat = hash.match(/^#\/platform\/([^?]+)/);
  const pathPlat = pathname.match(/^\/platform\/([^/?#]+)/);
  const rawPlat = hashPlat ? hashPlat[1] : (pathPlat ? pathPlat[1] : '');
  if (rawPlat) {
    try { ctx.platformId = decodeURIComponent(rawPlat).toLowerCase(); } catch { ctx.platformId = rawPlat.toLowerCase(); }
  }

  return ctx;
}

function shortLabel(str, max = 32) {
  const clean = String(str || '').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trim()}…` : clean;
}

class HaggleAssistant {
  constructor() {
    this.messages = [];
    // Voice playback is opt-in (muted by default) so visitors are never startled by auto-speech
    this.isMuted = localStorage.getItem('haggle_chat_muted') !== 'false';
    this.isExpanded = false;
    this.isRecording = false;
    this.speechRecognition = null;
    this.currentAudio = null;
    this.isOpen = false;
    this.isStreaming = false;
    this.chartSeq = 0;
    this.render();
    this.bindContextWatcher();
  }

  render() {
    if (!document.getElementById('chatbot-css')) {
      const link = document.createElement('link');
      link.id = 'chatbot-css';
      link.rel = 'stylesheet';
      link.href = '/css/chatbot.css?v=6';
      document.head.appendChild(link);
    }

    // Floating trigger button
    this.fab = document.createElement('button');
    this.fab.type = 'button';
    this.fab.className = 'chat-fab';
    this.fab.setAttribute('aria-label', 'Ask Haggle assistant');
    this.fab.setAttribute('aria-expanded', 'false');
    this.fab.innerHTML = `<span class="chat-fab-icon" aria-hidden="true">${CHAT_ICONS.chat}</span><span class="chat-fab-label">Ask Haggle</span>`;
    this.fab.addEventListener('click', () => this.togglePanel());
    // Use the same trigger (and focus target) in the phone navigation.
    const tabs = document.getElementById('mobileTabs');
    const phone = window.matchMedia('(max-width: 768px)');
    const placeTrigger = () => {
      const docked = tabs && phone.matches;
      (docked ? tabs : document.body).appendChild(this.fab);
      this.fab.querySelector('.chat-fab-label').textContent = this.isOpen ? 'Close' : docked ? 'Ask' : 'Ask Haggle';
    };
    placeTrigger();
    phone.addEventListener('change', placeTrigger);

    // Chat dialog panel
    this.panel = document.createElement('div');
    this.panel.className = 'chat-panel';
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'false');
    this.panel.setAttribute('aria-label', 'Haggle Assistant');
    this.panel.innerHTML = `
      <header class="chat-header">
        <div class="chat-header-left">
          <img class="chat-brand-mark" src="/images/haggle-logo.jpg?v=2" alt="Haggle" width="32" height="32" />
          <div class="chat-header-info">
            <h2 class="chat-title">Haggle Assistant</h2>
            <p class="chat-subtitle" id="chatStatus">Prices, specs &amp; buying guide</p>
          </div>
        </div>
        <div class="chat-header-actions">
          <button type="button" class="chat-header-btn chat-expand-btn" id="chatExpandBtn" title="Expand panel" aria-label="Expand chat panel">${CHAT_ICONS.expand}</button>
          <button type="button" class="chat-header-btn chat-speaker-btn ${this.isMuted ? 'muted' : ''}" id="chatSpeakerBtn" title="${this.isMuted ? 'Turn on voice replies' : 'Mute voice replies'}" aria-label="${this.isMuted ? 'Turn on voice replies' : 'Mute voice replies'}">${this.isMuted ? CHAT_ICONS.volOff : CHAT_ICONS.volOn}</button>
          <button type="button" class="chat-header-btn" id="chatClearBtn" title="New conversation" aria-label="Clear chat">${CHAT_ICONS.trash}</button>
          <button type="button" class="chat-header-btn" id="chatCloseBtn" title="Close" aria-label="Close chat">${CHAT_ICONS.close}</button>
        </div>
      </header>
      <div class="chat-context-bar" id="chatContextBar" hidden></div>
      <div class="chat-messages" id="chatMessages" role="log" aria-live="polite"></div>
      <div class="chat-typing" id="chatTyping" hidden>
        <div class="typing-dots" aria-label="Haggle Assistant is replying">
          <span class="typing-dot"></span>
          <span class="typing-dot"></span>
          <span class="typing-dot"></span>
        </div>
      </div>
      <div class="chat-chips" id="chatChips" aria-label="Suggested follow-ups"></div>
      <div class="chat-composer">
        <div class="chat-input-shell">
          <textarea class="chat-input" id="chatInput" rows="1" placeholder="Ask Haggle…" maxlength="500" aria-label="Message Haggle Assistant"></textarea>
          <button type="button" class="chat-action-btn chat-mic-btn" id="chatMicBtn" title="Voice input" aria-label="Voice input">${CHAT_ICONS.mic}</button>
          <button type="button" class="chat-action-btn chat-send-btn" id="chatSendBtn" title="Send message" aria-label="Send message">${CHAT_ICONS.send}</button>
        </div>
      </div>
    `;
    document.body.appendChild(this.panel);

    this.panel.querySelector('#chatCloseBtn').addEventListener('click', () => this.closePanel());
    this.panel.querySelector('#chatClearBtn').addEventListener('click', () => this.clearChat());
    this.panel.querySelector('#chatExpandBtn').addEventListener('click', () => this.toggleExpand());
    this.panel.querySelector('#chatSendBtn').addEventListener('click', () => this.sendMessage());
    this.panel.querySelector('#chatSpeakerBtn').addEventListener('click', () => this.toggleMute());
    this.panel.querySelector('#chatMicBtn').addEventListener('click', () => this.toggleMic());

    const input = this.panel.querySelector('#chatInput');
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.sendMessage();
      }
    });
    input.addEventListener('input', () => this.autoResizeInput());

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.isOpen) {
        this.closePanel();
        this.fab.focus();
      }
    });

    this.panel.addEventListener('click', e => {
      const link = e.target.closest('a[href^="#/"]');
      if (link && phone.matches) {
        this.closePanel();
      }
    });

    this.refreshContextUI();
    this.renderWelcome();
  }

  bindContextWatcher() {
    const update = () => setTimeout(() => this.refreshContextUI(), 180);
    window.addEventListener('hashchange', update);
    window.addEventListener('popstate', update);
  }

  refreshContextUI() {
    const ctx = readPageContext();
    const statusEl = this.panel.querySelector('#chatStatus');
    const barEl = this.panel.querySelector('#chatContextBar');
    if (statusEl && !this.isRecording) {
      if (ctx.productTitle) {
        statusEl.textContent = `Viewing · ${shortLabel(ctx.productTitle, 28)}`;
      } else if (ctx.platformId) {
        const pname = ctx.platformId.charAt(0).toUpperCase() + ctx.platformId.slice(1);
        statusEl.textContent = `Browsing · ${pname}`;
      } else {
        statusEl.textContent = 'Prices, specs & buying guide';
      }
    }
    if (barEl) {
      if (ctx.productTitle) {
        barEl.hidden = false;
        barEl.innerHTML = `<span class="chat-context-label">Page context:</span> <span class="chat-context-value">${escapeHtml(shortLabel(ctx.productTitle, 46))}</span>`;
      } else if (ctx.platformId) {
        const pname = ctx.platformId.charAt(0).toUpperCase() + ctx.platformId.slice(1);
        barEl.hidden = false;
        barEl.innerHTML = `<span class="chat-context-label">Store context:</span> <span class="chat-context-value">${escapeHtml(pname)}</span>`;
      } else {
        barEl.hidden = true;
        barEl.innerHTML = '';
      }
    }
  }

  autoResizeInput() {
    const input = this.panel.querySelector('#chatInput');
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 108)}px`;
  }

  renderWelcome() {
    const messagesEl = this.panel.querySelector('#chatMessages');
    const chipsEl = this.panel.querySelector('#chatChips');
    if (!messagesEl) return;
    if (chipsEl) chipsEl.innerHTML = '';

    const ctx = readPageContext();
    const starters = ctx.route.includes('/grocery') ? [
      { label:'Check prices', desc:'Use your delivery area', msg:ctx.productTitle ? 'Compare prices for this product' : 'Amul Taaza milk 500 ml price' },
      { label:'Compare pack sizes', desc:'Calculate cost per kg', msg:'500 g for ₹80 vs 1 kg for ₹150' },
      { label:'Change location', desc:'Delivery by pincode', msg:'How to change grocery location?' },
      { label:'Missing prices', desc:'Understand store coverage', msg:'Why are grocery prices missing?' }
    ] : ctx.productTitle ? PRODUCT_STARTERS : DEFAULT_STARTERS;
    const heading = ctx.productTitle
      ? `Questions about this product?`
      : 'Ask anything about Haggle';
    const sub = ctx.productTitle
      ? `Ask for verified specs, store comparisons, price history, or similar alternatives for ${shortLabel(ctx.productTitle, 52)}.`
      : 'Compare real prices across top Indian retailers, inspect specs, or learn how Haggle works.';

    const wrap = document.createElement('div');
    wrap.className = 'chat-welcome';
    wrap.innerHTML = `
      <div class="chat-welcome-head">
        <h3>${escapeHtml(heading)}</h3>
        <p>${escapeHtml(sub)}</p>
      </div>
      <div class="chat-starter-grid">
        ${starters.map(s => `
          <button type="button" class="chat-starter-card" data-msg="${escapeHtml(s.msg)}">
            <span class="chat-starter-title">${escapeHtml(s.label)}</span>
            <span class="chat-starter-desc">${escapeHtml(s.desc)}</span>
          </button>
        `).join('')}
      </div>
    `;
    wrap.querySelectorAll('.chat-starter-card').forEach(btn => {
      btn.addEventListener('click', () => {
        const msg = btn.getAttribute('data-msg');
        if (msg) this.sendMessage(msg);
      });
    });
    messagesEl.innerHTML = '';
    messagesEl.appendChild(wrap);
  }

  clearChat() {
    this.messages = [];
    this.renderWelcome();
  }

  toggleExpand() {
    this.isExpanded = !this.isExpanded;
    this.panel.classList.toggle('expanded', this.isExpanded);
    const btn = this.panel.querySelector('#chatExpandBtn');
    if (btn) {
      btn.innerHTML = this.isExpanded ? CHAT_ICONS.collapse : CHAT_ICONS.expand;
      btn.title = this.isExpanded ? 'Compact panel' : 'Expand panel';
      btn.setAttribute('aria-label', btn.title);
    }
    this.scrollToBottom();
  }

  togglePanel() {
    if (this.isOpen) this.closePanel();
    else this.openPanel();
  }

  openPanel() {
    this.isOpen = true;
    this.refreshContextUI();
    if (this.messages.length === 0) this.renderWelcome();
    this.panel.classList.add('open');
    this.fab.classList.add('open');
    this.fab.setAttribute('aria-expanded', 'true');
    this.fab.setAttribute('aria-label', 'Close Haggle Assistant');
    this.fab.innerHTML = `<span class="chat-fab-icon" aria-hidden="true">${CHAT_ICONS.close}</span><span class="chat-fab-label">Close</span>`;
    setTimeout(() => {
      if (this.isOpen) this.panel.querySelector('#chatInput')?.focus({ preventScroll: true });
    }, 180);
    this.scrollToBottom();
  }

  closePanel() {
    this.isOpen = false;
    this.panel.classList.remove('open');
    this.fab.classList.remove('open');
    this.fab.setAttribute('aria-expanded', 'false');
    this.fab.setAttribute('aria-label', 'Ask Haggle assistant');
    this.fab.innerHTML = `<span class="chat-fab-icon" aria-hidden="true">${CHAT_ICONS.chat}</span><span class="chat-fab-label">${this.fab.closest('#mobileTabs') ? 'Ask' : 'Ask Haggle'}</span>`;
  }

  addMessage(role, content) {
    const messagesEl = this.panel.querySelector('#chatMessages');
    const welcomeEl = messagesEl.querySelector('.chat-welcome');
    if (welcomeEl) welcomeEl.remove();

    if (role === 'user') {
      this.messages.push({ role, content });
      if (this.messages.length > 20) this.messages = this.messages.slice(-20);
    }

    const msgEl = document.createElement('div');
    msgEl.className = `chat-msg ${role}`;
    if (role === 'user') {
      msgEl.innerHTML = `<div class="msg-bubble">${escapeHtml(content).replace(/\n/g, '<br>')}</div>`;
    } else {
      msgEl.innerHTML = `<div class="msg-bubble">${this.formatContent(content)}</div>`;
    }
    messagesEl.appendChild(msgEl);
    this.scrollToBottom();
    return msgEl;
  }

  addBotMessage(content) {
    const msgEl = this.addMessage('bot', content);
    this.attachCopyButton(msgEl, content);
    if (!this.isMuted) this.speakText(content);
    return msgEl;
  }

  attachCopyButton(msgEl, plainText) {
    if (!msgEl || !plainText) return;
    const footer = document.createElement('div');
    footer.className = 'msg-meta-actions';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'msg-copy-btn';
    copyBtn.setAttribute('aria-label', 'Copy answer');
    copyBtn.innerHTML = `${CHAT_ICONS.copy}<span>Copy</span>`;
    copyBtn.addEventListener('click', async () => {
      const text = plainText.replace(/\*\*/g, '').replace(/`/g, '').trim();
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.innerHTML = `${CHAT_ICONS.check}<span>Copied</span>`;
        setTimeout(() => { copyBtn.innerHTML = `${CHAT_ICONS.copy}<span>Copy</span>`; }, 1600);
      } catch { /* clipboard unavailable */ }
    });
    footer.appendChild(copyBtn);
    msgEl.appendChild(footer);
  }

  formatInline(escapedText) {
    return escapedText
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code class="chat-inline-code">$1</code>');
  }

  formatContent(text) {
    const escaped = escapeHtml(text || '');
    const lines = escaped.split(/\r?\n/);
    const html = [];
    let listType = null;

    const closeList = () => {
      if (listType) {
        html.push(listType === 'ol' ? '</ol>' : '</ul>');
        listType = null;
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        closeList();
        continue;
      }
      const bulletMatch = line.match(/^(?:•|-|\*)\s+(.+)$/);
      const numMatch = line.match(/^(\d+)\.\s+(.+)$/);
      if (bulletMatch) {
        if (listType !== 'ul') {
          closeList();
          html.push('<ul class="chat-list">');
          listType = 'ul';
        }
        html.push(`<li>${this.formatInline(bulletMatch[1])}</li>`);
      } else if (numMatch) {
        if (listType !== 'ol') {
          closeList();
          html.push('<ol class="chat-list chat-list-ordered">');
          listType = 'ol';
        }
        html.push(`<li>${this.formatInline(numMatch[2])}</li>`);
      } else {
        closeList();
        html.push(`<p>${this.formatInline(line)}</p>`);
      }
    }
    closeList();
    return html.join('');
  }

  scrollToBottom() {
    const el = this.panel.querySelector('#chatMessages');
    if (el) requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
  }

  showTyping() {
    const el = this.panel.querySelector('#chatTyping');
    if (el) el.hidden = false;
    this.scrollToBottom();
  }

  hideTyping() {
    const el = this.panel.querySelector('#chatTyping');
    if (el) el.hidden = true;
  }

  async sendMessage(overrideText) {
    if (this.isStreaming) return;
    const input = this.panel.querySelector('#chatInput');
    const text = (overrideText || input?.value || '').trim();
    if (!text) return;

    if (input && !overrideText) {
      input.value = '';
      this.autoResizeInput();
    }

    this.addMessage('user', text);
    this.showTyping();
    this.isStreaming = true;

    const sendBtn = this.panel.querySelector('#chatSendBtn');
    if (sendBtn) sendBtn.disabled = true;

    const historyForApi = this.messages.slice(-10).map(m => ({
      role: m.role === 'bot' ? 'assistant' : 'user',
      content: m.content,
      focusId: m.focusId
    }));
    const pageContext = readPageContext();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: historyForApi, stream: true, pageContext }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      this.hideTyping();

      const messagesEl = this.panel.querySelector('#chatMessages');
      const streamEl = document.createElement('div');
      streamEl.className = 'chat-msg bot';
      streamEl.innerHTML = `<div class="msg-bubble"></div>`;
      messagesEl.appendChild(streamEl);
      const bubble = streamEl.querySelector('.msg-bubble');

      let fullText = '';
      let sseBuffer = '';
      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        sseBuffer += decoder.decode(value, { stream: true });
        const parts = sseBuffer.split('\n');
        sseBuffer = parts.pop() || '';
        const lines = parts.filter(l => l.startsWith('data: '));

        for (const line of lines) {
          try {
            const data = JSON.parse(line.slice(6));
            if (data.token) {
              fullText += data.token;
              bubble.innerHTML = this.formatContent(fullText);
              this.scrollToBottom();
            }
            if (data.done) {
              this.messages.push({ role: 'bot', content: fullText, focusId: data.cards?.[0]?.id });
              if (data.verdict) this.renderVerdict(bubble, data.verdict);
              if (Array.isArray(data.cards) && data.cards.length > 0) this.renderCards(bubble, data.cards);
              if (Array.isArray(data.specTable) && data.specTable.length > 0) this.renderSpecTable(bubble, data.specTable);
              if (Array.isArray(data.miniChart) && data.miniChart.length > 1) this.renderMiniChart(bubble, data.miniChart);
              if (Array.isArray(data.actionLinks) && data.actionLinks.length > 0) this.renderActionLinks(bubble, data.actionLinks);
              this.attachCopyButton(streamEl, fullText);
              if (Array.isArray(data.chips) && data.chips.length > 0) this.renderChips(data.chips);
              if (!this.isMuted) this.speakText(data.spokenSummary || fullText);
              requestAnimationFrame(() => {
                const container = this.panel.querySelector('#chatMessages');
                if (container) container.scrollTop = Math.max(0, streamEl.offsetTop - 12);
              });
            }
          } catch { /* skip malformed SSE lines */ }
        }
      }
    } catch (err) {
      this.hideTyping();
      this.addBotMessage("I couldn't reach the server right now. Please try again in a moment, or search directly in the Haggle search bar above.");
      console.warn('[HaggleAssistant] Stream error:', err.message);
    } finally {
      this.isStreaming = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  renderVerdict(bubble, verdict) {
    if (!verdict || !verdict.label) return;
    const lvl = verdict.level === 'good' ? 'good' : (verdict.level === 'wait' ? 'wait' : 'fair');
    const prefix = lvl === 'good' ? 'Price signal' : (lvl === 'wait' ? 'Timing note' : 'Assessment');
    const el = document.createElement('div');
    el.className = `chat-verdict chat-verdict-${lvl}`;
    el.innerHTML = `<span class="chat-verdict-key">${prefix}</span><span class="chat-verdict-val">${escapeHtml(verdict.label)}</span>`;
    bubble.prepend(el);
  }

  renderCards(bubble, cards) {
    if (!cards || cards.length === 0) return;
    const container = document.createElement('div');
    container.className = 'chat-product-cards';
    cards.forEach(card => {
      const cardEl = document.createElement('a');
      cardEl.className = 'chat-product-card';
      const safeName = escapeHtml(card.name || 'Product');
      const safeStore = escapeHtml(card.store || 'Store');
      const safeRating = card.rating ? escapeHtml(card.rating) : null;
      const safeImage = sanitizeUrl(card.image, '');
      const proxiedImage = safeImage ? proxyImg(safeImage) : '';
      const targetUrl = card.haggleUrl || card.buyUrl;
      const safeUrl = sanitizeUrl(targetUrl, '#');
      const isInternal = targetUrl && (targetUrl.startsWith('/') || targetUrl.startsWith('#'));
      const formattedPrice = escapeHtml(card.formattedPrice || (card.price != null ? formatPrice(card.price) : ''));
      const discountText = card.discountPercent > 0 ? `${Math.round(card.discountPercent)}% off` : '';

      cardEl.href = safeUrl;
      if (!isInternal) {
        cardEl.target = '_blank';
        cardEl.rel = 'noopener noreferrer';
      }
      cardEl.innerHTML = `
        <div class="chat-card-thumb">
          ${proxiedImage
            ? `<img class="chat-card-img" src="${proxiedImage}" alt="${safeName}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"><span class="chat-card-img-ph" style="display:none;" aria-hidden="true">${CHAT_ICONS.box}</span>`
            : `<span class="chat-card-img-ph" aria-hidden="true">${CHAT_ICONS.box}</span>`}
        </div>
        <div class="chat-card-details">
          <div class="chat-card-title" title="${safeName}">${safeName}</div>
          <div class="chat-card-meta">${safeStore}${safeRating ? ` · ${safeRating}★` : ''}${discountText ? ` · ${discountText}` : ''}</div>
          ${formattedPrice ? `<div class="chat-card-price">${formattedPrice}${card.originalPrice ? ` <span class="chat-card-mrp">${escapeHtml(formatPrice(card.originalPrice))}</span>` : ''}</div>` : ''}
        </div>
        <span class="chat-card-go" aria-hidden="true">${CHAT_ICONS.arrow}</span>
      `;
      container.appendChild(cardEl);
    });
    bubble.appendChild(container);
    this.scrollToBottom();
  }

  renderSpecTable(bubble, specGroups) {
    const valid = (specGroups || []).filter(g => Array.isArray(g?.rows) && g.rows.length > 0);
    if (valid.length === 0) return;
    const totalRows = valid.reduce((sum, g) => sum + g.rows.length, 0);
    const details = document.createElement('details');
    details.className = 'chat-specs-disclosure';
    details.innerHTML = `
      <summary class="chat-specs-summary">
        <span>Verified specifications (${totalRows})</span>
        <span class="chat-specs-toggle" aria-hidden="true">+</span>
      </summary>
      <div class="chat-specs-body">
        ${valid.map(g => `
          <div class="chat-spec-group">
            <div class="chat-spec-group-title">${escapeHtml(g.group || 'Details')}</div>
            <dl class="chat-spec-dl">
              ${g.rows.map(r => `
                <div class="chat-spec-row">
                  <dt>${escapeHtml(r.label)}</dt>
                  <dd>${escapeHtml(r.value)}</dd>
                </div>
              `).join('')}
            </dl>
          </div>
        `).join('')}
      </div>
    `;
    bubble.appendChild(details);
  }

  renderActionLinks(bubble, links) {
    const clean = (links || []).filter(l => l && l.label && l.href);
    if (clean.length === 0) return;
    const row = document.createElement('div');
    row.className = 'chat-action-links';
    clean.slice(0, 6).forEach(link => {
      const a = document.createElement('a');
      a.className = 'chat-action-link';
      a.href = sanitizeUrl(link.href, '#');
      a.textContent = link.label;
      row.appendChild(a);
    });
    bubble.appendChild(row);
  }

  renderMiniChart(bubble, points) {
    if (!points || points.length < 2) return;
    const chartBox = document.createElement('div');
    chartBox.className = 'chat-mini-chart-box';
    const gradId = `chatChartGrad-${++this.chartSeq}`;

    const prices = points.map(p => Number(p.price)).filter(Number.isFinite);
    if (prices.length < 2) return;
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    const range = (maxP - minP) || 1;
    const w = 300;
    const h = 68;
    const pad = 10;

    const coords = points.map((p, idx) => {
      const x = pad + (idx / (points.length - 1)) * (w - 2 * pad);
      const y = h - pad - ((Number(p.price) - minP) / range) * (h - 2 * pad);
      return { x, y, price: Number(p.price), date: p.date || '' };
    });
    const pathData = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    const areaData = `${pathData} L ${coords[coords.length - 1].x.toFixed(1)} ${h} L ${coords[0].x.toFixed(1)} ${h} Z`;

    chartBox.innerHTML = `
      <div class="chat-chart-header">
        <span class="chat-chart-title">Observed price trend</span>
        <span class="chat-chart-range">${escapeHtml(formatPrice(minP))} – ${escapeHtml(formatPrice(maxP))}</span>
      </div>
      <div class="chat-svg-wrapper">
        <svg class="chat-svg-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Observed price history chart">
          <defs>
            <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="currentColor" stop-opacity="0.16"/>
              <stop offset="100%" stop-color="currentColor" stop-opacity="0.0"/>
            </linearGradient>
          </defs>
          <path d="${areaData}" fill="url(#${gradId})"/>
          <path d="${pathData}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          ${coords.map(c => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="2.75" fill="var(--bg-surface, #FFFFFF)" stroke="currentColor" stroke-width="1.8"><title>${escapeHtml(c.date)}: ${escapeHtml(formatPrice(c.price))}</title></circle>`).join('')}
        </svg>
      </div>
    `;
    bubble.appendChild(chartBox);
    this.scrollToBottom();
  }

  renderChips(chips) {
    const chipsEl = this.panel.querySelector('#chatChips');
    if (!chipsEl) return;
    chipsEl.innerHTML = '';
    (chips || []).slice(0, 3).forEach(c => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-chip';
      btn.textContent = c.label;
      btn.setAttribute('data-msg', c.msg || c.label);
      btn.addEventListener('click', () => {
        const msg = btn.getAttribute('data-msg');
        if (msg) this.sendMessage(msg);
      });
      chipsEl.appendChild(btn);
    });
  }

  async speakText(text) {
    if (this.isMuted) return;
    const plainText = String(text || '')
      .replace(/\*\*/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .slice(0, 300);

    if (this.serverTtsAvailable === undefined) {
      try {
        const statusRes = await fetch('/api/tts/status');
        if (statusRes.ok) {
          const statusData = await statusRes.json().catch(() => ({}));
          this.serverTtsAvailable = Boolean(statusData.available);
        } else {
          this.serverTtsAvailable = false;
        }
      } catch {
        this.serverTtsAvailable = false;
      }
    }

    if (this.serverTtsAvailable === true) {
      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: plainText })
        });
        const ct = String(res.headers.get('content-type') || '');
        if (res.ok && ct.includes('audio/')) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          if (this.currentAudio) { this.currentAudio.pause(); this.currentAudio = null; }
          this.currentAudio = new Audio(url);
          this.currentAudio.play().catch(() => this.speakWithBrowser(plainText));
          this.currentAudio.onended = () => URL.revokeObjectURL(url);
          return;
        }
        this.serverTtsAvailable = false;
      } catch { /* fall through */ }
    }
    this.speakWithBrowser(plainText);
  }

  speakWithBrowser(text) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-IN';
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    const tryVoice = () => {
      const voices = window.speechSynthesis.getVoices();
      if (voices.length === 0) return;
      const preferred = ['Google UK English Female', 'Microsoft Heera', 'Microsoft Zira', 'Samantha'];
      const match = voices.find(v => preferred.some(name => v.name.includes(name))) ||
        voices.find(v => v.lang.includes('en'));
      if (match) utterance.voice = match;
    };
    if (window.speechSynthesis.getVoices().length > 0) tryVoice();
    else window.speechSynthesis.onvoiceschanged = () => { tryVoice(); window.speechSynthesis.onvoiceschanged = null; };
    window.speechSynthesis.speak(utterance);
  }

  toggleMute() {
    this.isMuted = !this.isMuted;
    localStorage.setItem('haggle_chat_muted', String(this.isMuted));
    const btn = this.panel.querySelector('#chatSpeakerBtn');
    if (btn) {
      btn.innerHTML = this.isMuted ? CHAT_ICONS.volOff : CHAT_ICONS.volOn;
      btn.classList.toggle('muted', this.isMuted);
      btn.title = this.isMuted ? 'Turn on voice replies' : 'Mute voice replies';
      btn.setAttribute('aria-label', btn.title);
    }
    if (this.isMuted) {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
      if (this.currentAudio) { this.currentAudio.pause(); this.currentAudio = null; }
    }
  }

  toggleMic() {
    if (this.isRecording) this.stopMic();
    else this.startMic();
  }

  startMic() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      this.addBotMessage('Speech recognition is not supported in this browser. Try Chrome or Edge for voice input.');
      return;
    }
    this.speechRecognition = new SpeechRecognition();
    this.speechRecognition.lang = 'en-IN';
    this.speechRecognition.continuous = false;
    this.speechRecognition.interimResults = false;
    this.speechRecognition.onresult = (e) => {
      const transcript = e.results[0][0].transcript;
      const input = this.panel.querySelector('#chatInput');
      if (input) input.value = transcript;
      this.stopMic();
      this.sendMessage();
    };
    this.speechRecognition.onerror = () => this.stopMic();
    this.speechRecognition.onend = () => { if (this.isRecording) this.stopMic(); };

    try {
      this.speechRecognition.start();
      this.isRecording = true;
      const micBtn = this.panel.querySelector('#chatMicBtn');
      if (micBtn) { micBtn.classList.add('recording'); micBtn.title = 'Stop recording'; }
      const status = this.panel.querySelector('#chatStatus');
      if (status) status.textContent = 'Listening…';
    } catch {
      this.isRecording = false;
    }
  }

  stopMic() {
    if (this.speechRecognition) {
      try { this.speechRecognition.stop(); } catch { /* ignore */ }
      this.speechRecognition = null;
    }
    this.isRecording = false;
    const micBtn = this.panel.querySelector('#chatMicBtn');
    if (micBtn) { micBtn.classList.remove('recording'); micBtn.title = 'Voice input'; }
    this.refreshContextUI();
  }
}

let chatbotInstance = null;

export function initChatbot() {
  if (!chatbotInstance) {
    chatbotInstance = new HaggleAssistant();
  }
  return chatbotInstance;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initChatbot);
} else {
  initChatbot();
}
