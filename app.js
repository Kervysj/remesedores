/* bridigistore · Remesas v2 — interfaz (revendedor + administrador). Toda la lógica de dinero se valida en el servidor. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const S = { token: null, role: null, me: null, adm: null, calc: null, mode: 'pay', route: null, filter: 'all', reqId: null, knownPending: null, prevStatus: null, timer: null };

/* ------------------------------ utilidades ------------------------------ */
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n, c) => nf(n) + ' ' + c;
const rateNum = n => Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
// Tasas y márgenes: acepta coma o punto decimal.
const parseNum = v => { v = String(v || '').trim().replace(/\s/g, '').replace(',', '.'); return v === '' ? NaN : Number(v); };
// Montos: además entiende 1.500 o 1.500,25 como mil quinientos.
const parseAmt = v => {
  v = String(v || '').trim().replace(/\s/g, '');
  if (!v) return NaN;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)) v = v.replace(/,/g, '');
  else v = v.replace(',', '.');
  return Number(v);
};
const fdate = d => d ? new Date(d).toLocaleString('es-VE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const ago = d => { const m = Math.max(0, Math.round((Date.now() - new Date(d)) / 60000)); return m < 1 ? 'ahora' : m < 60 ? 'hace ' + m + ' min' : m < 1440 ? 'hace ' + Math.round(m / 60) + ' h' : fdate(d); };
const label = r => (r.fromName || r.from) + ' → ' + (r.toName || r.to);
const rateText = r => r.op === 'div' ? rateNum(r.base) + ' ' + r.from + ' = 1 ' + r.to : '1 ' + r.from + ' = ' + rateNum(r.base) + ' ' + r.to;
const rateTextAt = (r, v) => r.op === 'div' ? rateNum(v) + ' ' + r.from + ' = 1 ' + r.to : '1 ' + r.from + ' = ' + rateNum(v) + ' ' + r.to;
const STATUS = { PENDIENTE: 'Pendiente de pago', PAGADA: 'Pagada', RECHAZADA: 'Rechazada', SOLICITADO: 'Solicitado', PAGADO: 'Pagado', RECHAZADO: 'Rechazado', GANANCIA: 'Ganancia', RETIRO: 'Retiro', REVERSO: 'Devuelto', AJUSTE: 'Ajuste' };
const tag = s => '<span class="tag ' + esc(s) + '">' + esc(STATUS[s] || s) + '</span>';
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now() + Math.random().toString(16).slice(2)) ;

function toast(msg, bad) { const t = $('toast'); t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), bad ? 4200 : 2600); }
function beep() { try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, .22].forEach(t => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(.15, a.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + t + .18); o.start(a.currentTime + t); o.stop(a.currentTime + t + .2); }); } catch (e) { } }
async function copy(text, msg) { try { await navigator.clipboard.writeText(text); } catch (e) { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (_) { } t.remove(); } toast(msg || 'Copiado'); }
function busy(btn, fn) { return async function () { if (btn.disabled) return; const old = btn.textContent; btn.disabled = true; btn.textContent = 'Procesando…'; try { await fn(); } finally { btn.disabled = false; btn.textContent = old; } }(); }
const waLink = (phone, text) => 'https://wa.me/' + String(phone || '').replace(/\D/g, '') + '?text=' + encodeURIComponent(text);

/* ------------------------------ servidor ------------------------------ */
async function api(action, data) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ action, token: S.token }, data || {})), signal: ctl.signal });
    const j = await r.json();
    if (!j.ok) { const e = new Error(j.message || 'Error'); e.code = j.code; if (j.code === 'SESION' && S.token) logout(j.message); throw e; }
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Sin respuesta del servidor. Revisa tu conexión.');
    if (e instanceof TypeError) throw new Error('No hay conexión. Intenta de nuevo.');
    throw e;
  } finally { clearTimeout(to); }
}
const fail = e => toast(e.message || 'Error', true);

/* ------------------------------ sesión ------------------------------ */
function saveSession() { lsSet('bds', { token: S.token, role: S.role, exp: Date.now() + 5.5 * 3600e3 }); }
function logout(msg) {
  S.token = null; S.role = null; S.me = null; S.adm = null; S.knownPending = null; S.prevStatus = null;
  clearInterval(S.timer); lsSet('bds', null); document.title = 'bridigistore · Remesas';
  ['vRev', 'vAdm'].forEach(i => $(i).classList.add('hidden')); $('vLogin').classList.remove('hidden');
  $('inLic').value = ''; $('inPin').value = ''; $('loginErr').textContent = msg || ''; closeSheet();
}
function startPolling(fn, ms) { clearInterval(S.timer); S.timer = setInterval(() => { if (!document.hidden && $('modal').classList.contains('hidden')) fn().catch(() => { }); }, ms); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.token) (S.role === 'adm' ? loadAdm() : loadMe()).catch(() => { }); });

/* ------------------------------ navegación ------------------------------ */
function go(id) {
  const app = id[0] === 'a' ? $('vAdm') : $('vRev');
  app.querySelectorAll('.view').forEach(v => v.classList.toggle('hidden', v.id !== id));
  app.querySelectorAll('.bnav button').forEach(b => b.classList.toggle('on', b.dataset.go === id));
  window.scrollTo(0, 0);
}
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go);
});

