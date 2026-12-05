/* bridigistore · Remesas v2 — interfaz (revendedor + administrador). Toda la lógica de dinero se valida en el servidor. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const S = { token: null, role: null, me: null, adm: null, calc: null, mode: 'pay', route: null, filter: 'all', reqId: null, knownPending: null, prevStatus: null, timer: null, bonus: null, bonusOk: null, bonusAt: 0, rcCur: null };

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
const pl = (n, s, p) => n + ' ' + (n === 1 ? s : p);
const sumLine = (m, empty) => { const e = Object.entries(m || {}).filter(([, v]) => v); return e.length ? e.map(([c, v]) => money(v, c)).join(' · ') : (empty || '0,00'); };

/* ------------------------------ liquidación con el mayorista ------------------------------
   El revendedor cobra `amount` a su cliente (moneda origen). Para quedarse de una vez con su comisión,
   envía al mayorista solo lo que cuesta la operación a tasa base: monto × (1 − margen)  ·  monto ÷ (1 + margen) en rutas "dividir". */
const settle = (op, amount, m) => { const f = m / 100, toSend = r2(op === 'div' ? amount / (1 + f) : amount * (1 - f)); return { toSend, commission: r2(amount - toSend) }; };
const routeOp = id => { const src = (S.me && S.me.rates) || (S.adm && S.adm.rates) || []; const r = src.find(x => x.id === id); return r ? r.op : null; };
function opSettle(o) { // misma cuenta para operaciones ya registradas (si no se conoce la ruta, se deduce de lo pagado)
  const cur = String(o.route).split('-')[0], amount = Number(o.amount), k = routeOp(o.route);
  if (k) return Object.assign({ cur }, settle(k, amount, Number(o.margin)));
  const base = Number(o.pay) + Number(o.profit), toSend = base > 0 ? r2(amount * Number(o.pay) / base) : amount;
  return { cur, toSend, commission: r2(amount - toSend) };
}
function sendBlock(o, admin) {
  if (o.status === 'RECHAZADA') return '';
  const x = opSettle(o);
  return `<div class="send"><div><small>${admin ? 'Debe enviarte' : 'Enviar al mayorista'}</small><b>${esc(money(x.toSend, x.cur))}</b></div><div><small>${admin ? 'Comisión del rev.' : 'Tu comisión'}</small><b>${esc(money(x.commission, x.cur))}</b></div></div>`;
}

/* ------------------------------ conteo mensual y bonos ------------------------------ */
const mkey = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0'); };
const monthName = k => { const s = new Date(k + '-15T12:00:00').toLocaleDateString('es-VE', { month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1); };
const prevMonthKey = () => { const n = new Date(); return mkey(new Date(n.getFullYear(), n.getMonth() - 1, 15)); };
function monthStats(ops, key) { // solo cuentan pagadas; las pendientes se muestran aparte; las rechazadas no cuentan
  const s = { paid: 0, pending: 0, vol: {}, com: {}, send: {}, sendPend: {} };
  (ops || []).forEach(o => {
    if (mkey(o.date) !== key) return;
    if (o.status === 'PAGADA') s.paid++; else if (o.status === 'PENDIENTE') s.pending++; else return;
    const x = opSettle(o), add = (m, v) => { m[x.cur] = r2((m[x.cur] || 0) + v); };
    add(s.vol, Number(o.amount)); add(s.com, x.commission); add(s.send, x.toSend); if (o.status === 'PENDIENTE') add(s.sendPend, x.toSend);
  });
  return s;
}
const tiersOf = b => (b && b.enabled && Array.isArray(b.tiers) ? b.tiers.map(t => ({ ops: Number(t.ops), bonus: Number(t.bonus) })).filter(t => t.ops > 0 && t.bonus > 0).sort((a, c) => a.ops - c.ops) : []);
function tierState(b, n) { const T = tiersOf(b), got = T.filter(t => t.ops <= n); return { T, reached: got[got.length - 1] || null, next: T.find(t => t.ops > n) || null }; }
const bonusCur = () => (S.bonus && S.bonus.currency) || 'USD';
async function loadBonus(force) { // nunca lanza error: si el servidor aún no tiene bonos, simplemente no hay niveles
  if (!force && S.bonusAt && Date.now() - S.bonusAt < 120000) return S.bonus;
  try { const j = await api('getBonus', null, 8000); S.bonus = j.bonus || { enabled: false, tiers: [] }; S.bonusOk = true; } catch (e) { S.bonusOk = false; }
  S.bonusAt = Date.now(); return S.bonus;
}

function toast(msg, bad) { const t = $('toast'); t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), bad ? 4200 : 2600); }
function beep() { try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, .22].forEach(t => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(.15, a.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + t + .18); o.start(a.currentTime + t); o.stop(a.currentTime + t + .2); }); } catch (e) { } }
async function copy(text, msg) { try { await navigator.clipboard.writeText(text); } catch (e) { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (_) { } t.remove(); } toast(msg || 'Copiado'); }
function busy(btn, fn) { return async function () { if (btn.disabled) return; const old = btn.textContent; btn.disabled = true; btn.textContent = 'Procesando…'; try { await fn(); } finally { btn.disabled = false; btn.textContent = old; } }(); }
const waLink = (phone, text) => 'https://wa.me/' + String(phone || '').replace(/\D/g, '') + '?text=' + encodeURIComponent(text);