/* ------------------------------ entrada ------------------------------ */
$('loginTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; document.querySelectorAll('#loginTabs button').forEach(x => x.classList.toggle('on', x === b)); $('fRev').classList.toggle('hidden', b.dataset.tab !== 'rev'); $('fAdm').classList.toggle('hidden', b.dataset.tab !== 'adm'); $('loginErr').textContent = ''; };
$('fRev').onsubmit = async e => { e.preventDefault(); $('loginErr').textContent = ''; await busy($('btnLic'), async () => { try { const j = await api('login', { license: $('inLic').value }); S.token = j.token; S.role = 'rev'; saveSession(); enterRev(); } catch (err) { $('loginErr').textContent = err.message; } }); };
$('fAdm').onsubmit = async e => { e.preventDefault(); $('loginErr').textContent = ''; await busy($('btnPin'), async () => { try { const j = await api('adminLogin', { pin: $('inPin').value }); S.token = j.token; S.role = 'adm'; saveSession(); enterAdm(); } catch (err) { $('loginErr').textContent = err.message; } }); };
$('revOut').onclick = () => logout();
$('admOut').onclick = () => logout();

/* ============================================================
   REVENDEDOR
   ============================================================ */
function enterRev() {
  $('vLogin').classList.add('hidden'); $('vRev').classList.remove('hidden'); go('rHome');
  loadMe().catch(fail); startPolling(loadMe, 45000);
}
async function loadMe() {
  const d = await api('me');
  const first = !S.me; const oldRate = S.me && S.me.rates.find(r => r.id === S.route);
  // aviso cuando pagan una operación
  if (S.prevStatus) d.ops.forEach(o => { if (S.prevStatus[o.id] === 'PENDIENTE' && o.status === 'PAGADA') { toast('✅ Pagamos ' + o.id + ' · +' + money(o.profit, o.currency) + ' a tu saldo'); beep(); } });
  S.prevStatus = {}; d.ops.forEach(o => S.prevStatus[o.id] = o.status);
  S.me = d; renderRev(first);
  const nr = d.rates.find(r => r.id === S.route);
  if (oldRate && nr && oldRate.base !== nr.base) { toast('La tasa base de ' + nr.from + '→' + nr.to + ' cambió a ' + rateNum(nr.base), true); }
  recalc('init');
}
function renderRev(first) {
  const d = S.me, u = d.user;
  $('revWho').textContent = u.name.split(' ')[0];
  // licencia por vencer
  const lw = $('licWarn'); const dias = u.expiry ? Math.ceil((new Date(u.expiry + 'T23:59:59') - Date.now()) / 864e5) : null;
  if (dias !== null && dias <= 7) { lw.textContent = '⚠ Tu licencia vence ' + (dias <= 0 ? 'hoy' : 'en ' + dias + ' día' + (dias === 1 ? '' : 's')) + '. Renueva con bridigistore para no perder el acceso.'; lw.classList.remove('hidden'); } else lw.classList.add('hidden');
  // inicio
  const bal = Object.entries(d.balances).filter(([, v]) => v !== 0);
  $('heroBal').innerHTML = bal.length ? bal.map(([c, v]) => esc(money(v, c))).join('<br>') : '0,00';
  const pend = Object.entries(d.pending).filter(([, v]) => v > 0);
  $('heroPend').textContent = pend.length ? '+ ' + pend.map(([c, v]) => money(v, c)).join(' · ') + ' por acreditar (operaciones pendientes)' : '';
  $('rateCards').innerHTML = d.rates.length ? d.rates.map(r => `<div class="rate"><div><b>${esc(label(r))}</b><br><small>${esc(rateText(r))} · tu margen máx. ${r.maxMargin}%</small></div><strong>${rateNum(r.base)}</strong><div class="row2" style="grid-column:1/-1"><button class="btn ghost small" data-quote="${esc(r.id)}">Cotizar</button><button class="btn ghost small" data-share="${esc(r.id)}">Compartir mi tasa</button></div></div>`).join('') : '<div class="empty">Todavía no hay tasas activas. Escribe a bridigistore.</div>';
  // ruta del cotizador
  const sel = $('qRoute'), keep = S.route && d.rates.some(r => r.id === S.route) ? S.route : (d.rates[0] && d.rates[0].id);
  sel.innerHTML = d.rates.map(r => `<option value="${esc(r.id)}">${esc(label(r))} (${esc(r.from)}→${esc(r.to)})</option>`).join('');
  if (keep) { sel.value = keep; if (keep !== S.route || first) { S.route = keep; initRoute(); } } else S.route = null;
  renderOps(); renderBal();
}
document.addEventListener('click', e => {
  const q = e.target.closest('[data-quote]'); if (q) { S.route = q.dataset.quote; $('qRoute').value = S.route; initRoute(); go('rQuote'); }
  const s = e.target.closest('[data-share]'); if (s) { const r = S.me.rates.find(x => x.id === s.dataset.share); const m = Math.min(lsGet('m_' + r.id, 1), r.maxMargin); shareRate(r, m); }
});

/* ---------- cotizador ---------- */
const curRate = () => S.me && S.me.rates.find(r => r.id === S.route);
function calcular(r, amount, m) { // misma fórmula que el servidor
  const f = m / 100, applied = r.op === 'div' ? r.base * (1 + f) : r.base * (1 - f);
  const dest = r2(r.op === 'div' ? amount / applied : amount * applied), baseDest = r2(r.op === 'div' ? amount / r.base : amount * r.base);
  return { applied, dest, baseDest, profit: r2(baseDest - dest) };
}
function initRoute() {
  const r = curRate(); if (!r) return;
  const m = Math.min(lsGet('m_' + r.id, 1), r.maxMargin);
  $('qMargin').value = String(m).replace('.', ','); $('qAmount').value = '';
  $('qMaxHint').textContent = '(máximo ' + r.maxMargin + '%)';
  const set = [...new Set([0.5, 1, 2, 3, r.maxMargin])].filter(x => x > 0 && x <= r.maxMargin).sort((a, b) => a - b);
  $('qChips').innerHTML = set.map(x => `<button data-m="${x}">${x}%</button>`).join('');
  S.reqId = null; recalc('init');
}
$('qRoute').onchange = () => { S.route = $('qRoute').value; initRoute(); };
$('qMode').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.mode = b.dataset.mode; document.querySelectorAll('#qMode button').forEach(x => x.classList.toggle('on', x === b)); $('qAmount').value = ''; recalc('init'); };
$('qChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('qMargin').value = String(b.dataset.m).replace('.', ','); recalc('chip'); };
['qAmount', 'qClient', 'qRecipient', 'qPayRef'].forEach(i => $(i).addEventListener('input', () => recalc(i)));
$('qMargin').addEventListener('input', () => recalc('margin'));
$('qOffered').addEventListener('input', () => recalc('offered'));

function recalc(src) {
  S.reqId = src === 'init' ? S.reqId : null; // si cambia algo, es otra operación
  const r = curRate(); S.calc = null;
  if (!r) { $('qReview').disabled = true; return; }
  $('qCur').textContent = S.mode === 'pay' ? r.from : r.to;
  $('qAmountLbl').textContent = S.mode === 'pay' ? 'Monto que paga tu cliente (' + r.from + ')' : 'Monto que debe recibir el destinatario (' + r.to + ')';
  $('qBigLbl').textContent = S.mode === 'pay' ? 'Tu cliente recibe' : 'Tu cliente debe pagar';
  $('qBaseLine').textContent = 'Tasa base bridigistore: ' + rateText(r);
  // margen (viene del margen o de la tasa que ofrece)
  let m = parseNum($('qMargin').value), msg = '';
  if (src === 'offered') { const o = parseNum($('qOffered').value); if (o > 0) { m = Math.round((r.op === 'div' ? (o / r.base - 1) : (1 - o / r.base)) * 1e6) / 1e4; $('qMargin').value = String(m).replace('.', ','); } else m = NaN; }
  if (!(m >= 0 && m <= r.maxMargin)) {
    const range = r.op === 'div' ? 'Tu tasa debe estar entre ' + rateNum(r.base) + ' y ' + rateNum(r.base * (1 + r.maxMargin / 100)) : 'Tu tasa debe estar entre ' + rateNum(r.base * (1 - r.maxMargin / 100)) + ' y ' + rateNum(r.base);
    msg = src === 'offered' ? range : !(m >= 0) ? 'Escribe un margen entre 0 y ' + r.maxMargin + '%' : 'El margen máximo es ' + r.maxMargin + '%';
    m = NaN;
  }
  if (m >= 0) { const ap = r.op === 'div' ? r.base * (1 + m / 100) : r.base * (1 - m / 100); if (src !== 'offered') $('qOffered').value = String(Math.round(ap * 1e6) / 1e6).replace('.', ','); }
  document.querySelectorAll('#qChips button').forEach(b => b.classList.toggle('on', m >= 0 && Number(b.dataset.m) === m));
  $('qMaxHint').textContent = msg || '(máximo ' + r.maxMargin + '%)'; $('qMaxHint').style.color = msg ? 'var(--bad)' : '';
  // monto
  let amount = parseAmt($('qAmount').value);
  if (S.mode === 'receive' && amount > 0 && m >= 0) { const ap = r.op === 'div' ? r.base * (1 + m / 100) : r.base * (1 - m / 100); amount = r2(r.op === 'div' ? amount * ap : amount / ap); }
  let ok = m >= 0 && amount > 0;
  if (ok && amount < r.min) { ok = false; $('qMaxHint').textContent = 'El monto mínimo es ' + money(r.min, r.from); $('qMaxHint').style.color = 'var(--bad)'; }
  const L = $('qLines');
  if (!ok) { $('qBig').textContent = '—'; $('qProfit').textContent = '—'; L.innerHTML = ''; $('qReview').disabled = true; return; }
  const c = calcular(r, amount, m); S.calc = { r, amount, margin: m, ...c };
  $('qBig').textContent = S.mode === 'pay' ? money(c.dest, r.to) : money(amount, r.from);
  L.innerHTML = [['Tu cliente paga', money(amount, r.from)], ['Destinatario recibe', money(c.dest, r.to)], ['Tasa base', rateText(r)], ['Tasa que ofreces', rateTextAt(r, c.applied)]].map(x => `<div><span>${x[0]}</span><b>${esc(x[1])}</b></div>`).join('');
  $('qProfit').textContent = money(c.profit, r.to);
  const complete = $('qClient').value.trim().length >= 2 && $('qRecipient').value.trim().length >= 8;
  $('qReview').disabled = !complete;
}
function quoteText(c) { return 'Cotización bridigistore\nEnvías: ' + money(c.amount, c.r.from) + '\nRecibe: ' + money(c.dest, c.r.to) + '\nTasa: ' + rateTextAt(c.r, c.applied) + '\nTasa referencial, confirma antes de enviar.'; }
$('qCopy').onclick = () => { if (!S.calc) return toast('Escribe un monto primero', true); copy(quoteText(S.calc), 'Cotización copiada'); };
$('qShare').onclick = () => { const c = S.calc; if (!c) return toast('Escribe un monto primero', true); shareRate(c.r, c.margin); };

$('qReview').onclick = () => {
  const c = S.calc; if (!c) return;
  openSheet(`<h2>Revisa antes de registrar</h2><p class="muted">Esta operación no se puede editar después.</p><div class="review">${[['Ruta', label(c.r)], ['Tu cliente paga', money(c.amount, c.r.from)], ['Destinatario recibe', money(c.dest, c.r.to)], ['Tu ganancia', money(c.profit, c.r.to)], ['Cliente', $('qClient').value.trim()], ['Destinatario', $('qRecipient').value.trim()]].map(x => `<div><span>${x[0]}</span><b>${esc(x[1])}</b></div>`).join('')}</div><div class="row2"><button class="btn ghost" id="cNo">Volver</button><button class="btn primary" id="cYes">Confirmar</button></div>`, () => {
    $('cNo').onclick = closeSheet;
    $('cYes').onclick = () => busy($('cYes'), async () => {
      try {
        S.reqId = S.reqId || uuid();
        const j = await api('createOperation', { requestId: S.reqId, route: c.r.id, baseSeen: c.r.base, amount: c.amount, margin: c.margin, client: $('qClient').value, recipient: $('qRecipient').value, payRef: $('qPayRef').value });
        lsSet('m_' + c.r.id, c.margin); S.reqId = null; const o = j.operation;
        ['qAmount', 'qClient', 'qRecipient', 'qPayRef'].forEach(i => $(i).value = ''); recalc('init');
        const txt = 'Hola, registré la operación ' + o.id + ': pagar ' + money(o.pay, o.currency) + ' (' + o.route + ').';
        openSheet(`<h2>✅ Operación registrada</h2><p class="muted">${esc(o.id)} · bridigistore ya recibió el aviso y pagará al destinatario. Tu ganancia de <b>${esc(money(o.profit, o.currency))}</b> se acredita cuando se pague.</p>${S.me.adminWhatsapp ? '<a class="btn lime block" target="_blank" rel="noopener" href="' + esc(waLink(S.me.adminWhatsapp, txt)) + '">Avisar por WhatsApp</a>' : ''}<button class="btn primary block" id="okGo">Ver mis operaciones</button>`, () => { $('okGo').onclick = () => { closeSheet(); go('rOps'); }; });
        loadMe().catch(() => { });
      } catch (err) { closeSheet(); fail(err); if (err.code === 'TASA_CAMBIO') loadMe().catch(() => { }); else if (err.code !== 'ERROR' || /conexión|respuesta/i.test(err.message)) { /* conserva requestId para reintento seguro */ } else S.reqId = null; }
    });
  });
};

/* ---------- imagen para compartir ---------- */
async function shareRate(r, margin) {
  try {
    const applied = r.op === 'div' ? r.base * (1 + margin / 100) : r.base * (1 - margin / 100);
    const blob = await poster(r, applied, S.me.user);
    const file = new File([blob], 'tasa-bridigistore.png', { type: 'image/png' });
    const text = 'Tasa de hoy ' + label(r) + ': ' + rateTextAt(r, applied) + (S.me.user.whatsapp ? '\nWhatsApp: ' + S.me.user.whatsapp : '') + '\nTasa referencial, confirma antes de enviar.';
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text }); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); toast('Imagen descargada'); }
  } catch (e) { if (e && e.name !== 'AbortError') toast('No se pudo crear la imagen', true); }
}
async function poster(r, applied, user) {
  try { await document.fonts.load('700 40px Poppins'); } catch (e) { }
  const c = document.createElement('canvas'); c.width = c.height = 1080; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 1080, 1080); g.addColorStop(0, '#3F5A1C'); g.addColorStop(1, '#9CC43A'); x.fillStyle = g; x.fillRect(0, 0, 1080, 1080);
  x.fillStyle = 'rgba(255,255,255,.08)'; x.beginPath(); x.arc(960, 120, 330, 0, 7); x.fill();
  const rr = (X, Y, W, H, R) => { x.beginPath(); x.moveTo(X + R, Y); x.arcTo(X + W, Y, X + W, Y + H, R); x.arcTo(X + W, Y + H, X, Y + H, R); x.arcTo(X, Y + H, X, Y, R); x.arcTo(X, Y, X + W, Y, R); x.closePath(); };
  x.fillStyle = '#fff'; rr(70, 70, 560, 170, 40); x.fill();
  try { const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'logo.svg'; }); x.drawImage(im, 90, 90, 520, 130); } catch (e) { x.fillStyle = '#3F5A1C'; x.font = '700 56px Poppins,sans-serif'; x.fillText('bridigistore', 100, 180); }
  const fit = (t, w, px, wt) => { let s = px; x.font = wt + ' ' + s + 'px Poppins,sans-serif'; while (x.measureText(t).width > w && s > 24) { s -= 2; x.font = wt + ' ' + s + 'px Poppins,sans-serif'; } };
  x.fillStyle = '#fff'; fit('TASA DE HOY', 920, 96, 800); x.fillText('TASA DE HOY', 80, 400);
  x.fillStyle = '#D4EA5C'; fit(label(r).toUpperCase(), 920, 44, 600); x.fillText(label(r).toUpperCase(), 80, 480);
  const line = rateTextAt(r, applied); x.fillStyle = '#fff'; fit(line, 920, 88, 800); x.fillText(line, 80, 640);
  x.fillStyle = 'rgba(255,255,255,.16)'; rr(70, 730, 940, 200, 36); x.fill();
  x.fillStyle = '#fff'; fit(user.name, 840, 42, 600); x.fillText(user.name, 110, 818);
  x.fillStyle = '#D4EA5C'; fit(user.whatsapp ? 'WhatsApp: ' + user.whatsapp : 'Consulta disponibilidad por mensaje', 840, 34, 500); x.fillText(user.whatsapp ? 'WhatsApp: ' + user.whatsapp : 'Consulta disponibilidad por mensaje', 110, 878);
  x.fillStyle = 'rgba(255,255,255,.75)'; x.font = '500 26px Poppins,sans-serif'; x.fillText('Tasa referencial. Confirma antes de realizar tu operación.', 80, 1010);
  return new Promise(res => c.toBlob(res, 'image/png'));
}