/* ------------------------------ servidor ------------------------------ */
async function api(action, data, ms) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), ms || 30000);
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
  S.token = null; S.role = null; S.me = null; S.adm = null; S.knownPending = null; S.prevStatus = null; S.bonus = null; S.bonusOk = null; S.bonusAt = 0;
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
  if (id === 'aBonus') loadBonus(true).then(() => renderBonusAdmin(true));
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
  loadBonus().then(() => { if (S.me && S.token) renderProg(); }); // los bonos nunca bloquean la pantalla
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
  renderProg(); renderOps(); renderBal();
}
/* ---------- progreso del mes y bonos ---------- */
function renderProg() {
  const d = S.me, k = mkey(new Date()), st = monthStats(d.ops, k), prev = monthStats(d.ops, prevMonthKey()), ts = tierState(S.bonus, st.paid), cur = bonusCur();
  let h = `<div class="prog-h"><b>Tu mes</b><small>${esc(monthName(k))}</small></div><div class="prog-n"><strong>${st.paid}</strong> <span>${st.paid === 1 ? 'operación pagada' : 'operaciones pagadas'}</span>${st.pending ? '<small> · ' + st.pending + ' en proceso</small>' : ''}</div>`;
  if (ts.T.length) {
    const top = ts.next ? ts.next.ops : ts.T[ts.T.length - 1].ops;
    let msg = ts.next ? (st.paid === 0 ? 'Registra tu primera operación del mes. ' : '') + 'Te ' + (ts.next.ops - st.paid === 1 ? 'falta 1 operación' : 'faltan ' + (ts.next.ops - st.paid) + ' operaciones') + ' para ganar un bono de <b>' + esc(money(ts.next.bonus, cur)) + '</b> 🎯' : '🏆 ¡Llegaste al nivel máximo del mes!';
    if (ts.reached) msg = '✅ Bono ganado: <b>' + esc(money(ts.reached.bonus, cur)) + '</b>' + (ts.next ? '<br>' + msg : '');
    h += `<div class="bar"><i style="width:${Math.min(100, Math.round(st.paid / top * 100))}%"></i></div><p class="prog-msg">${msg}</p><div class="steps">${ts.T.map(t => `<span class="step${t.ops <= st.paid ? ' on' : ''}">${t.ops <= st.paid ? '✓ ' : ''}${t.ops} ops · ${esc(money(t.bonus, cur))}</span>`).join('')}</div>`;
    if (S.bonus.message) h += `<p class="prog-note">“${esc(S.bonus.message)}”</p>`;
  }
  h += `<div class="mini"><div><small>Cobrado a clientes</small><b>${esc(sumLine(st.vol))}</b></div><div><small>Tu comisión</small><b>${esc(sumLine(st.com))}</b></div><div><small>Mes pasado</small><b>${pl(prev.paid, 'operación', 'operaciones')}</b></div></div>`;
  $('rProg').innerHTML = h; $('rProg').classList.remove('hidden');
  // aviso una sola vez cuando se alcanza un nivel nuevo
  const key = 'bt_' + k, seen = lsGet(key, 0), got = ts.reached ? ts.reached.ops : 0;
  if (got > seen) { lsSet(key, got); toast('🏆 ¡Alcanzaste el bono de ' + got + ' operaciones: ' + money(ts.reached.bonus, cur) + '!'); beep(); }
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
  return Object.assign({ applied, dest, baseDest, profit: r2(baseDest - dest) }, settle(r.op, amount, m));
}
function initRoute() {
  const r = curRate(); if (!r) return;
  const m = Math.min(lsGet('m_' + r.id, 1), r.maxMargin);
  $('qMargin').value = String(m).replace('.', ','); $('qAmount').value = '';
  $('qMaxHint').textContent = '(máximo ' + r.maxMargin + '%)';
  const set = [...new Set([0.5, 1, 2, 3, r.maxMargin])].filter(x => x > 0 && x <= r.maxMargin).sort((a, b) => a - b);
  $('qChips').innerHTML = set.map(x => `<button data-m="${x}">${x}%</button>`).join('');
  rcInit(r.to); S.reqId = null; recalc('init');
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
  if (!ok) { $('qBig').textContent = '—'; ['sPay', 'sCom', 'sSend'].forEach(i => $(i).textContent = '—'); $('sCopy').disabled = true; L.innerHTML = ''; $('qReview').disabled = true; return; }
  const c = calcular(r, amount, m); S.calc = { r, amount, margin: m, ...c };
  $('qBig').textContent = S.mode === 'pay' ? money(c.dest, r.to) : money(amount, r.from);
  L.innerHTML = [['Tu cliente paga', money(amount, r.from)], ['Destinatario recibe', money(c.dest, r.to)], ['Tasa base', rateText(r)], ['Tasa que ofreces', rateTextAt(r, c.applied)]].map(x => `<div><span>${x[0]}</span><b>${esc(x[1])}</b></div>`).join('');
  $('sPay').textContent = money(amount, r.from); $('sCom').textContent = money(c.commission, r.from); $('sSend').textContent = money(c.toSend, r.from); $('sCopy').disabled = false;
  const complete = $('qClient').value.trim().length >= 2 && $('qRecipient').value.trim().length >= 8;
  $('qReview').disabled = !complete;
}
function quoteText(c) { return 'Cotización bridigistore\nEnvías: ' + money(c.amount, c.r.from) + '\nRecibe: ' + money(c.dest, c.r.to) + '\nTasa: ' + rateTextAt(c.r, c.applied) + '\nTasa referencial, confirma antes de enviar.'; }
$('qCopy').onclick = () => { if (!S.calc) return toast('Escribe un monto primero', true); copy(quoteText(S.calc), 'Cotización copiada'); };
function settleText(c, from, to) { return 'Liquidación bridigistore\nRuta: ' + from + ' → ' + to + '\nCliente paga: ' + money(c.amount, from) + '\nMi comisión: ' + money(c.commission, from) + '\nEnviar al mayorista: ' + money(c.toSend, from) + '\nDestinatario recibe: ' + money(c.dest, to); }
$('sCopy').onclick = () => { const c = S.calc; if (!c) return toast('Escribe un monto primero', true); copy(settleText(c, c.r.from, c.r.to), 'Liquidación copiada'); };
$('qShare').onclick = () => { const c = S.calc; if (!c) return toast('Escribe un monto primero', true); shareRate(c.r, c.margin); };

$('qReview').onclick = () => {
  const c = S.calc; if (!c) return;
  openSheet(`<h2>Revisa antes de registrar</h2><p class="muted">Esta operación no se puede editar después.</p><div class="review">${[['Ruta', label(c.r)], ['Tu cliente paga', money(c.amount, c.r.from)], ['Destinatario recibe', money(c.dest, c.r.to)], ['Tu comisión', money(c.commission, c.r.from)], ['Enviar al mayorista', money(c.toSend, c.r.from)], ['Cliente', $('qClient').value.trim()], ['Destinatario', $('qRecipient').value.trim()]].map(x => `<div><span>${x[0]}</span><b>${esc(x[1])}</b></div>`).join('')}</div><div class="row2"><button class="btn ghost" id="cNo">Volver</button><button class="btn primary" id="cYes">Confirmar</button></div>`, () => {
    $('cNo').onclick = closeSheet;
    $('cYes').onclick = () => busy($('cYes'), async () => {
      try {
        S.reqId = S.reqId || uuid();
        const j = await api('createOperation', { requestId: S.reqId, route: c.r.id, baseSeen: c.r.base, amount: c.amount, margin: c.margin, client: $('qClient').value, recipient: $('qRecipient').value, payRef: $('qPayRef').value });
        lsSet('m_' + c.r.id, c.margin); S.reqId = null; const o = j.operation;
        rcSaveCurrent($('qClient').value.trim());
        ['qAmount', 'qClient', 'qRecipient', 'qPayRef'].forEach(i => $(i).value = ''); rcRender(); rcSavedRender(); recalc('init');
        const txt = 'Hola, registré la operación ' + o.id + ': pagar ' + money(o.pay, o.currency) + ' (' + o.route + ').\nTe envío ' + money(c.toSend, c.r.from) + ' (cliente pagó ' + money(c.amount, c.r.from) + ', mi comisión ' + money(c.commission, c.r.from) + ').';
        openSheet(`<h2>✅ Operación registrada</h2><p class="muted">${esc(o.id)} · bridigistore ya recibió el aviso y pagará al destinatario.</p><div class="settle-box"><small>Envía al mayorista</small><strong>${esc(money(c.toSend, c.r.from))}</strong><p>Tu comisión: ${esc(money(c.commission, c.r.from))}</p></div><button class="btn dark block" id="okCopy">Copiar liquidación</button>${S.me.adminWhatsapp ? '<a class="btn lime block" target="_blank" rel="noopener" href="' + esc(waLink(S.me.adminWhatsapp, txt)) + '">Avisar por WhatsApp</a>' : ''}<button class="btn primary block" id="okGo">Ver mis operaciones</button>`, () => { $('okCopy').onclick = () => copy(settleText(c, c.r.from, c.r.to), 'Liquidación copiada'); $('okGo').onclick = () => { closeSheet(); go('rOps'); }; });
        loadMe().catch(() => { });
      } catch (err) { closeSheet(); fail(err); if (err.code === 'TASA_CAMBIO') loadMe().catch(() => { }); else if (err.code !== 'ERROR' || /conexión|respuesta/i.test(err.message)) { /* conserva requestId para reintento seguro */ } else S.reqId = null; }
    });
  });
};