/* ---------- operaciones ---------- */
$('opFilter').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.filter = b.dataset.f; document.querySelectorAll('#opFilter button').forEach(x => x.classList.toggle('on', x === b)); renderOps(); };
function opCard(o, admin) {
  return `<div class="op"><div class="op-h"><b>${esc(o.id)}${admin ? ' · ' + esc(o.rev) : ''}</b>${tag(o.status)}</div><small>${esc(fdate(o.date))} · ${esc(o.route)} · ${esc(o.client)}</small><div class="pay">${esc(money(o.pay, o.currency))}</div><div class="meta"><span>Cliente pagó <b>${esc(money(o.amount, o.route.split('-')[0]))}</b></span><span>${admin ? 'Ganancia rev.' : 'Tu ganancia'} <b>${esc(money(o.profit, o.currency))}</b></span><span>Tasa <b>${esc(rateNum(o.applied))}</b></span><span>Margen <b>${esc(o.margin)}%</b></span></div>${o.status === 'PAGADA' && o.paidRef ? '<div class="meta"><span>Ref. de pago <b>' + esc(o.paidRef) + '</b></span></div>' : ''}${o.status === 'RECHAZADA' && o.note ? '<div class="meta"><span>Motivo <b>' + esc(o.note) + '</b></span></div>' : ''}</div>`;
}
function renderOps() {
  const all = S.me.ops, list = S.filter === 'all' ? all : all.filter(o => o.status === S.filter);
  $('opList').innerHTML = list.length ? list.map(o => opCard(o, false)).join('') : '<div class="empty">No hay operaciones aquí todavía.</div>';
  const p = all.filter(o => o.status === 'PENDIENTE').length; const dot = $('opsDot'); dot.textContent = p; dot.classList.toggle('hidden', !p);
}