/* ---------- destinatario: campos guiados (menos errores al copiar y pegar) ---------- */
const BANCOS_VE = [['0102', 'Banco de Venezuela'], ['0104', 'Venezolano de Crédito'], ['0105', 'Mercantil'], ['0108', 'Provincial'], ['0114', 'Bancaribe'], ['0115', 'Exterior'], ['0128', 'Banco Caroní'], ['0134', 'Banesco'], ['0137', 'Sofitasa'], ['0138', 'Banco Plaza'], ['0146', 'Bangente'], ['0151', 'BFC'], ['0156', '100% Banco'], ['0157', 'DelSur'], ['0163', 'Banco del Tesoro'], ['0166', 'Banco Agrícola'], ['0168', 'Bancrecer'], ['0169', 'Mi Banco'], ['0171', 'Banco Activo'], ['0172', 'Bancamiga'], ['0174', 'Banplus'], ['0175', 'Bicentenario'], ['0177', 'BANFANB'], ['0191', 'BNC']];
const BANK_KW = [['0104', 'venezolano de credito'], ['0191', 'nacional de credito'], ['0175', 'bicentenario'], ['0175', 'digital de los trabajadores'], ['0151', 'fondo comun'], ['0134', 'banesco'], ['0102', 'venezuela'], ['0105', 'mercantil'], ['0108', 'provincial'], ['0191', 'bnc'], ['0172', 'bancamiga'], ['0114', 'bancaribe'], ['0115', 'exterior'], ['0163', 'tesoro'], ['0156', '100%'], ['0171', 'activo'], ['0174', 'banplus'], ['0138', 'plaza'], ['0151', 'bfc'], ['0137', 'sofitasa'], ['0169', 'mibanco'], ['0169', 'mi banco'], ['0168', 'bancrecer'], ['0157', 'delsur'], ['0128', 'caroni'], ['0146', 'bangente'], ['0177', 'banfanb']];
const bankByCode = c => BANCOS_VE.find(b => b[0] === c);
const bankLabel = c => { const b = bankByCode(c); return b ? c + ' - ' + b[1] : c; };
const digits = v => String(v || '').replace(/\D/g, '');
const sinAcentos = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const normId = v => { v = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); const m = v.match(/^([VEJGP])?(\d{5,10})$/); return m ? (m[1] || 'V') + '-' + m[2] : ''; };
const TIT = { k: 'tit', l: 'Titular', t: 'text' };
// Métodos por moneda DESTINO. Para otra moneda sin lista, queda "Otro (texto libre)". Para agregar un método: añade un objeto aquí.
const MET = {
  VES: [
    { id: 'pm', label: 'Pago móvil', f: [{ k: 'banco', l: 'Banco', t: 'bank' }, { k: 'tel', l: 'Teléfono', t: 'tel', ph: '04121234567', re: /^04\d{9}$/, msg: 'Deben ser 11 dígitos, ej. 04121234567' }, { k: 'cid', l: 'Cédula o RIF', t: 'cid', ph: 'V-12345678' }, { k: 'tit', l: 'Titular (opcional)', t: 'text', opt: true }] },
    { id: 'tr', label: 'Transferencia', f: [{ k: 'cta', l: 'Número de cuenta', t: 'acct', ph: '20 dígitos' }, { k: 'cid', l: 'Cédula o RIF', t: 'cid', ph: 'V-12345678' }, { k: 'tit', l: 'Titular', t: 'text' }], pre: v => ['Banco: ' + bankLabel(digits(v.cta).slice(0, 4))] }
  ],
  BRL: [
    { id: 'pix', label: 'Pix', f: [{ k: 'tipo', l: 'Tipo de clave', t: 'select', opts: ['CPF', 'Teléfono', 'Email', 'Clave aleatoria'] }, { k: 'clave', l: 'Clave Pix', t: 'text', min: 5 }, TIT] },
    { id: 'tb', label: 'Transferencia', f: [{ k: 'banco', l: 'Banco', t: 'text' }, { k: 'ag', l: 'Agencia', t: 'text', min: 1 }, { k: 'cc', l: 'Cuenta', t: 'text', min: 3 }, { k: 'cpf', l: 'CPF', t: 'text', min: 8 }, TIT] }
  ],
  COP: [
    { id: 'nq', label: 'Nequi / Daviplata', f: [{ k: 'app', l: 'Aplicación', t: 'select', opts: ['Nequi', 'Daviplata'] }, { k: 'tel', l: 'Celular', t: 'tel', re: /^3\d{9}$/, msg: 'Deben ser 10 dígitos, ej. 3001234567' }, TIT] },
    { id: 'cb', label: 'Cuenta bancaria', f: [{ k: 'banco', l: 'Banco', t: 'text' }, { k: 'tipo', l: 'Tipo de cuenta', t: 'select', opts: ['Ahorros', 'Corriente'] }, { k: 'num', l: 'Número de cuenta', t: 'text', min: 6 }, { k: 'cc', l: 'Cédula', t: 'text', min: 5 }, TIT] }
  ],
  PEN: [{ id: 'yp', label: 'Yape / Plin', f: [{ k: 'app', l: 'Aplicación', t: 'select', opts: ['Yape', 'Plin'] }, { k: 'tel', l: 'Celular', t: 'tel', re: /^9\d{8}$/, msg: 'Deben ser 9 dígitos, ej. 912345678' }, TIT] }],
  USD: [{ id: 'zl', label: 'Zelle', f: [{ k: 'con', l: 'Correo o teléfono de Zelle', t: 'text', min: 5 }, TIT] }],
  EUR: [{ id: 'sepa', label: 'Transferencia (IBAN)', f: [{ k: 'iban', l: 'IBAN', t: 'text', min: 15 }, TIT] }]
};
const METODO_LIBRE = { id: 'otro', label: 'Otro (texto libre)', f: [] };
const rcMethods = cur => (MET[cur] || []).concat([METODO_LIBRE]);
const rcMethod = () => rcMethods(S.rcCur).find(m => m.id === $('rcMethod').value) || METODO_LIBRE;
function fieldOk(f, v) {
  v = String(v || '').trim();
  if (!v) return f.opt ? { ok: true, v: '' } : { ok: false, msg: 'Obligatorio' };
  switch (f.t) {
    case 'bank': return bankByCode(v) ? { ok: true, v: bankLabel(v) } : { ok: false, msg: 'Elige el banco' };
    case 'tel': { const d = digits(v); return (f.re ? f.re.test(d) : d.length >= 7 && d.length <= 15) ? { ok: true, v: d } : { ok: false, msg: f.msg || 'Teléfono inválido' }; }
    case 'cid': { const n = normId(v); return n ? { ok: true, v: n } : { ok: false, msg: 'Cédula o RIF inválido, ej. V-12345678' }; }
    case 'acct': { const d = digits(v); return d.length === 20 ? { ok: true, v: d } : { ok: false, msg: 'Debe tener 20 dígitos (llevas ' + d.length + ')' }; }
    case 'select': return f.opts.includes(v) ? { ok: true, v } : { ok: false, msg: 'Elige una opción' };
    default: return v.length >= (f.min || 2) ? { ok: true, v: v.replace(/\s+/g, ' ') } : { ok: false, msg: 'Muy corto' };
  }
}
function rcInput(f) {
  if (f.t === 'bank') return `<select id="rc_${f.k}"><option value="">Elige el banco…</option>${BANCOS_VE.map(b => `<option value="${b[0]}">${b[0]} · ${esc(b[1])}</option>`).join('')}</select>`;
  if (f.t === 'select') return `<select id="rc_${f.k}"><option value="">Elige…</option>${f.opts.map(o => `<option>${esc(o)}</option>`).join('')}</select>`;
  return `<input id="rc_${f.k}" ${f.t === 'tel' || f.t === 'acct' ? 'inputmode="numeric"' : ''} maxlength="${f.t === 'acct' ? 26 : 60}" placeholder="${esc(f.ph || '')}" autocomplete="off">`;
}
function rcInit(cur) {
  S.rcCur = cur; const ms = rcMethods(cur), last = lsGet('rcm_' + cur, null);
  $('rcMethod').innerHTML = ms.map(m => `<option value="${m.id}">${esc(m.label)}</option>`).join('');
  $('rcMethod').value = ms.some(m => m.id === last) ? last : ms[0].id;
  rcRender(); rcSavedRender();
}
function rcRender() {
  const m = rcMethod(); lsSet('rcm_' + S.rcCur, m.id);
  $('rcFields').innerHTML = m.id === 'otro' ? '<label for="rcFree">Datos del destinatario</label><textarea id="rcFree" rows="3" maxlength="400" placeholder="Titular, banco, cuenta o pago móvil, cédula…"></textarea>' : m.f.map(f => `<div class="rcf"><label for="rc_${f.k}">${esc(f.l)}</label>${rcInput(f)}<small class="rc-err" id="rce_${f.k}"></small></div>`).join('');
  rcUpdate();
}
function rcCompose() {
  const m = rcMethod(), out = { m, text: '', miss: [], vals: {}, raw: {} };
  if (m.id === 'otro') { const t = ($('rcFree') ? $('rcFree').value : '').trim(); out.raw.free = t; if (t.length >= 8) out.text = t; else out.miss.push('datos del destinatario'); return out; }
  const L = [];
  m.f.forEach(f => { const el = $('rc_' + f.k), r = fieldOk(f, el.value); out.raw[f.k] = el.value; if (!r.ok) out.miss.push(f.l.toLowerCase()); else { out.vals[f.k] = r.v; if (r.v) L.push(f.l.replace(' (opcional)', '') + ': ' + r.v); } });
  if (!out.miss.length) out.text = [m.label.toUpperCase()].concat(m.pre ? m.pre(out.vals) : [], L).join('\n');
  return out;
}
function rcUpdate() {
  const c = rcCompose(); $('qRecipient').value = c.text;
  const pv = $('rcPreview'); pv.classList.toggle('hidden', !c.text || c.m.id === 'otro'); pv.innerHTML = c.text && c.m.id !== 'otro' ? '<small>Así lo recibirá bridigistore</small>' + esc(c.text) : '';
  const any = [...$('rcFields').querySelectorAll('input,select,textarea')].some(e => e.value);
  $('rcMiss').textContent = !c.text && any ? 'Falta: ' + c.miss.join(', ') : '';
  recalc('rc');
}
$('rcMethod').onchange = () => { rcRender(); };
$('rcFields').addEventListener('input', rcUpdate);
$('rcFields').addEventListener('change', rcUpdate);
$('rcFields').addEventListener('focusout', e => { // al salir de un campo: lo ordena y muestra el error si lo hay
  const el = e.target, f = el.id && rcMethod().f.find(x => 'rc_' + x.k === el.id); if (!f) return;
  const r = fieldOk(f, el.value); if (r.ok && r.v && ['tel', 'cid', 'acct'].includes(f.t)) el.value = r.v;
  $('rce_' + f.k).textContent = r.ok ? '' : r.msg; el.classList.toggle('bad', !r.ok); rcUpdate();
});