/* ---------- saldo y retiros ---------- */
function renderBal() {
  const d = S.me, cur = [...new Set([...Object.keys(d.balances), ...Object.keys(d.pending), ...d.rates.map(r => r.to)])];
  $('balCards').innerHTML = cur.map(c => `<div class="bal"><div><small>Saldo disponible</small><br><strong>${esc(money(d.balances[c] || 0, c))}</strong></div><div style="text-align:right"><small>Por acreditar</small><br><b>${esc(money(d.pending[c] || 0, c))}</b></div></div>`).join('') || '<div class="empty">Aún no tienes saldo.</div>';
  const keep = $('wCur').value; $('wCur').innerHTML = cur.map(c => `<option>${esc(c)}</option>`).join(''); if (cur.includes(keep)) $('wCur').value = keep;
  $('wList').innerHTML = d.withdrawals.length ? d.withdrawals.map(w => `<div class="op"><div class="op-h"><b>${esc(w.id)}</b>${tag(w.status)}</div><div class="pay">${esc(money(w.amount, w.currency))}</div><small>${esc(fdate(w.date))}${w.status === 'PAGADO' && w.paidRef ? ' · Ref. ' + esc(w.paidRef) : ''}${w.status === 'RECHAZADO' && w.note ? ' · ' + esc(w.note) : ''}</small></div>`).join('') : '<div class="empty">Sin retiros todavía.</div>';
  $('mList').innerHTML = d.movements.length ? d.movements.map(m => `<div class="op"><div class="op-h">${tag(m.type)}<b style="color:${m.amount < 0 ? 'var(--bad)' : 'var(--ok)'}">${m.amount > 0 ? '+' : ''}${esc(money(m.amount, m.currency))}</b></div><small>${esc(fdate(m.date))} · ${esc(m.note || m.ref || '')}</small></div>`).join('') : '<div class="empty">Aquí verás cada ganancia que se acredite.</div>';
}
$('wSend').onclick = () => busy($('wSend'), async () => {
  const amount = parseAmt($('wAmt').value);
  if (!(amount > 0)) return toast('Escribe el monto a retirar', true);
  if ($('wData').value.trim().length < 8) return toast('Escribe dónde quieres recibirlo', true);
  try { const j = await api('requestWithdrawal', { currency: $('wCur').value, amount, payoutData: $('wData').value }); toast('Retiro ' + j.id + ' solicitado. Te avisaremos al pagarlo.'); $('wAmt').value = ''; await loadMe(); } catch (e) { fail(e); }
});