/* destinatarios guardados (solo en este teléfono) */
const rcKey = () => 'rcp_' + (S.me && S.me.user && S.me.user.id);
function rcSavedRender() {
  const list = lsGet(rcKey(), []).map((x, i) => [x, i]).filter(([x]) => x.cur === S.rcCur);
  $('rcSaved').innerHTML = list.length ? '<span class="rc-lbl">Guardados:</span>' + list.map(([x, i]) => `<span class="rc-chip"><button type="button" data-rcuse="${i}">${esc(x.label)}</button><button type="button" class="rc-x" data-rcdel="${i}" aria-label="Quitar">✕</button></span>`).join('') : '';
}
function rcSaveCurrent(client) {
  const c = rcCompose(); if (!c.text) return;
  const v = c.vals, code = v.banco ? v.banco.slice(0, 4) : digits(v.cta).slice(0, 4), bank = (bankByCode(code) || [])[1];
  const id = String(v.tel || v.cta || v.clave || v.con || v.num || v.iban || '').replace(/\s/g, '');
  const label = [v.tit, bank || c.m.label.split(' ')[0], id ? '…' + id.slice(-4) : ''].filter(Boolean).join(' · ').slice(0, 40) || c.m.label;
  const all = lsGet(rcKey(), []).filter(x => !(x.cur === S.rcCur && x.text === c.text));
  all.unshift({ cur: S.rcCur, m: c.m.id, raw: c.raw, text: c.text, label, client, ts: Date.now() }); lsSet(rcKey(), all.slice(0, 20));
}
function rcFill(mid, raw) {
  if (!rcMethods(S.rcCur).some(m => m.id === mid)) return false;
  $('rcMethod').value = mid; rcRender();
  Object.keys(raw || {}).forEach(k => { const el = $(k === 'free' ? 'rcFree' : 'rc_' + k); if (el) el.value = raw[k]; });
  document.querySelectorAll('#rcFields [id^=rc_]').forEach(el => el.dispatchEvent(new Event('focusout', { bubbles: true })));
  rcUpdate(); return true;
}
document.addEventListener('click', e => {
  const u = e.target.closest('[data-rcuse]'), d = e.target.closest('[data-rcdel]');
  if (u) { const x = lsGet(rcKey(), [])[u.dataset.rcuse]; if (x && rcFill(x.m, x.raw)) { if (x.client && !$('qClient').value.trim()) { $('qClient').value = x.client; recalc('qClient'); } toast('Destinatario cargado: revisa los datos'); } }
  if (d) { const all = lsGet(rcKey(), []); all.splice(Number(d.dataset.rcdel), 1); lsSet(rcKey(), all); rcSavedRender(); }
});

/* pegar y detectar (pago móvil / transferencia de Venezuela) */
function rcParse(raw) {
  let t = String(raw || ''); const take = re => { const x = t.match(re); if (x) t = t.replace(x[0], ' '); return x; };
  const ca = take(/\b\d{20}\b/) || take(/\b\d{4}[ -]\d{4}[ -]\d{2}[ -]\d{10}\b/), cta = ca ? digits(ca[0]) : '';
  const ph = take(/\b(04\d{2})[ .-]?(\d{3})[ .-]?(\d{4})\b/) || take(/\+?58[ -]?(4\d{2})[ .-]?(\d{3})[ .-]?(\d{4})\b/);
  const tel = ph ? (ph[1][0] === '0' ? '' : '0') + ph[1] + ph[2] + ph[3] : '';
  const lab = take(/(?:c[eé]dula|c\.?\s?i\.?|rif|documento|identidad)\D{0,12}(\d{1,2}(?:\.\d{3}){1,2}|\d{5,10})\b/i), pre = lab ? null : take(/\b([VEJGP])[ .-]?(\d{1,2}(?:\.\d{3}){1,2}|\d{5,10})\b/i);
  const bare = lab || pre ? null : take(/\b(\d{1,2}(?:\.\d{3}){2}|\d{7,9})\b/);
  const cid = lab ? normId(lab[1]) : pre ? normId(pre[1] + pre[2]) : bare ? normId(bare[1]) : '';
  let banco = (t.match(/\b0\d{3}\b/g) || []).find(c => bankByCode(c)) || ''; if (!banco) { const s = sinAcentos(t), kw = BANK_KW.find(x => s.includes(x[1])); if (kw) banco = kw[0]; }
  const tm = raw.match(/(?:titular|nombre(?: y apellido)?|a nombre de)\s*[:\-]?\s*([A-Za-zÁÉÍÓÚÑáéíóúñ ]{3,60})/i), tit = tm ? tm[1].trim() : '';
  if (cta) return { m: 'tr', raw: Object.assign({ cta, cid }, tit ? { tit } : {}) };
  if (tel) return { m: 'pm', raw: Object.assign({ banco, tel, cid }, tit ? { tit } : {}) };
  return null;
}
$('qPaste').onclick = () => openSheet(`<h2>Pegar datos del destinatario</h2><p class="muted">Pega el mensaje que te enviaron (pago móvil, cuenta, cédula…). Detecto banco, teléfono, cuenta y cédula; tú revisas antes de registrar.</p><textarea id="pgTxt" rows="6" placeholder="Pega aquí…"></textarea><div class="row2"><button class="btn ghost" id="pgNo">Cancelar</button><button class="btn primary" id="pgOk">Detectar</button></div>`, () => {
  $('pgNo').onclick = closeSheet;
  $('pgOk').onclick = () => {
    const t = $('pgTxt').value.trim(); closeSheet();
    if (t.length < 8) return toast('Pega primero los datos', true);
    const res = S.rcCur === 'VES' ? rcParse(t) : null;
    if (res) { rcFill(res.m, res.raw); toast('Datos detectados: revisa que estén bien'); }
    else { rcFill('otro', { free: t.slice(0, 400) }); toast(S.rcCur === 'VES' ? 'No pude separar los campos; quedó como texto libre' : 'Pegado como texto libre'); }
  };
});