/* ============================================================
   ADMINISTRADOR
   ============================================================ */
function enterAdm() { $('vLogin').classList.add('hidden'); $('vAdm').classList.remove('hidden'); go('aPay'); loadAdm().catch(fail); startPolling(loadAdm, 20000); }
async function loadAdm() {
  const d = await api('adminDashboard'); const ids = d.pending.map(o => o.id);
  if (S.knownPending && ids.some(i => !S.knownPending.includes(i))) { toast('🔔 Nueva operación por pagar'); beep(); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
  S.knownPending = ids; S.adm = d; document.title = (ids.length ? '(' + ids.length + ') ' : '') + 'bridigistore · Remesas'; renderAdm();
}
const sumObj = (o, empty) => { const e = Object.entries(o || {}).filter(([, v]) => v); return e.length ? e.map(([c, v]) => money(v, c)).join('<br>') : (empty || '0,00'); };
function renderAdm() {
  const d = S.adm, t = d.totals;
  $('aSum').innerHTML = `<div class="hl"><small>Total por pagar ahora</small><strong>${sumObj(t.porPagar)}</strong></div><div><small>Operaciones pendientes</small><strong>${t.opsPendientes}</strong></div><div><small>Retiros pendientes</small><strong>${t.retirosPendientes}</strong></div><div><small>Pagado hoy</small><strong>${sumObj(t.pagadoHoy)}</strong></div><div><small>Ganancias que debes a revendedores</small><strong>${sumObj(t.gananciaDebida)}</strong></div>`;
  $('aCount').textContent = t.opsPendientes || ''; $('aWdCount').textContent = t.retirosPendientes || '';
  [['aPayDot', t.opsPendientes], ['aWdDot', t.retirosPendientes]].forEach(([i, n]) => { $(i).textContent = n; $(i).classList.toggle('hidden', !n); });
  $('aPending').innerHTML = d.pending.length ? d.pending.map(o => `<div class="op"><div class="op-h"><b>${esc(o.id)} · ${esc(o.rev)}</b><small>${esc(ago(o.date))}</small></div><small>${esc(o.route)} · Cliente: ${esc(o.client)}${o.payRef ? ' · Ref. cliente: ' + esc(o.payRef) : ''}</small><div class="pay">PAGAR ${esc(money(o.pay, o.currency))}</div><div class="meta"><span>Cliente pagó <b>${esc(money(o.amount, o.route.split('-')[0]))}</b></span><span>Ganancia rev. <b>${esc(money(o.profit, o.currency))}</b></span></div><div class="rec">${esc(o.recipient)}</div><div class="acts"><button class="btn ghost small" data-cpd="${esc(o.id)}">Copiar datos</button><button class="btn ghost small" data-cpm="${esc(o.id)}">Copiar monto</button><button class="btn danger small" data-rej="${esc(o.id)}">Rechazar</button><button class="btn primary small" data-pay="${esc(o.id)}">Marcar pagada</button></div></div>`).join('') : '<div class="empty">🎉 No hay nada por pagar.</div>';
  $('aRecent').innerHTML = d.recent.length ? d.recent.map(o => opCard(o, true)).join('') : '<div class="empty">Aún no hay operaciones cerradas.</div>';
  $('aWdList').innerHTML = d.withdrawals.length ? d.withdrawals.map(w => `<div class="op"><div class="op-h"><b>${esc(w.rev)}</b>${tag(w.status)}</div><small>${esc(w.id)} · ${esc(fdate(w.date))}</small><div class="pay">${w.status === 'SOLICITADO' ? 'PAGAR ' : ''}${esc(money(w.amount, w.currency))}</div><div class="rec">${esc(w.payout)}</div>${w.status === 'SOLICITADO' ? `<div class="acts"><button class="btn ghost small" data-cpw="${esc(w.id)}">Copiar datos</button><button class="btn ghost small" data-cpwm="${esc(w.id)}">Copiar monto</button><button class="btn danger small" data-rejw="${esc(w.id)}">Rechazar</button><button class="btn primary small" data-payw="${esc(w.id)}">Marcar pagado</button></div>` : (w.paidRef ? '<small>Ref. ' + esc(w.paidRef) + '</small>' : '')}</div>`).join('') : '<div class="empty">No hay retiros.</div>';
  $('aRevList').innerHTML = d.resellers.length ? d.resellers.map(r => `<div class="op"><div class="op-h"><b>${esc(r.name)}</b>${!r.active ? '<span class="tag off">Suspendido</span>' : r.expired ? '<span class="tag RECHAZADA">Vencido</span>' : '<span class="tag PAGADA">Activo</span>'}</div><small>${esc(r.id)} · ${esc(r.whatsapp || 'sin WhatsApp')} · vence ${esc(r.expiry || 'nunca')}</small><div class="meta"><span>Operaciones <b>${r.ops}</b></span><span>Saldo <b>${esc(Object.entries(r.balances).filter(([, v]) => v).map(([c, v]) => money(v, c)).join(' · ') || '0,00')}</b></span></div><div class="acts"><button class="btn ghost small" data-editrev="${esc(r.id)}">Editar / renovar</button><button class="btn ghost small" data-adjrev="${esc(r.id)}">Ajustar saldo</button></div></div>`).join('') : '<div class="empty">Crea tu primer revendedor.</div>';
  $('aRateList').innerHTML = d.rates.map(r => `<div class="op"><div class="op-h"><b>${esc(label(r))}</b>${r.active ? '<span class="tag PAGADA">Activa</span>' : '<span class="tag off">Inactiva</span>'}</div><div class="pay">${r.base ? esc(rateText(r)) : 'Sin tasa'}</div><div class="meta"><span>Mínimo <b>${esc(money(r.min, r.from))}</b></span><span>Margen máx. <b>${r.maxMargin}%</b></span></div><small>Actualizada ${esc(fdate(r.updated))}</small><div class="acts"><button class="btn primary small full" data-editrate="${esc(r.id)}">Cambiar tasa base</button></div></div>`).join('');
}
const pendOp = id => S.adm.pending.find(o => o.id === id), wd = id => S.adm.withdrawals.find(w => w.id === id);
const plain = n => Number(n).toFixed(2).replace('.', ',');
document.addEventListener('click', e => {
  if (S.role !== 'adm') return; const t = e.target.closest('button'); if (!t) return; const D = t.dataset;
  if (D.cpd) copy(pendOp(D.cpd).recipient, 'Datos copiados');
  else if (D.cpm) copy(plain(pendOp(D.cpm).pay), 'Monto copiado');
  else if (D.cpw) copy(wd(D.cpw).payout, 'Datos copiados');
  else if (D.cpwm) copy(plain(wd(D.cpwm).amount), 'Monto copiado');
  else if (D.pay) confirmAct('Marcar como pagada', 'Confirma que ya pagaste ' + money(pendOp(D.pay).pay, pendOp(D.pay).currency) + ' al destinatario. Su ganancia (' + money(pendOp(D.pay).profit, pendOp(D.pay).currency) + ') pasará al saldo de ' + pendOp(D.pay).rev + '.', 'Referencia del pago (opcional)', 'Sí, ya pagué', ref => api('adminPayOp', { id: D.pay, ref }));
  else if (D.rej) confirmAct('Rechazar operación', 'La operación quedará rechazada y no se acreditará ganancia.', 'Motivo (opcional)', 'Rechazar', note => api('adminRejectOp', { id: D.rej, note }), true);
  else if (D.payw) confirmAct('Marcar retiro pagado', 'Confirma que ya enviaste ' + money(wd(D.payw).amount, wd(D.payw).currency) + ' a ' + wd(D.payw).rev + '.', 'Referencia del pago (opcional)', 'Sí, ya pagué', ref => api('adminPayWithdrawal', { id: D.payw, ref }));
  else if (D.rejw) confirmAct('Rechazar retiro', 'El monto vuelve al saldo del revendedor.', 'Motivo (opcional)', 'Rechazar', note => api('adminRejectWithdrawal', { id: D.rejw, note }), true);
  else if (D.editrev) revForm(S.adm.resellers.find(r => r.id === D.editrev));
  else if (D.adjrev) adjForm(S.adm.resellers.find(r => r.id === D.adjrev));
  else if (D.editrate) rateForm(S.adm.rates.find(r => r.id === D.editrate));
});
function confirmAct(title, text, fieldLbl, okLbl, run, danger) {
  openSheet(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><label for="caVal">${esc(fieldLbl)}</label><input id="caVal" maxlength="80" autocomplete="off"><div class="row2"><button class="btn ghost" id="caNo">Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="caYes">${esc(okLbl)}</button></div>`, () => {
    $('caNo').onclick = closeSheet;
    $('caYes').onclick = () => busy($('caYes'), async () => { try { await run($('caVal').value); closeSheet(); toast('Listo'); await loadAdm(); } catch (e) { closeSheet(); fail(e); loadAdm().catch(() => { }); } });
  });
}
const today = (plus) => { const d = new Date(); d.setDate(d.getDate() + (plus || 0)); return d.toLocaleDateString('en-CA'); };
$('aNewRev').onclick = () => revForm(null);
function revForm(r) {
  openSheet(`<h2>${r ? 'Editar revendedor' : 'Nuevo revendedor'}</h2><label for="rfName">Nombre</label><input id="rfName" maxlength="60" value="${esc(r ? r.name : '')}"><label for="rfWa">WhatsApp (con código de país)</label><input id="rfWa" inputmode="tel" placeholder="584121234567" value="${esc(r ? r.whatsapp : '')}"><label for="rfExp">Licencia vence</label><div class="two"><input id="rfExp" type="date" value="${esc(r ? r.expiry : today(30))}"><button class="btn ghost" id="rfPlus" type="button">+30 días</button></div><label class="switch"><span>Activo</span><input type="checkbox" id="rfAct" ${!r || r.active ? 'checked' : ''}></label>${r ? '<label class="switch"><span>Generar licencia nueva (la anterior deja de servir)</span><input type="checkbox" id="rfReg"></label>' : ''}<div class="row2"><button class="btn ghost" id="rfNo">Cancelar</button><button class="btn primary" id="rfOk">Guardar</button></div>`, () => {
    $('rfNo').onclick = closeSheet;
    $('rfPlus').onclick = () => { const cur = $('rfExp').value; const base = cur && cur > today() ? new Date(cur + 'T12:00:00') : new Date(); base.setDate(base.getDate() + 30); $('rfExp').value = base.toLocaleDateString('en-CA'); $('rfAct').checked = true; };
    $('rfOk').onclick = () => busy($('rfOk'), async () => {
      try { const j = await api('adminSaveReseller', { reseller: { id: r && r.id, name: $('rfName').value, whatsapp: $('rfWa').value, expiry: $('rfExp').value, active: $('rfAct').checked, regenerate: $('rfReg') && $('rfReg').checked } }); await loadAdm(); if (j.license) showLicense(j.license, $('rfName').value, $('rfWa').value); else { closeSheet(); toast('Guardado'); } } catch (e) { fail(e); }
    });
  });
}
function showLicense(lic, name, wa) {
  const url = location.href.split('#')[0].replace(/index\.html$/, '');
  const txt = 'Hola ' + name.split(' ')[0] + ', este es tu código de revendedor bridigistore: ' + lic + '\nEntra aquí: ' + url;
  openSheet(`<h2>Código de ${esc(name)}</h2><p class="muted">Cópialo y envíaselo ahora. <b>Por seguridad no se vuelve a mostrar</b>; si se pierde, genera uno nuevo.</p><div class="lic-box">${esc(lic)}</div><button class="btn primary block" id="lcCopy">Copiar código</button>${wa ? '<a class="btn lime block" target="_blank" rel="noopener" href="' + esc(waLink(wa, txt)) + '">Enviar por WhatsApp</a>' : ''}<button class="btn ghost block" id="lcOk">Listo</button>`, () => { $('lcCopy').onclick = () => copy(lic, 'Código copiado'); $('lcOk').onclick = closeSheet; });
}
function adjForm(r) {
  const cur = Object.keys(r.balances)[0] || 'VES';
  openSheet(`<h2>Ajustar saldo de ${esc(r.name)}</h2><p class="muted">Positivo suma, negativo resta. Queda registrado en la auditoría.</p><div class="two"><div><label for="ajCur">Moneda</label><input id="ajCur" value="${esc(cur)}" maxlength="5"></div><div><label for="ajAmt">Monto (+/−)</label><input id="ajAmt" inputmode="decimal" placeholder="-10"></div></div><label for="ajNote">Motivo</label><input id="ajNote" maxlength="150"><div class="row2"><button class="btn ghost" id="ajNo">Cancelar</button><button class="btn primary" id="ajOk">Aplicar</button></div>`, () => {
    $('ajNo').onclick = closeSheet;
    $('ajOk').onclick = () => busy($('ajOk'), async () => { try { await api('adminAdjust', { revId: r.id, currency: $('ajCur').value, amount: parseNum($('ajAmt').value), note: $('ajNote').value }); closeSheet(); toast('Saldo ajustado'); await loadAdm(); } catch (e) { fail(e); } });
  });
}
$('aNewRate').onclick = () => rateForm(null);
function rateForm(r) {
  openSheet(`<h2>${r ? 'Tasa ' + esc(r.from) + ' → ' + esc(r.to) : 'Nueva ruta'}</h2><div class="two"><div><label for="rtO">Moneda origen</label><input id="rtO" maxlength="5" placeholder="USD" ${r ? 'disabled' : ''} value="${esc(r ? r.from : '')}"></div><div><label for="rtD">Moneda destino</label><input id="rtD" maxlength="5" placeholder="VES" ${r ? 'disabled' : ''} value="${esc(r ? r.to : '')}"></div></div><div class="two"><div><label for="rtOC">País origen</label><input id="rtOC" maxlength="40" value="${esc(r ? r.originCountry : '')}"></div><div><label for="rtDC">País destino</label><input id="rtDC" maxlength="40" value="${esc(r ? r.destCountry : '')}"></div></div><label for="rtB">Tasa base</label><input id="rtB" inputmode="decimal" value="${r && r.base ? esc(String(r.base).replace('.', ',')) : ''}"><label for="rtOp">Cómo se calcula</label><select id="rtOp"><option value="mul">Multiplicar: monto × tasa (ej. 100 BRL × 8,5 = 850 VES)</option><option value="div">Dividir: monto ÷ tasa (ej. 850 VES ÷ 8,5 = 100 BRL)</option></select><div class="two"><div><label for="rtMin">Monto mínimo</label><input id="rtMin" inputmode="decimal" value="${r ? r.min : 1}"></div><div><label for="rtMax">Margen máx. %</label><input id="rtMax" inputmode="decimal" value="${r ? r.maxMargin : 5}"></div></div><label class="switch"><span>Ruta activa (visible para revendedores)</span><input type="checkbox" id="rtAct" ${r && r.active ? 'checked' : ''}></label><div class="row2"><button class="btn ghost" id="rtNo">Cancelar</button><button class="btn primary" id="rtOk">Guardar</button></div>`, () => {
    if (r) $('rtOp').value = r.op;
    $('rtNo').onclick = closeSheet;
    $('rtOk').onclick = () => busy($('rtOk'), async () => {
      try { const b = $('rtB').value.trim(); await api('adminSaveRate', { rate: { origin: r ? r.from : $('rtO').value, dest: r ? r.to : $('rtD').value, originCountry: $('rtOC').value, destCountry: $('rtDC').value, base: b === '' ? '' : parseNum(b), operation: $('rtOp').value, min: parseNum($('rtMin').value), maxMargin: parseNum($('rtMax').value), active: $('rtAct').checked } }); closeSheet(); toast('Tasa guardada'); await loadAdm(); } catch (e) { fail(e); }
    });
  });
}

/* ------------------------------ ventana inferior ------------------------------ */
function openSheet(html, bind) { $('sheet').innerHTML = html; $('modal').classList.remove('hidden'); if (bind) bind(); const f = $('sheet').querySelector('input:not([disabled]),textarea'); if (f && !/date/.test(f.type) && window.innerWidth > 700) f.focus(); }
function closeSheet() { $('modal').classList.add('hidden'); $('sheet').innerHTML = ''; }
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeSheet(); });

/* ------------------------------ arranque ------------------------------ */
(function boot() {
  if (!API_URL) { $('vLogin').classList.add('hidden'); $('vSetup').classList.remove('hidden'); return; }
  const s = lsGet('bds', null);
  if (s && s.token && s.exp > Date.now()) { S.token = s.token; S.role = s.role; (s.role === 'adm' ? enterAdm : enterRev)(); }
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => { }));
})();
})();