/* admin: cada dato se copia con un toque */
function recHtml(text) {
  const rows = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  return '<div class="rec rows">' + rows.map(l => { const m = l.match(/^([^:]{2,24}):\s*(.+)$/); if (!m) return `<div class="rhead">${esc(l)}</div>`; const v = /^banco$/i.test(m[1]) && /^\d{4}\b/.test(m[2]) ? m[2].slice(0, 4) : m[2]; return `<div class="rrow"><span>${esc(m[1])}</span><b>${esc(m[2])}</b><button type="button" class="cpv" data-cpv="${esc(v)}" aria-label="Copiar ${esc(m[1])}">Copiar</button></div>`; }).join('') + '</div>';
}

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
  return `<div class="op"><div class="op-h"><b>${esc(o.id)}${admin ? ' · ' + esc(o.rev) : ''}</b>${tag(o.status)}</div><small>${esc(fdate(o.date))} · ${esc(o.route)} · ${esc(o.client)}</small><div class="pay">${esc(money(o.pay, o.currency))}</div><div class="meta"><span>Cliente pagó <b>${esc(money(o.amount, o.route.split('-')[0]))}</b></span><span>${admin ? 'Ganancia rev.' : 'Tu ganancia'} <b>${esc(money(o.profit, o.currency))}</b></span><span>Tasa <b>${esc(rateNum(o.applied))}</b></span><span>Margen <b>${esc(o.margin)}%</b></span></div>${sendBlock(o, admin)}${o.status === 'PAGADA' && o.paidRef ? '<div class="meta"><span>Ref. de pago <b>' + esc(o.paidRef) + '</b></span></div>' : ''}${o.status === 'RECHAZADA' && o.note ? '<div class="meta"><span>Motivo <b>' + esc(o.note) + '</b></span></div>' : ''}</div>`;
}
function renderOps() {
  const k = mkey(new Date()), st = monthStats(S.me.ops, k), n = st.paid + st.pending;
  $('opSum').innerHTML = `<h3 class="sec in">Liquidación de ${esc(monthName(k))}</h3><div class="settle-grid"><div><small>Cobrado a clientes</small><strong>${esc(sumLine(st.vol))}</strong></div><div class="com"><small>Tu comisión</small><strong>${esc(sumLine(st.com))}</strong></div></div><div class="settle-box"><small>Enviado al mayorista (${pl(n, 'operación', 'operaciones')})</small><strong>${esc(sumLine(st.send))}</strong>${Object.keys(st.sendPend).length ? '<p>De esto, <b>' + esc(sumLine(st.sendPend)) + '</b> corresponde a operaciones aún pendientes de pago.</p>' : ''}</div>`;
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
  if (!S.bonusAt) loadBonus().then(() => { if (S.adm && S.token) { renderAdm(); if (!$('aBonus').classList.contains('hidden')) renderBonusAdmin(false); } });
}
const sumObj = (o, empty) => { const e = Object.entries(o || {}).filter(([, v]) => v); return e.length ? e.map(([c, v]) => money(v, c)).join('<br>') : (empty || '0,00'); };
function renderAdm() {
  const d = S.adm, t = d.totals, recv = {};
  d.pending.forEach(o => { const x = opSettle(o); recv[x.cur] = r2((recv[x.cur] || 0) + x.toSend); });
  $('aSum').innerHTML = `<div class="hl"><small>Total por pagar ahora</small><strong>${sumObj(t.porPagar)}</strong></div><div><small>Operaciones pendientes</small><strong>${t.opsPendientes}</strong></div><div><small>Retiros pendientes</small><strong>${t.retirosPendientes}</strong></div><div><small>Pagado hoy</small><strong>${sumObj(t.pagadoHoy)}</strong></div><div><small>Ganancias que debes a revendedores</small><strong>${sumObj(t.gananciaDebida)}</strong></div><div class="wide"><small>Por recibir de revendedores (operaciones pendientes)</small><strong>${esc(sumLine(recv))}</strong></div>`;
  $('aCount').textContent = t.opsPendientes || ''; $('aWdCount').textContent = t.retirosPendientes || '';
  [['aPayDot', t.opsPendientes], ['aWdDot', t.retirosPendientes]].forEach(([i, n]) => { $(i).textContent = n; $(i).classList.toggle('hidden', !n); });
  $('aPending').innerHTML = d.pending.length ? d.pending.map(o => `<div class="op"><div class="op-h"><b>${esc(o.id)} · ${esc(o.rev)}</b><small>${esc(ago(o.date))}</small></div><small>${esc(o.route)} · Cliente: ${esc(o.client)}${o.payRef ? ' · Ref. cliente: ' + esc(o.payRef) : ''}</small><div class="pay">PAGAR ${esc(money(o.pay, o.currency))}</div><div class="meta"><span>Cliente pagó <b>${esc(money(o.amount, o.route.split('-')[0]))}</b></span><span>Ganancia rev. <b>${esc(money(o.profit, o.currency))}</b></span></div>${sendBlock(o, true)}${recHtml(o.recipient)}<div class="acts"><button class="btn ghost small" data-cpd="${esc(o.id)}">Copiar datos</button><button class="btn ghost small" data-cpm="${esc(o.id)}">Copiar monto</button><button class="btn danger small" data-rej="${esc(o.id)}">Rechazar</button><button class="btn primary small" data-pay="${esc(o.id)}">Marcar pagada</button></div></div>`).join('') : '<div class="empty">🎉 No hay nada por pagar.</div>';
  $('aRecent').innerHTML = d.recent.length ? d.recent.map(o => opCard(o, true)).join('') : '<div class="empty">Aún no hay operaciones cerradas.</div>';
  $('aWdList').innerHTML = d.withdrawals.length ? d.withdrawals.map(w => `<div class="op"><div class="op-h"><b>${esc(w.rev)}</b>${tag(w.status)}</div><small>${esc(w.id)} · ${esc(fdate(w.date))}</small><div class="pay">${w.status === 'SOLICITADO' ? 'PAGAR ' : ''}${esc(money(w.amount, w.currency))}</div><div class="rec">${esc(w.payout)}</div>${w.status === 'SOLICITADO' ? `<div class="acts"><button class="btn ghost small" data-cpw="${esc(w.id)}">Copiar datos</button><button class="btn ghost small" data-cpwm="${esc(w.id)}">Copiar monto</button><button class="btn danger small" data-rejw="${esc(w.id)}">Rechazar</button><button class="btn primary small" data-payw="${esc(w.id)}">Marcar pagado</button></div>` : (w.paidRef ? '<small>Ref. ' + esc(w.paidRef) + '</small>' : '')}</div>`).join('') : '<div class="empty">No hay retiros.</div>';
  $('aRevList').innerHTML = d.resellers.length ? d.resellers.map(r => `<div class="op"><div class="op-h"><b>${esc(r.name)}</b>${!r.active ? '<span class="tag off">Suspendido</span>' : r.expired ? '<span class="tag RECHAZADA">Vencido</span>' : '<span class="tag PAGADA">Activo</span>'}</div><small>${esc(r.id)} · ${esc(r.whatsapp || 'sin WhatsApp')} · vence ${esc(r.expiry || 'nunca')}</small><div class="meta"><span>Operaciones <b>${r.ops}</b></span>${monthCell(r)}<span>Saldo <b>${esc(Object.entries(r.balances).filter(([, v]) => v).map(([c, v]) => money(v, c)).join(' · ') || '0,00')}</b></span></div><div class="acts"><button class="btn ghost small" data-editrev="${esc(r.id)}">Editar / renovar</button><button class="btn ghost small" data-adjrev="${esc(r.id)}">Ajustar saldo</button></div></div>`).join('') : '<div class="empty">Crea tu primer revendedor.</div>';
  $('aRateList').innerHTML = d.rates.map(r => `<div class="op"><div class="op-h"><b>${esc(label(r))}</b>${r.active ? '<span class="tag PAGADA">Activa</span>' : '<span class="tag off">Inactiva</span>'}</div><div class="pay">${r.base ? esc(rateText(r)) : 'Sin tasa'}</div><div class="meta"><span>Mínimo <b>${esc(money(r.min, r.from))}</b></span><span>Margen máx. <b>${r.maxMargin}%</b></span></div><small>Actualizada ${esc(fdate(r.updated))}</small><div class="acts"><button class="btn primary small full" data-editrate="${esc(r.id)}">Cambiar tasa base</button></div></div>`).join('');
}
/* ---------- bonos (administrador) ---------- */
const hasMonth = r => typeof r.monthOps === 'number';
function monthCell(r) { // el servidor envía monthOps (operaciones pagadas este mes) por revendedor
  if (!hasMonth(r)) return '';
  const ts = tierState(S.bonus, r.monthOps);
  return `<span>Este mes <b>${pl(r.monthOps, 'op.', 'ops.')}</b></span>${ts.reached ? '<span>Bono <b>🏆 ' + esc(money(ts.reached.bonus, bonusCur())) + '</b></span>' : ''}`;
}
function tierRow(t) { return `<div class="tier"><input inputmode="numeric" data-k="ops" placeholder="20" aria-label="Operaciones" value="${t && t.ops ? esc(t.ops) : ''}"><span>ops →</span><input inputmode="decimal" data-k="bonus" placeholder="5" aria-label="Bono" value="${t && t.bonus ? esc(String(t.bonus).replace('.', ',')) : ''}"><button type="button" class="icon-btn x" data-deltier aria-label="Quitar nivel">✕</button></div>`; }
function renderBonusAdmin(resetForm) {
  const warn = $('bnWarn'); warn.classList.toggle('hidden', S.bonusOk !== false);
  warn.textContent = S.bonusOk === false ? '⚠ El servidor todavía no tiene la función de bonos, por eso no se puede guardar ni leer la configuración. Mira SERVIDOR-BONOS.md.' : '';
  const b = S.bonus || {};
  if (resetForm) {
    const T = (b.tiers && b.tiers.length) ? b.tiers : [{ ops: 20, bonus: 5 }, { ops: 50, bonus: 15 }, { ops: 100, bonus: 40 }];
    $('bnOn').checked = !!b.enabled; $('bnCur').value = b.currency || 'USD'; $('bnMsg').value = b.message || ''; $('bnTiers').innerHTML = T.map(tierRow).join('');
  }
  if (!S.adm) return;
  const list = S.adm.resellers.filter(r => r.active && !r.expired), k = mkey(new Date());
  if (!list.some(hasMonth)) { $('bnCount').textContent = ''; $('bnRank').innerHTML = '<div class="empty">El conteo mensual por revendedor aparecerá aquí cuando el servidor lo envíe (ver SERVIDOR-BONOS.md).</div>'; return; }
  const rank = list.slice().sort((a, c) => (c.monthOps || 0) - (a.monthOps || 0));
  $('bnCount').textContent = rank.length;
  $('bnRank').innerHTML = rank.map((r, i) => {
    const n = r.monthOps || 0, ts = tierState(S.bonus, n), top = ts.next ? ts.next.ops : (ts.T.length ? ts.T[ts.T.length - 1].ops : 0);
    const bar = ts.T.length ? `<div class="bar"><i style="width:${top ? Math.min(100, Math.round(n / top * 100)) : 0}%"></i></div>` : '';
    const line = !ts.T.length ? '' : (ts.reached ? '🏆 Nivel ' + ts.reached.ops + ' · bono ' + money(ts.reached.bonus, bonusCur()) : 'Sin bono todavía') + (ts.next ? ' · le faltan ' + (ts.next.ops - n) + ' para ' + money(ts.next.bonus, bonusCur()) : ' · nivel máximo');
    return `<div class="op"><div class="op-h"><b>${i + 1}. ${esc(r.name)}</b><span class="tag ${ts.reached ? 'PAGADA' : 'off'}">${pl(n, 'operación', 'operaciones')}</span></div>${bar}<small>${esc(line)}</small>${ts.reached ? `<div class="acts"><button class="btn primary small full" data-bnpay="${esc(r.id)}">Acreditar bono de ${esc(money(ts.reached.bonus, bonusCur()))}</button></div>` : ''}</div>`;
  }).join('');
}
$('bnAdd').onclick = () => { if ($('bnTiers').children.length >= 8) return toast('Máximo 8 niveles', true); $('bnTiers').insertAdjacentHTML('beforeend', tierRow(null)); };
$('bnTiers').onclick = e => { const x = e.target.closest('[data-deltier]'); if (x) x.closest('.tier').remove(); };
$('bnSave').onclick = () => busy($('bnSave'), async () => {
  const tiers = [...document.querySelectorAll('#bnTiers .tier')].map(row => ({ ops: parseNum(row.querySelector('[data-k=ops]').value), bonus: parseNum(row.querySelector('[data-k=bonus]').value) })).filter(t => !(isNaN(t.ops) && isNaN(t.bonus)));
  if (tiers.some(t => !(t.ops >= 1) || t.ops !== Math.floor(t.ops) || !(t.bonus > 0))) return toast('Cada nivel necesita operaciones (entero, mínimo 1) y un bono mayor que 0', true);
  if (new Set(tiers.map(t => t.ops)).size !== tiers.length) return toast('Hay dos niveles con las mismas operaciones', true);
  const cur = $('bnCur').value.trim().toUpperCase(); if (!/^[A-Z]{3,5}$/.test(cur)) return toast('Escribe la moneda del bono (ej. USD)', true);
  tiers.sort((a, c) => a.ops - c.ops);
  const bonus = { enabled: $('bnOn').checked, currency: cur, tiers: tiers.map(t => ({ ops: t.ops, bonus: r2(t.bonus) })), message: $('bnMsg').value.trim() };
  try { const j = await api('adminSaveBonus', { bonus }); S.bonus = j.bonus || bonus; S.bonusOk = true; S.bonusAt = Date.now(); toast('Bonos guardados'); renderBonusAdmin(true); }
  catch (e) { S.bonusOk = false; renderBonusAdmin(false); fail(e); }
});
const pendOp = id => S.adm.pending.find(o => o.id === id), wd = id => S.adm.withdrawals.find(w => w.id === id);
const plain = n => Number(n).toFixed(2).replace('.', ',');
document.addEventListener('click', e => {
  if (S.role !== 'adm') return; const t = e.target.closest('button'); if (!t) return; const D = t.dataset;
  if (D.cpv !== undefined) copy(D.cpv, 'Copiado');
  else if (D.cpd) copy(pendOp(D.cpd).recipient, 'Datos copiados');
  else if (D.cpm) copy(plain(pendOp(D.cpm).pay), 'Monto copiado');
  else if (D.cpw) copy(wd(D.cpw).payout, 'Datos copiados');
  else if (D.cpwm) copy(plain(wd(D.cpwm).amount), 'Monto copiado');
  else if (D.pay) confirmAct('Marcar como pagada', 'Confirma que ya pagaste ' + money(pendOp(D.pay).pay, pendOp(D.pay).currency) + ' al destinatario. Su ganancia (' + money(pendOp(D.pay).profit, pendOp(D.pay).currency) + ') pasará al saldo de ' + pendOp(D.pay).rev + '.', 'Referencia del pago (opcional)', 'Sí, ya pagué', ref => api('adminPayOp', { id: D.pay, ref }));
  else if (D.rej) confirmAct('Rechazar operación', 'La operación quedará rechazada y no se acreditará ganancia.', 'Motivo (opcional)', 'Rechazar', note => api('adminRejectOp', { id: D.rej, note }), true);
  else if (D.payw) confirmAct('Marcar retiro pagado', 'Confirma que ya enviaste ' + money(wd(D.payw).amount, wd(D.payw).currency) + ' a ' + wd(D.payw).rev + '.', 'Referencia del pago (opcional)', 'Sí, ya pagué', ref => api('adminPayWithdrawal', { id: D.payw, ref }));
  else if (D.rejw) confirmAct('Rechazar retiro', 'El monto vuelve al saldo del revendedor.', 'Motivo (opcional)', 'Rechazar', note => api('adminRejectWithdrawal', { id: D.rejw, note }), true);
  else if (D.editrev) revForm(S.adm.resellers.find(r => r.id === D.editrev));
  else if (D.adjrev) adjForm(S.adm.resellers.find(r => r.id === D.adjrev));
  else if (D.bnpay) { const r = S.adm.resellers.find(x => x.id === D.bnpay), ts = tierState(S.bonus, r.monthOps || 0); if (ts.reached) adjForm(r, { cur: bonusCur(), amt: ts.reached.bonus, note: 'Bono ' + monthName(mkey(new Date())) + ' · ' + pl(r.monthOps, 'operación', 'operaciones') }); }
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
function adjForm(r, pre) { // pre: valores sugeridos (por ejemplo, al acreditar un bono)
  const cur = pre ? pre.cur : (Object.keys(r.balances)[0] || 'VES');
  openSheet(`<h2>${pre ? 'Acreditar bono a ' : 'Ajustar saldo de '}${esc(r.name)}</h2><p class="muted">${pre ? 'Revisa y confirma: se suma al saldo del revendedor. Antes de aplicarlo, verifica que este bono no se haya acreditado ya este mes.' : 'Positivo suma, negativo resta. Queda registrado en la auditoría.'}</p><div class="two"><div><label for="ajCur">Moneda</label><input id="ajCur" value="${esc(cur)}" maxlength="5"></div><div><label for="ajAmt">Monto (+/−)</label><input id="ajAmt" inputmode="decimal" placeholder="-10" value="${pre ? esc(String(pre.amt).replace('.', ',')) : ''}"></div></div><label for="ajNote">Motivo</label><input id="ajNote" maxlength="150" value="${pre ? esc(pre.note) : ''}"><div class="row2"><button class="btn ghost" id="ajNo">Cancelar</button><button class="btn primary" id="ajOk">Aplicar</button></div>`, () => {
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
