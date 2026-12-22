/* bridigistore · Remesas v2 — interfaz (revendedor + administrador). Toda la lógica de dinero se valida en el servidor. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const S = { token: null, role: null, me: null, adm: null, calc: null, mode: 'pay', route: null, filter: 'all', reqId: null, knownPending: null, prevStatus: null, timer: null, bonus: null, bonusOk: null, bonusAt: 0, rc: { cur: null, m: 'pm', v: {} }, sigMe: null, sigAdm: null, caja: null, cajaDate: null, knownNotices: null };

/* ------------------------------ utilidades ------------------------------ */
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n, c) => nf(n) + ' ' + c;
const rateNum = n => Number(n).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) >= 1 ? 2 : 6 });
const rSafe = (r, v) => { if (Math.abs(v) < 1) return Math.round(v * 1e6) / 1e6; const k = Math.round(v * 1e6) / 1e4; return (r.op === 'div' ? Math.floor(k) : Math.ceil(k)) / 100; }; // redondea sin pasarse del margen máximo
const rRate = v => Math.abs(v) >= 1 ? Math.round(v * 100) / 100 : Math.round(v * 1e6) / 1e6; // tasas: 2 decimales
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
const STATUS = { PENDIENTE: 'Pendiente de pago', PAGADA: 'Pagada' };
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
  if (admin) return `<div class="send one"><div><small>Debe enviarte</small><b>${esc(money(o.send, String(o.route).split('-')[0]))}</b></div></div>`;
  const x = opSettle(o);
  return `<div class="send"><div><small>Enviar al mayorista</small><b>${esc(money(x.toSend, x.cur))}</b></div><div><small>Tu comisión</small><b>${esc(money(x.commission, x.cur))}</b></div></div>`;
}

/* ------------------------------ conteo mensual y bonos ------------------------------ */
const mkey = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0'); };
const monthName = k => { const s = new Date(k + '-15T12:00:00').toLocaleDateString('es-VE', { month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1); };
const prevMonthKey = () => { const n = new Date(); return mkey(new Date(n.getFullYear(), n.getMonth() - 1, 15)); };
function monthStats(ops, key) { // cuentan las pagadas y las pendientes (se muestran aparte)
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
  const wasRev = S.role === 'rev';
  S.token = null; S.role = null; S.me = null; S.adm = null; S.knownPending = null; S.prevStatus = null; S.bonus = null; S.bonusOk = null; S.bonusAt = 0; S.sigMe = null; S.sigAdm = null; S.caja = null; S.cajaDate = null; S.knownNotices = null;
  clearInterval(S.timer); lsSet('bds', null); document.title = 'bridigistore · Remesas';
  ['vRev', 'vAdm'].forEach(i => $(i).classList.add('hidden')); $('vLogin').classList.remove('hidden');
  $('inLic').value = lsGet('bdl', '') || ''; $('inPin').value = ''; $('loginErr').textContent = msg || ''; closeSheet();
  if (msg && wasRev) { const l = lsGet('bdl', null); if (l) autoLogin(l); } // sesión vencida: vuelve a entrar sola con el código guardado
}
async function autoLogin(lic) {
  $('inLic').value = lic; $('loginErr').textContent = 'Entrando…';
  try { const j = await api('login', { license: lic }); S.token = j.token; S.role = 'rev'; saveSession(); $('loginErr').textContent = ''; enterRev(); }
  catch (err) { $('loginErr').textContent = err.message; }
}
function startPolling(fn, ms) { clearInterval(S.timer); S.timer = setInterval(() => { if (!document.hidden && $('modal').classList.contains('hidden')) fn().catch(() => { }); }, ms); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.token) (S.role === 'adm' ? loadAdm() : loadMe()).catch(() => { }); });

/* ------------------------------ navegación ------------------------------ */
function go(id) {
  const app = id[0] === 'a' ? $('vAdm') : $('vRev');
  app.querySelectorAll('.view').forEach(v => v.classList.toggle('hidden', v.id !== id));
  app.querySelectorAll('.bnav button').forEach(b => b.classList.toggle('on', b.dataset.go === id));
  window.scrollTo(0, 0);
  if (id === 'rFly' && S.me) flyOpen();
  if (id === 'rCalc' && S.me) calcInit();
  if (id === 'aBonus') loadBonus(true).then(() => renderBonusAdmin(true));
  if (id === 'aCaja') loadCaja(S.cajaDate).catch(fail);
}
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go);
});

/* ------------------------------ entrada ------------------------------ */
$('loginTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; document.querySelectorAll('#loginTabs button').forEach(x => x.classList.toggle('on', x === b)); $('fRev').classList.toggle('hidden', b.dataset.tab !== 'rev'); $('fAdm').classList.toggle('hidden', b.dataset.tab !== 'adm'); $('loginErr').textContent = ''; };
$('fRev').onsubmit = async e => { e.preventDefault(); $('loginErr').textContent = ''; await busy($('btnLic'), async () => { try { const j = await api('login', { license: $('inLic').value }); S.token = j.token; S.role = 'rev'; lsSet('bdl', $('inRem').checked ? $('inLic').value.trim() : null); saveSession(); enterRev(); } catch (err) { $('loginErr').textContent = err.message; } }); };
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
  const sig = JSON.stringify(d); if (S.me && sig === S.sigMe) return; S.sigMe = sig; // sin cambios: no se vuelve a pintar nada
  const first = !S.me; const oldRate = S.me && S.me.rates.find(r => r.id === S.route);
  // aviso cuando pagan una operación
  if (S.prevStatus) d.ops.forEach(o => { if (S.prevStatus[o.id] === 'PENDIENTE' && o.status === 'PAGADA') { toast('✅ Pagamos ' + o.id + ' al destinatario'); beep(); } });
  S.prevStatus = {}; d.ops.forEach(o => S.prevStatus[o.id] = o.status);
  S.me = d; renderRev(first); noticesCheck();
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
  const st0 = monthStats(d.ops, mkey(new Date()));
  $('heroBal').innerHTML = esc(sumLine(st0.com)).replace(/ · /g, '<br>');
  $('heroPend').textContent = pl(st0.paid, 'operación pagada', 'operaciones pagadas') + (st0.pending ? ' · ' + st0.pending + ' en proceso' : '');
  $('rateCards').innerHTML = d.rates.length ? d.rates.map(r => `<div class="rate"><div><b>${esc(label(r))}</b><br><small>${esc(rateText(r))} · tu margen máx. ${r.maxMargin}%</small></div><strong>${rateNum(r.base)}</strong><div class="row2" style="grid-column:1/-1"><button class="btn ghost small" data-quote="${esc(r.id)}">Cotizar</button><button class="btn ghost small" data-share="${esc(r.id)}">Compartir mi tasa</button></div></div>`).join('') : '<div class="empty">Todavía no hay tasas activas. Escribe a bridigistore.</div>';
  // ruta del cotizador
  const sel = $('qRoute'), keep = S.route && d.rates.some(r => r.id === S.route) ? S.route : (d.rates[0] && d.rates[0].id);
  sel.innerHTML = d.rates.map(r => `<option value="${esc(r.id)}">${esc(label(r))} (${esc(r.from)}→${esc(r.to)})</option>`).join('');
  if (keep) { sel.value = keep; if (keep !== S.route || first) { S.route = keep; initRoute(); } else { const r0 = curRate(), g0 = r0 && cfgGet(r0); if (g0 && g0.rate && !S.dirty && Math.abs(parseNum($('qOffered').value) - g0.rate) > 1e-9) { $('qOffered').value = fmtRate(g0.rate); recalc('offered'); } if (r0) updCfgUi(r0); } } else S.route = null;
  renderProg(); renderOps(); renderAccounts();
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
  const s = e.target.closest('[data-share]'); if (s) { const r = S.me.rates.find(x => x.id === s.dataset.share); shareRate(r, pubRate(r)); }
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
  const g = cfgGet(r), m = g && g.rate ? pct(r, g.rate) : g ? g.margin : Math.min(lsGet('m_' + r.id, 1), r.maxMargin);
  $('qMargin').value = String(m).replace('.', ','); $('qAmount').value = '';
  $('qMaxHint').textContent = '(máximo ' + r.maxMargin + '%)';
  const set = [...new Set([0.5, 1, 2, 3, r.maxMargin])].filter(x => x > 0 && x <= r.maxMargin).sort((a, b) => a - b);
  $('qChips').innerHTML = set.map(x => `<button data-m="${x}">${x}%</button>`).join('');
  S.reqId = null; S.dirty = false; rcInit(r);
  if (g && g.rate) { $('qOffered').value = fmtRate(g.rate); recalc('offered'); } else { $('qOffered').value = ''; recalc('init'); }
  updCfgUi(r); renderGan(r, 'qGan');
}
$('qRoute').onchange = () => { S.route = $('qRoute').value; initRoute(); };
$('qMode').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.mode = b.dataset.mode; document.querySelectorAll('#qMode button').forEach(x => x.classList.toggle('on', x === b)); $('qAmount').value = ''; recalc('init'); };
['qMargin', 'qOffered'].forEach(i => $(i).addEventListener('input', () => { S.dirty = true; }));
$('qChips').addEventListener('click', () => { S.dirty = true; });
$('qChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('qMargin').value = String(b.dataset.m).replace('.', ','); recalc('chip'); };
['qAmount', 'qClient', 'qPayRef'].forEach(i => $(i).addEventListener('input', () => recalc(i)));
$('qMargin').addEventListener('input', () => recalc('margin'));
$('qOffered').addEventListener('input', () => recalc('offered'));

function recalc(src) {
  S.reqId = src === 'init' ? S.reqId : null; // si cambia algo, es otra operación
  const r = curRate(); S.calc = null;
  if (!r) { $('qReview').disabled = true; return; }
  $('qCur').textContent = S.mode === 'pay' ? r.from : r.to;
  $('qAmountLbl').textContent = S.mode === 'pay' ? 'Monto que paga tu cliente (' + r.from + ')' : 'Monto que debe recibir el destinatario (' + r.to + ')';
  $('qBigLbl').textContent = S.mode === 'pay' ? 'Tu cliente recibe' : 'Tu cliente debe pagar';
  $('qBaseLine').textContent = 'Tasa base bridigistore: ' + rateText(r); renderQAcc(r);
  // margen (viene del margen o de la tasa que ofrece)
  let m = parseNum($('qMargin').value), msg = '';
  const byMargin = src === 'margin' || src === 'chip', o0 = parseNum($('qOffered').value);
  if (byMargin && m >= 0 && m <= r.maxMargin) { const ap = rSafe(r, r.op === 'div' ? r.base * (1 + m / 100) : r.base * (1 - m / 100)); $('qOffered').value = String(ap).replace('.', ','); }
  if (src === 'offered' || (!byMargin && o0 > 0)) { const o = src === 'offered' ? o0 : rRate(o0); if (o > 0) { m = mExact(r, o); $('qMargin').value = String(Math.round(m * 100) / 100).replace('.', ','); } else m = NaN; }
  else if (byMargin && m >= 0 && m <= r.maxMargin) m = mExact(r, parseNum($('qOffered').value));
  const fromRate = src === 'offered' || (!byMargin && o0 > 0);
  if (m > -1e-9 && m < r.maxMargin + 1e-9) m = Math.min(Math.max(m, 0), r.maxMargin);
  if (!(m >= 0 && m <= r.maxMargin)) {
    const range = r.op === 'div' ? 'Tu tasa debe estar entre ' + rateNum(r.base) + ' y ' + rateNum(r.base * (1 + r.maxMargin / 100)) : 'Tu tasa debe estar entre ' + rateNum(r.base * (1 - r.maxMargin / 100)) + ' y ' + rateNum(r.base);
    msg = fromRate ? range : !(m >= 0) ? 'Escribe un margen entre 0 y ' + r.maxMargin + '%' : 'El margen máximo es ' + r.maxMargin + '%';
    m = NaN;
  }
  if (m >= 0 && !(o0 > 0) && !byMargin) { const ap = rSafe(r, r.op === 'div' ? r.base * (1 + m / 100) : r.base * (1 - m / 100)); $('qOffered').value = String(ap).replace('.', ','); m = Math.min(Math.max(mExact(r, ap), 0), r.maxMargin); }
  document.querySelectorAll('#qChips button').forEach(b => b.classList.toggle('on', m >= 0 && Math.abs(Number(b.dataset.m) - m) < 0.01));
  $('qMaxHint').textContent = msg || '(máximo ' + r.maxMargin + '%)'; $('qMaxHint').style.color = msg ? 'var(--bad)' : '';
  // monto
  let amount = parseAmt($('qAmount').value);
  if (S.mode === 'receive' && amount > 0 && m >= 0) { const ap = r.op === 'div' ? r.base * (1 + m / 100) : r.base * (1 - m / 100); amount = r2(r.op === 'div' ? amount * ap : amount / ap); }
  let ok = m >= 0 && amount > 0;
  if (ok && amount < r.min) { ok = false; $('qMaxHint').textContent = 'El monto mínimo es ' + money(r.min, r.from); $('qMaxHint').style.color = 'var(--bad)'; }
  const L = $('qLines');
  if (!ok) { $('qBig').textContent = '—'; ['sPay', 'sCom', 'sSend'].forEach(i => $(i).textContent = '—'); $('sComAlt').textContent = ''; $('sCopy').disabled = true; L.innerHTML = ''; $('qReview').disabled = true; return; }
  const c = calcular(r, amount, m); S.calc = { r, amount, margin: m, mode: S.mode, ...c };
  $('qBig').textContent = S.mode === 'pay' ? money(c.dest, r.to) : money(amount, r.from);
  L.innerHTML = [['Tu cliente paga', money(amount, r.from)], ['Destinatario recibe', money(c.dest, r.to)], ['Tasa base', rateText(r)], ['Tasa que ofreces', rateTextAt(r, c.applied)]].map(x => `<div><span>${x[0]}</span><b>${esc(x[1])}</b></div>`).join('');
  $('sPay').textContent = money(amount, r.from); { const gc = gcurFor(r), ac = gc === r.from ? r.to : r.from; $('sCom').textContent = money(comIn(r, c.commission, gc), gc); $('sComAlt').textContent = '≈ ' + money(comIn(r, c.commission, ac), ac) + ' (tasa del mayorista)'; } $('sSend').textContent = money(c.toSend, r.from); $('sCopy').disabled = false;
  const complete = $('qClient').value.trim().length >= 2 && rcValidate(S.rc.m, S.rc.v).ok;
  $('qReview').disabled = !complete;
  if ($('qMsgBox').open) qmPreview();
}
/* ---------- mensaje de cotización (personalizable por cada revendedor) ---------- */
const QDEF = '*Cotización {negocio}*\n{montos}\nTasa: {tasa}\nRef: #{ref}\nVálida hasta las {hasta} ({vigencia} min)\nPaga a: {pago}\nDel destinatario necesito: {datos}\n¿Confirmas? Responde *SÍ* y procesamos tu envío.';
const QDATOS = { VES: 'nombre, cédula, banco y teléfono (pago móvil) o número de cuenta', BRL: 'nombre y clave PIX', COP: 'nombre, cédula, banco o Nequi y número', USD: 'nombre y cuenta o correo Zelle', EUR: 'nombre e IBAN' };
const QOPT = ['pago', 'datos', 'hasta', 'vigencia', 'ref']; // si están vacías, se quita la línea entera
function qmGet() {
  const d = { brand: '', mins: 30, pay: '', bold: true, tpl: '', datos: {} }, c = Object.assign(d, lsGet('qmsg', {}) || {});
  if (!c.brand && lsGet('brand', '')) c.brand = String(lsGet('brand', ''));
  return c;
}
const qmSet = c => lsSet('qmsg', c);
const newRef = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let x = ''; for (let i = 0; i < 4; i++) x += a[Math.floor(Math.random() * a.length)]; return x; };
function quoteText(c, ref) {
  const q = qmGet(), r = c.r, receive = c.mode === 'receive', mins = Math.max(0, Math.round(Number(q.mins) || 0));
  const hasta = mins ? new Date(Date.now() + mins * 60000).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }) : '';
  const paga = money(c.amount, r.from), recibe = money(c.dest, r.to);
  const vars = {
    negocio: String(q.brand || '').trim(), paga, recibe, tasa: rateTextAt(r, rRate(c.applied)),
    montos: receive ? '*Debes pagar: ' + paga + '*\nRecibe: ' + recibe : 'Envías: ' + paga + '\n*Recibe: ' + recibe + '*',
    ref: ref || '', hasta, vigencia: mins ? String(mins) : '', pago: String(q.pay || '').trim(),
    datos: String((q.datos && q.datos[r.to]) || QDATOS[r.to] || 'nombre completo y datos bancarios').trim(),
    fecha: new Date().toLocaleString('es-VE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  };
  const tpl = String(q.tpl || '').trim() || QDEF;
  let out = tpl.split('\n').filter(l => !QOPT.some(k => l.includes('{' + k + '}') && !vars[k]))
    .map(l => l.replace(/\{(\w+)\}/g, (m, k) => k in vars ? vars[k] : m).replace(/[ \t]+\*$/, '*').replace(/[ \t]+$/, ''))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!q.bold) out = out.replace(/\*/g, '');
  return out;
}
function qHistAdd(ref, c, text) {
  const h = (lsGet('qhist', []) || []).filter(x => x.ref !== ref);
  h.unshift({ ref, d: Date.now(), from: c.r.from, to: c.r.to, amount: c.amount, dest: c.dest, rate: rRate(c.applied), text });
  lsSet('qhist', h.slice(0, 30)); qHistRender();
}
function qHistRender() {
  const box = $('qHist'); if (!box) return; const h = lsGet('qhist', []) || [], f = String(($('qHistQ') || {}).value || '').trim().toUpperCase().replace('#', '');
  const list = f ? h.filter(x => x.ref.includes(f)) : h.slice(0, 10);
  box.innerHTML = list.length ? list.map(x => `<div><span>#${esc(x.ref)} · ${esc(fdate(x.d))}</span><b>${esc(money(x.amount, x.from))} → ${esc(money(x.dest, x.to))}</b><button type="button" class="btn ghost small" data-qh="${esc(x.ref)}">Copiar</button></div>`).join('') : '<p class="fine" style="margin:6px 0">' + (f ? 'No hay cotizaciones con esa referencia.' : 'Aún no has copiado cotizaciones.') + '</p>';
}
function copyQuote(c) {
  if (!c) return toast('Escribe un monto primero', true);
  const ref = newRef(), text = quoteText(c, ref); copy(text, 'Cotización #' + ref + ' copiada'); qHistAdd(ref, c, text);
}
function qmPreview() {
  const p = $('qmPrev'); if (!p) return; const r = curRate();
  const c = S.calc || (r && Object.assign({ r, amount: 100, mode: S.mode }, calcular(r, 100, Math.min(lsGet('m_' + r.id, 1), r.maxMargin))));
  p.textContent = c ? quoteText(c, 'AB12') : 'Elige una ruta para ver la vista previa.';
}
function qmInit() {
  const q = qmGet(), r = curRate(), to = r ? r.to : '';
  $('qmBrand').value = q.brand || ''; $('qmMins').value = q.mins; $('qmPay').value = q.pay || ''; $('qmBold').checked = q.bold !== false;
  $('qmTpl').value = q.tpl || QDEF; $('qmDatosLbl').textContent = 'Datos que pides del destinatario' + (to ? ' (' + to + ')' : '');
  $('qmDatos').value = to ? ((q.datos && q.datos[to]) || QDATOS[to] || '') : ''; $('qmDatos').disabled = !to;
  qmPreview();
}
function qmSave() {
  const q = qmGet(), r = curRate();
  q.brand = $('qmBrand').value.slice(0, 40); q.mins = Math.max(0, Math.min(1440, Math.round(parseNum($('qmMins').value) || 0)));
  q.pay = $('qmPay').value.slice(0, 300); q.bold = $('qmBold').checked;
  const t = $('qmTpl').value.trim(); q.tpl = t && t !== QDEF ? t.slice(0, 1500) : '';
  if (r) { q.datos = q.datos || {}; const dv = $('qmDatos').value.trim().slice(0, 200); if (dv && dv !== QDATOS[r.to]) q.datos[r.to] = dv; else delete q.datos[r.to]; }
  qmSet(q); qmPreview();
}
['qmBrand', 'qmMins', 'qmPay', 'qmTpl', 'qmDatos'].forEach(i => $(i).addEventListener('input', qmSave)); $('qmBold').addEventListener('change', qmSave);
$('qmReset').onclick = () => { $('qmTpl').value = QDEF; qmSave(); toast('Plantilla restaurada'); };
$('qMsgBox').addEventListener('toggle', () => { if ($('qMsgBox').open) qmInit(); });
$('qHistBox').addEventListener('toggle', () => { if ($('qHistBox').open) qHistRender(); });
$('qHistQ').addEventListener('input', qHistRender);
$('qHist').onclick = e => { const b = e.target.closest('[data-qh]'); if (!b) return; const x = (lsGet('qhist', []) || []).find(y => y.ref === b.dataset.qh); if (x) copy(x.text, 'Cotización #' + x.ref + ' copiada'); };
$('qCopy').onclick = () => copyQuote(S.calc);
function settleText(c, from, to) { return 'Liquidación bridigistore\nRuta: ' + from + ' → ' + to + '\nCliente paga: ' + money(c.amount, from) + '\nMi comisión: ' + money(c.commission, from) + '\nEnviar al mayorista: ' + money(c.toSend, from) + '\nDestinatario recibe: ' + money(c.dest, to); }
$('sCopy').onclick = () => { const c = S.calc; if (!c) return toast('Escribe un monto primero', true); copy(settleText(c, c.r.from, c.r.to), 'Liquidación copiada'); };
$('qShare').onclick = () => { const c = S.calc; if (!c) return toast('Escribe un monto primero', true); const o = parseNum($('qOffered').value), v = rateOk(c.r, o) ? o : c.applied; lsSet(prKey(c.r), v); shareRate(c.r, v); };

/* ---------- configuración guardada, ganancia en la moneda elegida y calculadora ---------- */
const fmtRate = v => String(rRate(v)).replace('.', ',');
const mExact = (r, o) => (r.op === 'div' ? (o / r.base - 1) : (1 - o / r.base)) * 100;
const pct = (r, rate) => Math.round((r.op === 'div' ? rate / r.base - 1 : 1 - rate / r.base) * 1e6) / 1e4;
const cfgKey = r => 'cfg_' + r.id;
function cfgGet(r) { // tasa fija guardada; si ya no entra en el rango de hoy, se usa el margen guardado
  const c = lsGet(cfgKey(r), null); if (!c) return null;
  if (rateOk(r, Number(c.rate))) return { rate: Number(c.rate), margin: pct(r, Number(c.rate)) };
  return { rate: null, margin: Math.max(0, Math.min(Number(c.margin) || 0, r.maxMargin)), stale: true };
}
function cfgSave(r, rate) { const m = pct(r, rate); lsSet(cfgKey(r), { rate: Number(rate), margin: m }); lsSet('m_' + r.id, m); lsSet(prKey(r), Number(rate)); }
function updCfgUi(r) {
  const g = cfgGet(r), i = $('qCfgInfo'); $('qUnsave').classList.toggle('hidden', !g);
  i.style.color = g && g.stale ? 'var(--bad)' : '';
  i.textContent = !g ? 'Sin configuración guardada: se usa el margen de tu última operación.' : g.stale ? 'Tu tasa guardada ya no entra en el rango de hoy (cambió la tasa base). Uso tu margen guardado de ' + nf(g.margin) + '%. Guarda una tasa nueva.' : '✓ Guardado: tu tasa ' + rateNum(g.rate) + ' (margen ' + nf(g.margin) + '%). No se mueve sola.';
}
$('qSave').onclick = () => { const r = curRate(); if (!r) return; const v = parseNum($('qOffered').value); if (!rateOk(r, v)) return toast('Escribe una tasa dentro de tu rango antes de guardar', true); cfgSave(r, v); S.dirty = false; updCfgUi(r); toast('Configuración guardada en este teléfono'); };
$('qUnsave').onclick = () => { const r = curRate(); if (!r) return; lsSet(cfgKey(r), null); updCfgUi(r); toast('Configuración quitada'); };
const CURN = { BRL: 'Reais', VES: 'Bs', USD: 'Dólares', EUR: 'Euros', COP: 'Pesos COP' };
const gcurFor = r => lsGet('gcur', '') === r.to ? r.to : r.from;
const toOther = (r, v) => r.op === 'div' ? v / r.base : v * r.base; // origen → destino a tasa del mayorista
const comIn = (r, com, cur) => r2(cur === r.to ? toOther(r, com) : com);
function renderGan(r, id) { $(id).innerHTML = [r.from, r.to].map(c => `<button type="button" data-gc="${esc(c)}" class="${gcurFor(r) === c ? 'on' : ''}">${esc(CURN[c] || c)} (${esc(c)})</button>`).join(''); }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-gc]'); if (!b) return; lsSet('gcur', b.dataset.gc);
  const r = curRate(); if (r) { renderGan(r, 'qGan'); recalc('init'); }
  const rc = calcRate(); if (rc) { renderGan(rc, 'cGan'); calcRun(); }
});
// calculadora del revendedor
S.cMode = 'pay';
const calcRate = () => S.me && S.me.rates.find(r => r.id === $('cRoute').value);
function calcInit() {
  const rs = S.me.rates, sel = $('cRoute'), keep = sel.value && rs.some(r => r.id === sel.value) ? sel.value : (S.route || (rs[0] && rs[0].id));
  sel.innerHTML = rs.map(r => `<option value="${esc(r.id)}">${esc(label(r))} (${esc(r.from)}→${esc(r.to)})</option>`).join(''); if (keep) sel.value = keep; calcFresh();
}
function calcFresh() {
  const r = calcRate(); if (!r) { $('cBig').textContent = '—'; return; }
  const g = cfgGet(r); $('cRate').value = g && g.rate ? fmtRate(g.rate) : String(rSafe(r, marginRate(r, g ? g.margin : Math.min(lsGet('m_' + r.id, 1), r.maxMargin)))).replace('.', ',');
  renderGan(r, 'cGan'); calcRun();
}
function calcRun() {
  const r = calcRate(); if (!r) return;
  $('cCur').textContent = S.cMode === 'pay' ? r.from : r.to;
  $('cAmountLbl').textContent = S.cMode === 'pay' ? 'Monto que paga tu cliente (' + r.from + ')' : 'Monto que debe recibir el destinatario (' + r.to + ')';
  $('cBigLbl').textContent = S.cMode === 'pay' ? 'Tu cliente recibe' : 'Tu cliente debe pagar';
  const rate = parseNum($('cRate').value), b = rateBounds(r), amt = parseAmt($('cAmount').value), L = $('cLines'), bad = !rateOk(r, rate);
  $('cHint').textContent = '(entre ' + rateNum(b[0]) + ' y ' + rateNum(b[1]) + ')'; $('cHint').style.color = bad ? 'var(--bad)' : '';
  if (bad || !(amt > 0)) { $('cBig').textContent = '—'; L.innerHTML = ''; S.cCalc = null; return; }
  const m = pct(r, rate), amount = S.cMode === 'pay' ? amt : r2(r.op === 'div' ? amt * rate : amt / rate), dest = r2(r.op === 'div' ? amount / rate : amount * rate), st = settle(r.op, amount, m);
  const gc = gcurFor(r), ac = gc === r.from ? r.to : r.from;
  S.cCalc = { r, amount, dest, applied: rate, mode: S.cMode };
  $('cBig').textContent = S.cMode === 'pay' ? money(dest, r.to) : money(amount, r.from);
  L.innerHTML = [['Tu cliente paga', money(amount, r.from)], ['Destinatario recibe', money(dest, r.to)], ['Tasa que ofreces', rateTextAt(r, rate)], ['Tu ganancia (' + nf(m) + '%)', money(comIn(r, st.commission, gc), gc)], ['Equivale a', money(comIn(r, st.commission, ac), ac)], ['Enviar al mayorista', money(st.toSend, r.from)]].map(x => `<div><span>${x[0]}</span><b>${esc(x[1])}</b></div>`).join('');
}
$('cRoute').onchange = calcFresh;
$('cRate').addEventListener('input', calcRun); $('cAmount').addEventListener('input', calcRun);
$('cMode').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.cMode = b.dataset.mode; document.querySelectorAll('#cMode button').forEach(x => x.classList.toggle('on', x === b)); $('cAmount').value = ''; calcRun(); };
$('cSave').onclick = () => { const r = calcRate(), v = parseNum($('cRate').value); if (!r) return; if (!rateOk(r, v)) return toast('Escribe una tasa dentro de tu rango', true); cfgSave(r, v); toast('Tasa guardada en este teléfono'); if (S.route === r.id) initRoute(); };
$('cCopy').onclick = () => copyQuote(S.cCalc);

$('qReview').onclick = () => {
  const c = S.calc; if (!c) return;
  const rc = rcValidate(S.rc.m, S.rc.v); if (!rc.ok) return toast('Revisa los datos del destinatario', true);
  openSheet(`<h2>Revisa antes de registrar</h2><p class="muted">Esta operación no se puede editar después.</p><div class="review">${[['Ruta', label(c.r)], ['Tu cliente paga', money(c.amount, c.r.from)], ['Destinatario recibe', money(c.dest, c.r.to)], ['Tu comisión', money(c.commission, c.r.from)], ['Enviar al mayorista', money(c.toSend, c.r.from)], ['Cliente', $('qClient').value.trim()]].concat(rcRows(rc)).map(x => `<div><span>${x[0]}</span><b>${esc(x[1])}</b></div>`).join('')}</div><div class="row2"><button class="btn ghost" id="cNo">Volver</button><button class="btn primary" id="cYes">Confirmar</button></div>`, () => {
    $('cNo').onclick = closeSheet;
    $('cYes').onclick = () => busy($('cYes'), async () => {
      try {
        S.reqId = S.reqId || uuid();
        const j = await api('createOperation', { requestId: S.reqId, route: c.r.id, baseSeen: c.r.base, amount: c.amount, margin: c.margin, client: $('qClient').value, recipient: rc.text, payRef: $('qPayRef').value });
        lsSet('m_' + c.r.id, c.margin); S.reqId = null; const o = j.operation;
        dstSave(c.r.to, S.rc.m, rc.norm, $('qClient').value);
        ['qAmount', 'qClient', 'qPayRef'].forEach(i => $(i).value = ''); S.rc.v = {}; $('rcPaste').value = ''; rcRender(); recalc('init');
        const txt = 'Hola, registré la operación ' + o.id + ': pagar ' + money(o.pay, o.currency) + ' (' + o.route + ').\nTe envío ' + money(c.toSend, c.r.from) + ' (cliente pagó ' + money(c.amount, c.r.from) + ', mi comisión ' + money(c.commission, c.r.from) + ').';
        openSheet(`<h2>✅ Operación registrada</h2><p class="muted">${esc(o.id)} · bridigistore ya recibió el aviso y pagará al destinatario.</p><div class="settle-box"><small>Envía al mayorista</small><strong>${esc(money(c.toSend, c.r.from))}</strong><p>Tu comisión: ${esc(money(c.commission, c.r.from))}</p></div><button class="btn dark block" id="okCopy">Copiar liquidación</button>${S.me.adminWhatsapp ? '<a class="btn lime block" target="_blank" rel="noopener" href="' + esc(waLink(S.me.adminWhatsapp, txt)) + '">Avisar por WhatsApp</a>' : ''}<button class="btn ghost block" id="okProof">Subir comprobante de mi pago</button><button class="btn primary block" id="okGo">Ver mis operaciones</button>`, () => { $('okCopy').onclick = () => copy(settleText(c, c.r.from, c.r.to), 'Liquidación copiada'); $('okProof').onclick = () => { closeSheet(); go('rOps'); pickProof(o.id); }; $('okGo').onclick = () => { closeSheet(); go('rOps'); }; });
        loadMe().catch(() => { });
      } catch (err) { closeSheet(); fail(err); if (err.code === 'TASA_CAMBIO') loadMe().catch(() => { }); else if (err.code !== 'ERROR' || /conexión|respuesta/i.test(err.message)) { /* conserva requestId para reintento seguro */ } else S.reqId = null; }
    });
  });
};

/* ---------- destinatario guiado (campos por método, pegado inteligente, guardados) ---------- */
// Códigos de banco de Venezuela (SUDEBAN) armados de memoria: revísalos una vez.
const BANCOS_VE = { '0102': 'Banco de Venezuela', '0104': 'Venezolano de Crédito', '0105': 'Mercantil', '0108': 'Provincial', '0114': 'Bancaribe', '0115': 'Banco Exterior', '0128': 'Banco Caroní', '0134': 'Banesco', '0137': 'Sofitasa', '0138': 'Banco Plaza', '0146': 'Bangente', '0151': 'BFC Banco Fondo Común', '0156': '100% Banco', '0157': 'DelSur', '0163': 'Banco del Tesoro', '0166': 'Banco Agrícola de Venezuela', '0168': 'Bancrecer', '0169': 'Mi Banco', '0171': 'Banco Activo', '0172': 'Bancamiga', '0173': 'Banco Internacional de Desarrollo', '0174': 'Banplus', '0175': 'Banco Bicentenario', '0177': 'Banfanb', '0191': 'BNC Nacional de Crédito' };
const BANCO_ALIAS = [['0102', /\b(bdv|banco de venezuela|banvenez)\b/], ['0104', /venezolano de credito|\bbvc\b/], ['0105', /mercantil/], ['0108', /provincial|\bbbva\b/], ['0114', /bancaribe/], ['0115', /banco exterior/], ['0128', /caroni/], ['0134', /banesco/], ['0137', /sofitasa/], ['0138', /banco plaza|\bplaza\b/], ['0146', /bangente/], ['0151', /\bbfc\b|fondo comun/], ['0156', /100\s?%\s?banco|cien por ciento/], ['0157', /del\s?sur/], ['0163', /tesoro/], ['0166', /agricola/], ['0168', /bancrecer/], ['0169', /mi banco/], ['0171', /banco activo|\bactivo\b/], ['0172', /bancamiga/], ['0173', /desarrollo/], ['0174', /banplus/], ['0175', /bicentenario/], ['0177', /banfanb|fuerza armada/], ['0191', /\bbnc\b|nacional de credito/]];
const BANK_OPTS = Object.keys(BANCOS_VE).sort((a, b) => BANCOS_VE[a].localeCompare(BANCOS_VE[b], 'es')).map(k => `<option value="${k}">${esc(k + ' · ' + BANCOS_VE[k])}</option>`).join('');
const PIX_TIPOS = [['cpf', 'CPF'], ['cnpj', 'CNPJ'], ['tel', 'Teléfono'], ['email', 'Correo'], ['rand', 'Aleatoria']];
const RC_METODOS = { VES: [{ id: 'pm', name: 'Pago móvil' }, { id: 'tr', name: 'Transferencia' }, { id: 'ot', name: 'Otro' }], BRL: [{ id: 'px', name: 'Pix' }, { id: 'ot', name: 'Otro' }] };
const rcMethods = cur => RC_METODOS[cur] || [{ id: 'ot', name: 'Datos' }];
const STOP = new Set('pago movil banco transferencia datos telefono tlf cel celular cedula cuenta tipo ahorro ahorros corriente hola buenas buenos dias tardes noches gracias favor numero nro monto bs ves usd nombre titular beneficiario envio envia mensaje por para mi es te aqui estos son mis pix chave clave cpf cnpj nome'.split(' '));

const deacc = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const onlyDigits = s => String(s == null ? '' : s).replace(/\D/g, '');
const cleanName = s => String(s == null ? '' : s).replace(/[|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
function normPhone(v) { let d = onlyDigits(v); if (d.length === 12 && d.slice(0, 2) === '58') d = '0' + d.slice(2); else if (d.length === 10 && d[0] === '4') d = '0' + d; return /^04\d{9}$/.test(d) ? d : null; }
function normCI(v) { const m = String(v || '').toUpperCase().match(/^\s*([VEJPG])?[\s.\-]*([\d.\s]+?)\s*$/); if (!m) return null; const d = onlyDigits(m[2]); return d.length >= 6 && d.length <= 10 ? (m[1] || 'V') + '-' + d : null; }
function normPix(t, k) {
  k = String(k || '').trim(); const d = onlyDigits(k);
  if (t === 'cpf') return d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : null;
  if (t === 'cnpj') return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : null;
  if (t === 'tel') { if (d.length === 10 || d.length === 11) return '+55' + d; if ((d.length === 12 || d.length === 13) && d.slice(0, 2) === '55') return '+' + d; return null; }
  if (t === 'email') return /^[^\s@|]+@[^\s@|]+\.[^\s@|]{2,}$/.test(k) ? k.toLowerCase() : null;
  if (t === 'rand') { const h = k.replace(/-/g, '').toLowerCase(); return /^[0-9a-f]{32}$/.test(h) ? h.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5') : null; }
  return null;
}

/* Validación pura: devuelve errores por campo, líneas legibles y el texto que se guarda en el servidor (una sola línea con " | "). */
function rcValidate(m, v) {
  v = v || {}; const err = {}, info = {}, view = [], norm = {}; let title = '';
  const holder = () => { const h = cleanName(v.holder); return h.length >= 3 && /\p{L}{2}/u.test(h) ? h : ''; };
  const ci = () => { const c = normCI(v.ci); if (c) { norm.ci = c; view.push(['Cédula', c]); } else err.ci = 'Cédula inválida, ej. V-12345678'; };
  if (m === 'pm') {
    title = 'PAGO MÓVIL';
    if (BANCOS_VE[v.bank]) { norm.bank = v.bank; view.push(['Banco', v.bank + ' ' + BANCOS_VE[v.bank]]); } else err.bank = 'Elige el banco';
    const p = normPhone(v.phone); if (p) { norm.phone = p; view.push(['Teléfono', p]); } else err.phone = 'Debe tener 11 dígitos, ej. 04121234567';
    ci();
    if (cleanName(v.holder)) { const h = holder(); if (h) { norm.holder = h; view.push(['Titular', h]); } else err.holder = 'Nombre inválido'; }
  } else if (m === 'tr') {
    title = 'TRANSFERENCIA';
    const a = onlyDigits(v.acct);
    if (a.length === 20) { const k = a.slice(0, 4); norm.acct = a; view.push(['Banco', BANCOS_VE[k] ? k + ' ' + BANCOS_VE[k] : k], ['Cuenta', a]); info.acct = BANCOS_VE[k] ? 'Banco: ' + BANCOS_VE[k] : 'Banco no listado (código ' + k + '), verifícalo'; }
    else err.acct = a.length ? 'Llevas ' + a.length + ' de 20 dígitos' : 'La cuenta debe tener 20 dígitos';
    ci();
    const h = holder(); if (h) { norm.holder = h; view.push(['Titular', h]); } else err.holder = 'Escribe el nombre del titular';
  } else if (m === 'px') {
    title = 'PIX';
    const t = PIX_TIPOS.find(x => x[0] === v.ktype) || PIX_TIPOS[0]; norm.ktype = t[0];
    const k = normPix(t[0], v.key); if (k) { norm.key = k; view.push(['Tipo de clave', t[1]], ['Clave Pix', k]); } else err.key = 'Clave inválida para ' + t[1];
    const h = holder(); if (h) { norm.holder = h; view.push(['Titular', h]); } else err.holder = 'Escribe el nombre del titular';
  } else {
    const t = String(v.free || '').replace(/\r/g, '').trim();
    if (t.replace(/\s/g, '').length >= 8) { title = 'OTRO'; norm.free = t; t.split('\n').map(x => x.replace(/\|/g, '/').trim()).filter(Boolean).forEach(x => view.push(['', x])); } else err.free = 'Escribe los datos completos (mínimo 8 caracteres)';
  }
  const text = [title].concat(view.map(([l, x]) => l ? l + ': ' + x : x)).join(' | ').slice(0, 400);
  return { ok: !Object.keys(err).length, err, info, view, title, text, norm };
}

/* Pegado inteligente: separa banco, teléfono, cuenta, cédula y titular de un mensaje cualquiera. */
function findHolder(raw, hayDatos) { // sin rótulo, el nombre solo se adivina si el mensaje trae otros datos
  const m = raw.match(/(?:titular|nombre(?:\s+y\s+apellido)?|a\s+nombre\s+de|beneficiario|favorecido|nome)\s*[:.\-]?\s*([^\n,;|]+)/i);
  if (m) { const h = cleanName(m[1].replace(/\b(c[eé]dula|ci|c\.i\.?|banco|tel[eé]fono|tlf|cuenta|cpf|cnpj)\b.*$/i, '').replace(/\d.*$/, '')); if (h.length >= 3) return h; }
  if (!hayDatos) return '';
  const isStop = x => STOP.has(deacc(x).toLowerCase());
  for (const line of raw.split(/\r?\n|[,;|]/)) {
    const s = line.replace(/[^\p{L}' ]/gu, ' ').replace(/\s+/g, ' ').trim(); if (!s) continue;
    if (BANCO_ALIAS.some(([, re]) => re.test(deacc(s).toLowerCase()))) continue;
    let w = s.split(' '); while (w.length && isStop(w[0])) w.shift(); while (w.length && isStop(w[w.length - 1])) w.pop(); // quita rótulos al inicio o al final ("Pago móvil Juan Pérez")
    if (w.length < 2 || w.length > 6 || w.some(x => isStop(x) || (x.length < 2 && x.toLowerCase() !== 'y'))) continue;
    return cleanName(w.join(' '));
  }
  return '';
}
function parseVE(raw) {
  let r = String(raw).normalize('NFC'), w = deacc(r); const v = {}; let n = 0; // r conserva tildes (para el nombre); w las quita (para buscar). Mismo largo.
  const cut = re => { const m = w.match(re); if (m) { const b = ' '.repeat(m[0].length); w = w.slice(0, m.index) + b + w.slice(m.index + m[0].length); r = r.slice(0, m.index) + b + r.slice(m.index + m[0].length); } return m; };
  let m = cut(/(^|\D)(\d{20})(?!\d)/) || cut(/(^|\D)(\d{4}(?:[ -]\d{4}){4})(?!\d)/) || cut(/(^|\D)(\d{4}[ -]\d{4}[ -]\d{2}[ -]\d{10})(?!\d)/);
  if (m) { v.acct = onlyDigits(m[2]); n++; }
  m = cut(/(^|\D)(?:\+?58[\s.\-]?)?0?(4(?:12|14|16|22|24|26))[\s.\-]?(\d{3})[\s.\-]?(\d{4})(?!\d)/);
  if (m) { v.phone = '0' + m[2] + m[3] + m[4]; n++; }
  let ci = null;
  if ((m = cut(/(?:^|[^a-z])(?:cedula|c\.\s?i\.?|ci|rif)[\s:.#\-°º]*([vejpg])?[\s.\-]*(\d[\d.]{4,11}\d)(?!\d)/i))) ci = (m[1] || 'V') + '-' + onlyDigits(m[2]);
  else if ((m = cut(/(^|[^a-z0-9])([vejpg])[\s.\-]?(\d{1,3}(?:\.\d{3}){1,2}|\d{6,10})(?!\d)/i))) ci = m[2] + '-' + onlyDigits(m[3]);
  else if ((m = cut(/(^|\D)(\d{1,3}(?:\.\d{3}){1,2}|\d{7,9})(?!\d)/))) ci = 'V-' + onlyDigits(m[2]);
  if (ci) { v.ci = ci.toUpperCase(); n++; }
  const low = w.toLowerCase();
  if (v.acct) v.bank = v.acct.slice(0, 4);
  else { const a = BANCO_ALIAS.find(([, re]) => re.test(low)), c = low.match(/(^|\D)(0[1-6]\d\d)(?!\d)/); if (a) { v.bank = a[0]; n++; } else if (c && BANCOS_VE[c[2]]) { v.bank = c[2]; n++; } }
  const h = findHolder(r, n > 0); if (h) { v.holder = h; n++; }
  const mt = v.acct ? 'tr' : v.phone ? 'pm' : /transferencia|cuenta/.test(low) ? 'tr' : null;
  return n ? { m: mt, v, n } : null;
}
function parseBR(raw) {
  let r = String(raw).normalize('NFC'); const v = {}; let n = 0;
  const cut = re => { const m = r.match(re); if (m) r = r.slice(0, m.index) + ' '.repeat(m[0].length) + r.slice(m.index + m[0].length); return m; };
  let m;
  if ((m = cut(/[^\s@|]+@[^\s@|]+\.[a-z]{2,}/i))) { v.ktype = 'email'; v.key = m[0]; }
  else if ((m = cut(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i))) { v.ktype = 'rand'; v.key = m[0]; }
  else if ((m = cut(/(^|\D)(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})(?!\d)/))) { v.ktype = 'cnpj'; v.key = m[2]; }
  else if ((m = cut(/(^|\D)(\d{3}\.?\d{3}\.?\d{3}-?\d{2})(?!\d)/))) { v.ktype = 'cpf'; v.key = m[2]; }
  else if ((m = cut(/\+55[\s\-]?\(?\d{2}\)?[\s\-]?9?\d{4}[\s\-]?\d{4}|\(\d{2}\)\s?9?\d{4}[\s\-]?\d{4}/))) { v.ktype = 'tel'; v.key = m[0]; }
  if (v.key) n++;
  const h = findHolder(r, n > 0); if (h) { v.holder = h; n++; }
  return n ? { m: 'px', v, n } : null;
}
const rcParse = (raw, cur) => cur === 'VES' ? parseVE(raw) : cur === 'BRL' ? parseBR(raw) : null;

function rcInit(r) { // al cambiar de ruta: si cambia la moneda de destino, empieza limpio
  const cur = r.to, ms = rcMethods(cur);
  if (S.rc.cur !== cur) { S.rc.cur = cur; S.rc.v = {}; S.rc.m = lsGet('rcm_' + cur, ms[0].id); if (!ms.some(x => x.id === S.rc.m)) S.rc.m = ms[0].id; }
  rcRender();
}
function rcRender() {
  const cur = S.rc.cur, ms = rcMethods(cur), m = S.rc.m, v = S.rc.v, val = k => esc(v[k] || '');
  const F = (f, lbl, ctl) => `<label for="rc_${f}">${lbl}</label>${ctl}<small class="rc-h" id="h_${f}"></small>`;
  const inp = (f, ph, extra) => `<input id="rc_${f}" data-f="${f}" placeholder="${ph}" value="${val(f)}" autocomplete="off" ${extra || ''}>`;
  const ciF = F('ci', 'Cédula', inp('ci', 'V-12345678', 'maxlength="14" autocapitalize="characters"'));
  $('rcMethods').innerHTML = ms.map(x => `<button type="button" data-rcm="${x.id}" class="${x.id === m ? 'on' : ''}">${esc(x.name)}</button>`).join('');
  $('rcMethods').classList.toggle('hidden', ms.length < 2);
  $('rcPasteBox').classList.toggle('hidden', !RC_METODOS[cur]);
  $('rcFields').innerHTML = m === 'pm' ? F('bank', 'Banco', `<select id="rc_bank" data-f="bank"><option value="">Elige el banco</option>${BANK_OPTS}</select>`) + F('phone', 'Teléfono', inp('phone', '0412 1234567', 'inputmode="tel" maxlength="20"')) + ciF + F('holder', 'Titular <small class="muted">(opcional)</small>', inp('holder', 'Nombre y apellido', 'maxlength="60"'))
    : m === 'tr' ? F('acct', 'Cuenta (20 dígitos)', inp('acct', '0134 0000 00 0000000000', 'inputmode="numeric" maxlength="29"')) + ciF + F('holder', 'Titular', inp('holder', 'Nombre y apellido', 'maxlength="60"'))
    : m === 'px' ? F('ktype', 'Tipo de clave Pix', `<select id="rc_ktype" data-f="ktype">${PIX_TIPOS.map(t => `<option value="${t[0]}">${t[1]}</option>`).join('')}</select>`) + F('key', 'Clave Pix', inp('key', 'Clave del destinatario', 'maxlength="80"')) + F('holder', 'Titular', inp('holder', 'Nombre y apellido', 'maxlength="60"'))
    : F('free', ms.length > 1 ? 'Datos del destinatario' : 'Datos del destinatario', `<textarea id="rc_free" data-f="free" rows="3" maxlength="300" placeholder="Titular, banco o cuenta, documento…">${val('free')}</textarea>`);
  if (m === 'pm' && v.bank && $('rc_bank')) $('rc_bank').value = v.bank;
  if (m === 'px' && $('rc_ktype')) $('rc_ktype').value = v.ktype || 'cpf';
  rcSavedRender(); rcCheck();
}
function rcCheck() {
  const res = rcValidate(S.rc.m, S.rc.v);
  document.querySelectorAll('#rcFields [data-f]').forEach(el => {
    const f = el.dataset.f, h = $('h_' + f); if (!h) return;
    const has = String(S.rc.v[f] || '').trim() !== '' && f !== 'ktype';
    const bad = has && res.err[f]; h.textContent = has ? (res.err[f] || res.info[f] || '✓') : ''; h.className = 'rc-h' + (has ? (bad ? ' bad' : ' ok') : '');
  });
  const p = $('rcPrev');
  if (res.ok && S.rc.m !== 'ot') { p.innerHTML = '<small>Así se registrará</small><b class="rt">' + esc(res.title) + '</b>' + res.view.map(([l, x]) => `<div><span>${esc(l)}</span><b>${esc(x)}</b></div>`).join(''); p.classList.remove('hidden'); } else p.classList.add('hidden');
  return res;
}
$('rcMethods').onclick = e => { const b = e.target.closest('[data-rcm]'); if (!b) return; S.rc.m = b.dataset.rcm; lsSet('rcm_' + S.rc.cur, S.rc.m); rcRender(); recalc('rc'); };
$('rcFields').addEventListener('input', e => { const f = e.target.dataset.f; if (!f) return; S.rc.v[f] = e.target.value; rcCheck(); recalc('rc'); });
function rcDetect(raw) {
  raw = String(raw || '').trim(); if (!raw) return toast('Pega primero el mensaje del destinatario', true);
  const r = rcParse(raw, S.rc.cur), ms = rcMethods(S.rc.cur);
  if (!r) { if (ms.some(x => x.id === 'ot')) { S.rc.m = 'ot'; S.rc.v = { free: raw.slice(0, 300) }; rcRender(); recalc('rc'); toast('No reconocí datos; quedó como texto libre. Revísalo.', true); } else toast('No reconocí datos en ese texto', true); return; }
  S.rc.m = r.m && ms.some(x => x.id === r.m) ? r.m : (ms.some(x => x.id === S.rc.m && x.id !== 'ot') ? S.rc.m : ms[0].id);
  S.rc.v = r.v; $('rcPaste').value = ''; rcRender(); recalc('rc');
  const res = rcValidate(S.rc.m, S.rc.v); toast(res.ok ? 'Datos detectados. Revísalos antes de registrar.' : 'Detecté ' + pl(r.n, 'dato', 'datos') + '; completa los que faltan.');
}
$('rcPaste').addEventListener('paste', () => setTimeout(() => rcDetect($('rcPaste').value), 0));
$('rcPasteBtn').onclick = () => rcDetect($('rcPaste').value);
$('rcClip').onclick = async () => { try { const t = await navigator.clipboard.readText(); $('rcPaste').value = t; rcDetect(t); } catch (e) { toast('Pega el texto en el cuadro de arriba', true); } };

/* destinatarios guardados: solo en el teléfono del revendedor (el servidor no guarda esta lista) */
const dstKey = () => 'dst_' + (S.me && S.me.user.id);
const dstId = (cur, m, v) => cur + '|' + m + '|' + (m === 'pm' ? onlyDigits(v.phone) + '|' + onlyDigits(v.ci) : m === 'tr' ? onlyDigits(v.acct) : m === 'px' ? String(v.key || '').toLowerCase() : String(v.free || '').slice(0, 40).toLowerCase());
function dstSave(cur, m, v, name) { const k = dstId(cur, m, v), l = lsGet(dstKey(), []).filter(e => e.k !== k); l.unshift({ k, cur, m, v: Object.assign({}, v), name: String(name || '').trim().slice(0, 80) }); lsSet(dstKey(), l.slice(0, 40)); }
function dstLabel(e) { const tail = e.m === 'pm' ? onlyDigits(e.v.phone).slice(-4) : e.m === 'tr' ? onlyDigits(e.v.acct).slice(-4) : ''; return (e.name || e.v.holder || 'Destinatario') + (tail ? ' · …' + tail : ''); }
function rcSavedRender() {
  const l = S.me ? lsGet(dstKey(), []).filter(e => e.cur === S.rc.cur).slice(0, 12) : [], box = $('rcSaved');
  box.classList.toggle('hidden', !l.length);
  box.innerHTML = l.length ? '<small class="muted">Guardados en este teléfono</small><div class="chips">' + l.map(e => `<span class="sv"><button type="button" data-sv="${esc(e.k)}">${esc(dstLabel(e))}</button><button type="button" class="x" data-svdel="${esc(e.k)}" aria-label="Quitar">✕</button></span>`).join('') + '</div>' : '';
}
$('rcSaved').onclick = e => {
  const d = e.target.closest('[data-svdel]'); if (d) { lsSet(dstKey(), lsGet(dstKey(), []).filter(x => x.k !== d.dataset.svdel)); return rcSavedRender(); }
  const s = e.target.closest('[data-sv]'); if (!s) return; const x = lsGet(dstKey(), []).find(y => y.k === s.dataset.sv); if (!x) return;
  S.rc.m = x.m; S.rc.v = Object.assign({}, x.v); if (x.name) $('qClient').value = x.name; rcRender(); recalc('rc'); toast('Datos cargados');
};
const rcRows = rc => [['Destinatario', rc.title || 'Datos']].concat(rc.view.map(([l, x]) => [l || '·', x]));

/* ---------- imagen para compartir ---------- */
async function shareItems(items) { // items: [{ r, applied }] (una o dos tasas)
  try {
    const blob = await poster(items, S.me.user);
    const file = new File([blob], 'tasa-de-hoy.png', { type: 'image/png' }), fp = flyGet(), waShare = fp.wa || S.me.user.whatsapp;
    const text = items.map(({ r, applied }) => 'Tasa de hoy ' + label(r) + ': ' + rateTextAt(r, applied)).join('\n') + (waShare ? '\nWhatsApp: ' + waShare : '') + '\nTasa referencial, confirma antes de enviar.';
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text }); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); toast('Imagen descargada'); }
  } catch (e) { if (e && e.name !== 'AbortError') toast('No se pudo crear la imagen', true); }
}
/* tasa que se publica: la que el revendedor escribió (ej. redondeada a 753) o, si no hay, la de su margen */
const marginRate = (r, m) => r.op === 'div' ? r.base * (1 + m / 100) : r.base * (1 - m / 100);
const rateBounds = r => r.op === 'div' ? [r.base, r.base * (1 + r.maxMargin / 100)] : [r.base * (1 - r.maxMargin / 100), r.base];
const rateOk = (r, v) => { const b = rateBounds(r); return v > 0 && v >= b[0] - 1e-9 && v <= b[1] + 1e-9; };
const prKey = r => 'pr_' + r.id;
const pubRate = r => { const v = Number(lsGet(prKey(r), 0)); return rateOk(r, v) ? v : marginRate(r, Math.min(lsGet('m_' + r.id, 1), r.maxMargin)); };
const shareRate = (r, applied) => shareItems([{ r, applied }]);
/* ---------- flyer personalizable del revendedor (se guarda solo en su teléfono) ---------- */
const FLY_COLORS = {
  verde: { n: 'Verde', a: '#3F5A1C', b: '#9CC43A', acc: '#D4EA5C' },
  azul: { n: 'Azul', a: '#12356B', b: '#3B82F6', acc: '#BFE0FF' },
  morado: { n: 'Morado', a: '#4C1D95', b: '#A855F7', acc: '#F0D9FF' },
  naranja: { n: 'Naranja', a: '#9A3412', b: '#FB923C', acc: '#FFE8B0' },
  rojo: { n: 'Rojo', a: '#7F1D1D', b: '#EF4444', acc: '#FFD9D6' },
  negro: { n: 'Negro', a: '#111827', b: '#4B5563', acc: '#FCD34D' }
};
const flyKey = () => 'fly_' + (S.me && S.me.user.id);
const flyGet = () => Object.assign({ name: '', wa: '', msg: '', color: 'verde', logo: '', brand: false, two: false, r1: '', r2: '' }, lsGet(flyKey(), {}) || {});
const flySet = patch => lsSet(flyKey(), Object.assign(flyGet(), patch));
const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const bigNum = v => Number(v).toLocaleString('es-VE', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
async function poster(items, user) {
  if (!Array.isArray(items)) items = [{ r: arguments[0], applied: arguments[1] }], user = arguments[2];
  try { await document.fonts.load('700 40px Poppins'); } catch (e) { }
  const p = flyGet(), pal = FLY_COLORS[p.color] || FLY_COLORS.verde;
  const nameTxt = (p.name || user.name || '').trim(), wa = (p.wa || user.whatsapp || '').trim();
  const c = document.createElement('canvas'); c.width = c.height = 1080; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 1080, 1080); g.addColorStop(0, pal.a); g.addColorStop(1, pal.b); x.fillStyle = g; x.fillRect(0, 0, 1080, 1080);
  x.fillStyle = 'rgba(255,255,255,.08)'; x.beginPath(); x.arc(960, 120, 330, 0, 7); x.fill();
  const rr = (X, Y, W, H, R) => { x.beginPath(); x.moveTo(X + R, Y); x.arcTo(X + W, Y, X + W, Y + H, R); x.arcTo(X + W, Y + H, X, Y + H, R); x.arcTo(X, Y + H, X, Y, R); x.arcTo(X, Y, X + W, Y, R); x.closePath(); };
  const fit = (t, w, px, wt) => { let s = px; x.font = wt + ' ' + s + 'px Poppins,sans-serif'; while (x.measureText(t).width > w && s > 20) { s -= 2; x.font = wt + ' ' + s + 'px Poppins,sans-serif'; } return s; };
  const mid = (t, cx, y) => { x.textAlign = 'center'; x.fillText(t, cx, y); x.textAlign = 'left'; };
  // recuadro blanco: logo propio del revendedor (o su nombre en letras si no subió logo)
  x.fillStyle = '#fff'; rr(70, 70, 560, 170, 40); x.fill();
  let drew = false;
  if (p.logo) { try { const im = await loadImg(p.logo), s = Math.min(520 / im.width, 130 / im.height), w = im.width * s, h = im.height * s; x.drawImage(im, 350 - w / 2, 155 - h / 2, w, h); drew = true; } catch (e) { } }
  if (!drew) { x.fillStyle = pal.a; fit(nameTxt, 500, 56, 700); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(nameTxt, 350, 155); x.textAlign = 'left'; x.textBaseline = 'alphabetic'; }
  x.fillStyle = '#fff'; fit('TASA DE HOY', 920, 76, 700); x.fillText('TASA DE HOY', 80, 335);
  // tarjetas: una sola (ancha) o dos (lado a lado)
  const two = items.length > 1, CW = two ? 450 : 940, CT = 368, CH = 322, xs = two ? [70, 560] : [70];
  const shown = items.slice(0, 2), bigPx = Math.min(...shown.map(({ applied }) => fit(bigNum(applied), CW - 50, two ? 135 : 190, 700))); // mismo tamaño en ambas tarjetas
  shown.forEach(({ r, applied }, i) => {
    const X = xs[i], cx = X + CW / 2;
    x.fillStyle = '#fff'; rr(X, CT, CW, CH, 36); x.fill();
    x.fillStyle = pal.a; fit(label(r).toUpperCase(), CW - 50, two ? 32 : 40, 700); mid(label(r).toUpperCase(), cx, CT + 64);
    x.font = '700 ' + bigPx + 'px Poppins,sans-serif'; mid(bigNum(applied), cx, CT + (two ? 202 : 222));
    x.fillStyle = pal.b; fit('TASA DE TRANSFERENCIA', CW - 50, two ? 24 : 30, 700); mid('TASA DE TRANSFERENCIA', cx, CT + 262);
    x.fillStyle = '#6b7280'; fit(rateTextAt(r, applied), CW - 50, 22, 500); mid(rateTextAt(r, applied), cx, CT + 298);
  });
  if (p.msg) { x.fillStyle = pal.acc; fit(p.msg, 920, 32, 600); x.fillText(p.msg, 80, 742); }
  x.fillStyle = 'rgba(255,255,255,.16)'; rr(70, 764, 940, 180, 36); x.fill();
  x.fillStyle = '#fff'; fit(nameTxt, 840, 42, 600); x.fillText(nameTxt, 110, 845);
  const waTxt = wa ? 'WhatsApp: ' + wa : 'Consulta disponibilidad por mensaje';
  x.fillStyle = pal.acc; fit(waTxt, 840, 34, 500); x.fillText(waTxt, 110, 903);
  x.fillStyle = 'rgba(255,255,255,.75)'; x.font = '500 26px Poppins,sans-serif'; x.fillText('Tasa referencial. Confirma antes de realizar tu operación.', 80, 1004);
  if (p.brand) { x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '500 22px Poppins,sans-serif'; x.fillText('Respaldado por bridigistore', 80, 1044); }
  return new Promise(res => c.toBlob(res, 'image/png'));
}

/* ---------- pestaña «Mi flyer» ---------- */
const FLY_DEMO = { id: 'x', from: 'USD', to: 'VES', fromName: 'Dólar', toName: 'Bolívar', op: 'mul', base: 100 };
function flyItem(r) { return { r, applied: pubRate(r) }; }
const flyPickB = (rs, a) => rs.find(x => x.from === a.to && x.to === a.from) || rs.find(x => x.id !== a.id) || null; // por defecto, la ruta de regreso
function flyRates() { // una o dos tasas, según lo que eligió el revendedor
  const rs = (S.me && S.me.rates) || [];
  if (!rs.length) return [{ r: FLY_DEMO, applied: 100 }];
  const a = rs.find(x => x.id === $('flRoute').value) || rs[0];
  if (!flyGet().two || rs.length < 2) return [flyItem(a)];
  const b = rs.find(x => x.id === $('flRoute2').value && x.id !== a.id) || flyPickB(rs, a);
  return [flyItem(a), flyItem(b)];
}
let flyT = null, flyUrl = null, flySeq = 0;
function flyRender() {
  clearTimeout(flyT);
  flyT = setTimeout(async () => {
    if (!S.me) return; const mine = ++flySeq;
    try { const blob = await poster(flyRates(), S.me.user); if (mine !== flySeq) return; if (flyUrl) URL.revokeObjectURL(flyUrl); flyUrl = URL.createObjectURL(blob); $('flyPrev').src = flyUrl; } catch (e) { }
  }, 200);
}
function flyColors() {
  const cur = flyGet().color;
  $('flColors').innerHTML = Object.entries(FLY_COLORS).map(([k, v]) => `<button type="button" data-c="${k}" class="${k === cur ? 'on' : ''}"><span class="cdot" style="background:linear-gradient(135deg,${v.a},${v.b})"></span>${v.n}</button>`).join('');
}
function flyAccess() {
  const lic = lsGet('bdl', null);
  $('flAccess').innerHTML = '<h3 class="sec in">Mi acceso</h3>' + (lic
    ? `<p class="fine" style="margin:0 0 10px">Tu código, guardado en este teléfono. Entras con un toque y no tienes que acordarte de él:</p><div class="codebox"><b>${esc(lic)}</b></div><div class="row2"><button class="btn ghost" id="acCopy" type="button">Copiar código</button><button class="btn ghost" id="acForget" type="button">Olvidar aquí</button></div>`
    : '<p class="fine" style="margin:0">Tu código no está guardado en este teléfono. Toca «Salir», entra de nuevo con tu código y deja activada la opción <b>Recordar mi código</b>. Si lo perdiste, bridigistore puede enviarte uno nuevo.</p>');
}
function flyRatesUi() { // tasa editable por cada tarjeta del flyer (ej. 752,40 → 753)
  const box = $('flRates'); if (!box) return;
  const rs = (S.me && S.me.rates) || []; if (!rs.length) { box.innerHTML = ''; return; }
  const a = rs.find(x => x.id === $('flRoute').value) || rs[0], list = [a];
  if (flyGet().two && rs.length > 1) { const b = rs.find(x => x.id === $('flRoute2').value && x.id !== a.id) || flyPickB(rs, a); if (b) list.push(b); }
  box.innerHTML = list.map(r => { const b = rateBounds(r); return `<label for="fr_${esc(r.id)}">Tasa a publicar · ${esc(label(r))}</label><input id="fr_${esc(r.id)}" data-fr="${esc(r.id)}" inputmode="decimal" value="${esc(String(Math.round(pubRate(r) * 1e6) / 1e6).replace('.', ','))}"><small class="fine" data-frh="${esc(r.id)}">Entre ${esc(rateNum(b[0]))} y ${esc(rateNum(b[1]))}. Puedes redondearla.</small>`; }).join('');
}
$('flRates').addEventListener('input', e => {
  const i = e.target.closest('[data-fr]'); if (!i) return;
  const r = (S.me.rates || []).find(x => x.id === i.dataset.fr), h = document.querySelector('[data-frh="' + i.dataset.fr + '"]'); if (!r) return;
  const v = parseNum(i.value), b = rateBounds(r);
  if (rateOk(r, v)) { lsSet(prKey(r), v); h.style.color = ''; h.textContent = 'Entre ' + rateNum(b[0]) + ' y ' + rateNum(b[1]) + '. Puedes redondearla.'; flyRender(); }
  else { h.style.color = 'var(--bad)'; h.textContent = 'Debe estar entre ' + rateNum(b[0]) + ' y ' + rateNum(b[1]) + ' (tu margen máximo).'; }
});
function flyModeUi() {
  const two = flyGet().two && ((S.me && S.me.rates) || []).length > 1;
  document.querySelectorAll('#flMode button').forEach(b => b.classList.toggle('on', (b.dataset.n === '2') === two));
  $('flRoute2Box').classList.toggle('hidden', !two); $('flRouteLbl').textContent = two ? 'Primera tasa' : 'Tasa que muestra';
}
function flyOpen() {
  const p = flyGet(), u = S.me.user;
  $('flName').value = p.name; $('flName').placeholder = u.name || 'Nombre de tu negocio';
  $('flWa').value = p.wa; $('flWa').placeholder = u.whatsapp || '+58 414 0000000';
  $('flMsg').value = p.msg; $('flBrand').checked = !!p.brand;
  const rs = S.me.rates || [], opts = rs.map(r => `<option value="${esc(r.id)}">${esc(label(r))}</option>`).join('');
  $('flRoute').innerHTML = opts; $('flRoute2').innerHTML = opts;
  const k1 = $('flRoute').dataset.k || p.r1; if (k1 && rs.some(r => r.id === k1)) $('flRoute').value = k1;
  const a = rs.find(r => r.id === $('flRoute').value) || rs[0], k2 = p.r2 && p.r2 !== (a && a.id) && rs.some(r => r.id === p.r2) ? p.r2 : (a && flyPickB(rs, a) || {}).id;
  if (k2) $('flRoute2').value = k2;
  flyModeUi(); flyRatesUi();
  $('flLogoBtn').textContent = p.logo ? 'Cambiar logo' : 'Subir logo'; $('flLogoBtn').classList.toggle('has', !!p.logo);
  flyColors(); flyAccess(); flyRender();
}
function readLogo(file) { // reduce la imagen para que ocupe poco en el teléfono
  return new Promise((ok, no) => {
    const fr = new FileReader();
    fr.onerror = () => no(new Error('No se pudo leer la imagen'));
    fr.onload = () => { const im = new Image(); im.onerror = () => no(new Error('Esa imagen no se puede usar')); im.onload = () => {
      const s = Math.min(1, 600 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * s)); c.height = Math.max(1, Math.round(im.height * s));
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, c.width, c.height); let d = c.toDataURL('image/png');
      if (d.length > 400000) { x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); d = c.toDataURL('image/jpeg', .85); }
      ok(d); }; im.src = fr.result; };
    fr.readAsDataURL(file);
  });
}
$('flLogoBtn').onclick = () => $('flLogoIn').click();
$('flLogoIn').onchange = async e => {
  const f = e.target.files && e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const d = await readLogo(f); flySet({ logo: d }); if (flyGet().logo !== d) return toast('No se pudo guardar el logo en este teléfono', true); $('flLogoBtn').textContent = 'Cambiar logo'; $('flLogoBtn').classList.add('has'); flyRender(); toast('Logo guardado'); }
  catch (err) { toast(err.message || 'No se pudo usar esa imagen', true); }
};
$('flLogoDel').onclick = () => { flySet({ logo: '' }); $('flLogoBtn').textContent = 'Subir logo'; $('flLogoBtn').classList.remove('has'); flyRender(); };
[['flName', 'name'], ['flWa', 'wa'], ['flMsg', 'msg']].forEach(([id, k]) => $(id).addEventListener('input', () => { flySet({ [k]: $(id).value.trim() }); flyRender(); }));
$('flBrand').onchange = () => { flySet({ brand: $('flBrand').checked }); flyRender(); };
$('flMode').onclick = e => {
  const b = e.target.closest('[data-n]'); if (!b) return;
  if (b.dataset.n === '2' && ((S.me.rates || []).length < 2)) return toast('Necesitas al menos dos rutas activas para mostrar dos tasas', true);
  flySet({ two: b.dataset.n === '2' }); flyModeUi(); flyRatesUi(); flyRender();
};
$('flRoute').onchange = () => { // si la primera coincide con la segunda, la segunda cambia sola
  const rs = S.me.rates || [], a = rs.find(r => r.id === $('flRoute').value);
  if (a && $('flRoute2').value === a.id) { const b = flyPickB(rs, a); if (b) $('flRoute2').value = b.id; }
  flySet({ r1: $('flRoute').value, r2: $('flRoute2').value }); flyRatesUi(); flyRender();
};
$('flRoute2').onchange = () => {
  const rs = S.me.rates || [], b = rs.find(r => r.id === $('flRoute2').value);
  if (b && $('flRoute').value === b.id) { const o = flyPickB(rs, b); if (o) $('flRoute').value = o.id; }
  flySet({ r1: $('flRoute').value, r2: $('flRoute2').value }); flyRatesUi(); flyRender();
};
$('flColors').onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; flySet({ color: b.dataset.c }); flyColors(); flyRender(); };
$('flReset').onclick = () => { lsSet(flyKey(), null); flyOpen(); toast('Flyer en lo básico'); };
$('flShare').onclick = () => { if (!(S.me.rates || []).length) return toast('Todavía no hay tasas para compartir', true); shareItems(flyRates()); };
$('flDl').onclick = async () => { try { const blob = await poster(flyRates(), S.me.user), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'mi-flyer.png'; a.click(); toast('Imagen descargada'); } catch (e) { toast('No se pudo crear la imagen', true); } };
$('flAccess').onclick = e => {
  if (e.target.closest('#acCopy')) { const l = lsGet('bdl', null); if (l && navigator.clipboard) navigator.clipboard.writeText(l).then(() => toast('Código copiado')).catch(() => toast('No se pudo copiar', true)); }
  if (e.target.closest('#acForget')) { lsSet('bdl', null); flyAccess(); toast('Código olvidado en este teléfono'); }
};

/* ---------- operaciones ---------- */
$('opFilter').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.filter = b.dataset.f; document.querySelectorAll('#opFilter button').forEach(x => x.classList.toggle('on', x === b)); renderOps(); };
function detCtl(o) {
  if (o.margin === undefined) return '';
  const c = String(o.route).split('-')[0], f = (k, v) => `<span>${k} <b>${esc(v)}</b></span>`;
  return `<div class="meta">${f('Cotizó', money(o.amount, c))}${f('% al cliente', o.margin + '%')}${f('Te envía', money(o.send, c))}${f('Comisión ganada (ya descontada)', money(o.fee, c) + ' (≈ ' + money(o.profit, o.currency) + ')')}${f('Tasa base / cliente', rateNum(o.base) + ' / ' + rateNum(o.applied))}</div>`;
}
function renderCtl() {
  const d = S.adm, sel = $('ctlRev'), v = sel.value;
  sel.innerHTML = '<option value="">Todos los revendedores</option>' + d.resellers.map(r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
  sel.value = v; if (sel.selectedIndex < 0) sel.value = '';
  const id = sel.value, st = $('ctlSt').value, from = $('ctlFrom').value, to = $('ctlTo').value, r = d.resellers.find(x => x.id === id);
  const day = x => new Date(x).toLocaleDateString('en-CA'), inDate = x => (!from || day(x) >= from) && (!to || day(x) <= to);
  const ops = (d.control || []).filter(o => (!id || o.revId === id) && (!st || (st === 'ALERTA' ? o.over || o.mismatch : o.status === st)) && inDate(o.date));
  const vol = {}, fee = {}, mine = {}, add = (t, c, n) => { t[c] = r2((t[c] || 0) + n); };
  ops.filter(o => o.status !== 'RECHAZADA').forEach(o => { const c = String(o.route).split('-')[0]; add(vol, c, o.amount); add(fee, c, o.fee); add(mine, c, o.mine); });
  const ms = ops.map(o => o.margin), avg = ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length * 100) / 100 : 0;
  const alerts = ops.filter(o => o.over || o.mismatch).length, box = (k, h, c) => `<div${c ? ' class="' + c + '"' : ''}><small>${k}</small><strong>${h}</strong></div>`;
  $('ctlSum').innerHTML = box('Dinero movido', sumObj(vol), 'hl') + box('Operaciones', ops.length) + box('Alertas', alerts) + box('Comisiones ganadas (ya descontadas)', sumObj(fee)) + box('Tu ganancia estimada', sumObj(mine)) + box('% promedio', avg + '%') + box('% mín. / máx.', ms.length ? Math.min(...ms) + ' / ' + Math.max(...ms) : '—') +
    (r ? box('Ficha', `${esc(r.name)} · ${esc(r.id)}<br>WhatsApp ${esc(r.whatsapp || '—')}<br>Tope ${r.maxMargin === null ? 'según ruta' : r.maxMargin + '%'} · Vence ${esc(r.expiry || '—')}`, 'wide') : '');
  const open = [...document.querySelectorAll('#ctlList details[open]')].map(e => e.dataset.id);
  $('ctlList').innerHTML = ops.slice(0, 100).map(o => {
    const c = String(o.route).split('-')[0], row = (k, x) => `<tr><td>${k}</td><td>${esc(x)}</td></tr>`;
    const wa = `*COTIZACIÓN ${o.id}*\nRevendedor: *${o.rev}*\nCliente: ${o.client}\nCotizó: *${money(o.amount, c)}*\nMargen: *${o.margin}%*\nTe envía: *${money(o.send, c)}*\nPagar destinatario: *${money(o.pay, o.currency)}*\nComisión ganada (ya descontada): *${money(o.fee, c)}*`;
    return `<details class="op" data-id="${esc(o.id)}"${open.includes(o.id) ? ' open' : ''}><summary><div class="op-h"><b>${esc(o.rev)} · ${esc(o.id)}</b>${tag(o.status)}</div><div class="pay">${esc(money(o.pay, o.currency))}</div><small>${esc(fdate(o.date))} · ${esc(o.route)} · comisión ${esc(money(o.fee, c))}</small>${o.over ? '<div class="warn">⚠ Margen sobre el tope actual</div>' : ''}${o.mismatch ? '<div class="warn">⚠ Los montos no cuadran con la fórmula</div>' : ''}</summary>
<table class="ficha">${row('Cliente', o.client)}${row('Monto cotizado al cliente', money(o.amount, c))}${row('Tasa base', rateNum(o.base))}${row('Tasa del revendedor', rateNum(o.applied))}${row('Margen aplicado', o.margin + '%')}${row('El revendedor te envía', money(o.send, c))}${row('Pagar al destinatario', money(o.pay, o.currency))}${row('Comisión ganada (ya descontada)', money(o.fee, c) + ' ≈ ' + money(o.profit, o.currency))}${row('Tu ganancia estimada (' + o.minePct + '%)', money(o.mine, c))}${row('Ref. cliente', o.payRef || '—')}${row('Ref. de pago', o.paidRef || '—')}</table>${recBlock(o.id, o.recipient)}${proofBlock(o, true)}<a class="btn ghost small full" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(wa)}">Enviar resumen por WhatsApp</a></details>`;
  }).join('') || '<div class="empty">Sin operaciones con esos filtros.</div>';
  const names = {}; d.resellers.forEach(x => { names[x.id] = x.name; });
  $('ctlLog').innerHTML = (d.audit || []).filter(a => (!id || a.actor === id || a.detail.includes(id)) && inDate(a.date)).slice(0, 80).map(a => `<div class="op"><div class="op-h"><b>${esc(a.action.replace(/_/g, ' '))}</b><small>${esc(fdate(a.date))}</small></div><small>${esc(names[a.actor] || a.actor)} ${esc(a.detail)}</small></div>`).join('') || '<div class="empty">Sin registros.</div>';
}
function opCard(o, admin, hist) {
  const meta = admin ? '' : `<div class="meta"><span>Cliente pagó <b>${esc(money(o.amount, o.route.split('-')[0]))}</b></span><span>Tasa <b>${esc(rateNum(o.applied))}</b></span><span>Margen <b>${esc(o.margin)}%</b></span></div>`;
  return `<div class="op"><div class="op-h"><b>${esc(o.id)}${admin ? ' · ' + esc(o.rev) : ''}</b>${tag(o.status)}</div><small>${esc(fdate(o.date))} · ${esc(o.route)} · ${esc(o.client)}</small><div class="pay">${esc(money(o.pay, o.currency))}</div>${meta}${admin ? detCtl(o) : ''}${sendBlock(o, admin)}${o.status === 'PAGADA' && o.paidRef ? '<div class="meta"><span>Ref. de pago <b>' + esc(o.paidRef) + '</b></span></div>' : ''}${proofBlock(o, admin)}${admin && o.status === 'PAGADA' && !hist ? '<div class="acts"><button class="btn ghost small full" data-hide="' + esc(o.id) + '">Mandar al historial</button></div>' : ''}${hist && o.until ? '<small class="fine" style="display:block;margin:8px 0 0">Sale de la app el ' + esc(fdate(o.until)) + '</small>' : ''}</div>`;
}
function renderOps() {
  const k = mkey(new Date()), st = monthStats(S.me.ops, k), n = st.paid + st.pending;
  $('opSum').innerHTML = `<h3 class="sec in">Liquidación de ${esc(monthName(k))}</h3><div class="settle-grid"><div><small>Cobrado a clientes</small><strong>${esc(sumLine(st.vol))}</strong></div><div class="com"><small>Tu comisión</small><strong>${esc(sumLine(st.com))}</strong></div></div><div class="settle-box"><small>Enviado al mayorista (${pl(n, 'operación', 'operaciones')})</small><strong>${esc(sumLine(st.send))}</strong>${Object.keys(st.sendPend).length ? '<p>De esto, <b>' + esc(sumLine(st.sendPend)) + '</b> corresponde a operaciones aún pendientes de pago.</p>' : ''}</div>`;
  const all = S.me.ops, list = S.filter === 'all' ? all : all.filter(o => o.status === S.filter);
  $('opList').innerHTML = list.length ? list.map(o => opCard(o, false)).join('') : '<div class="empty">No hay operaciones aquí todavía.</div>';
  const p = all.filter(o => o.status === 'PENDIENTE').length; const dot = $('opsDot'); dot.textContent = p; dot.classList.toggle('hidden', !p);
}

/* ---------- cuentas del mayorista (las ve el revendedor; las edita el administrador) ---------- */
const accLines = a => String(a.data || '').split('\n').map(x => x.trim()).filter(Boolean);
const accById = id => ((S.me && S.me.accounts) || []).concat((S.adm && S.adm.accounts) || []).find(x => x.id === id);
function accCard(a, admin) {
  const ls = accLines(a);
  return `<div class="op"><div class="op-h"><b>${esc(a.currency)} · ${esc(a.method)}</b>${admin ? (a.active ? '<span class="tag PAGADA">Activa</span>' : '<span class="tag off">Oculta</span>') : ''}</div>${a.holder ? '<small>Titular: ' + esc(a.holder) + '</small>' : ''}<div class="rec2">${ls.map((l, i) => `<div class="fl one"><b>${esc(l)}</b><button class="btn ghost small" data-cpa="${esc(a.id)}:${i}">Copiar</button></div>`).join('')}</div>${a.note ? '<small>' + esc(a.note) + '</small>' : ''}<div class="acts">${admin ? `<button class="btn ghost small" data-acte="${esc(a.id)}">Editar</button><button class="btn danger small" data-actd="${esc(a.id)}">Borrar</button>` : `<button class="btn ghost small full" data-cpaall="${esc(a.id)}">Copiar todo</button>`}</div></div>`;
}
function renderAccounts() {
  const l = S.me.accounts || [];
  $('accList').innerHTML = l.length ? l.map(x => accCard(x, false)).join('') : '<div class="empty">Todavía no hay cuentas cargadas. Escribe a bridigistore.</div>';
}
function renderQAcc(r) { // en el cotizador: cuentas del mayorista en la moneda que el revendedor debe enviar
  const l = ((S.me && S.me.accounts) || []).filter(x => x.currency === r.from), box = $('qAcc');
  const html = l.length ? `<h3 class="sec in">Cuentas del mayorista · ${esc(r.from)}</h3><div class="stack">${l.map(x => accCard(x, false)).join('')}</div>` : '';
  if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
  box.classList.toggle('hidden', !l.length);
}
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return; const D = t.dataset;
  if (D.cpa) { const k = D.cpa.lastIndexOf(':'), x = accById(D.cpa.slice(0, k)); if (x) copy(accLines(x)[+D.cpa.slice(k + 1)], 'Copiado'); }
  else if (D.cpaall) { const x = accById(D.cpaall); if (x) copy([x.currency + ' · ' + x.method, x.holder ? 'Titular: ' + x.holder : ''].concat(accLines(x)).filter(Boolean).join('\n'), 'Cuenta copiada'); }
});


/* ============================================================
   AVISOS (campanita) Y COMPROBANTES
   ============================================================ */
const NOTE_ICON = { OPERACION: '💸', COMPROBANTE: '🧾', TASA: '📈', RUTA: '🆕', PAGADA: '✅' };
const notesOf = () => ((S.role === 'adm' ? S.adm : S.me) || {}).notices || [];
const seenKey = () => 'seen_' + (S.role === 'adm' ? 'adm' : (S.me && S.me.user.id));
function renderBell() {
  const dot = $(S.role === 'adm' ? 'admBellDot' : 'revBellDot'); if (!dot) return;
  const list = notesOf(); let seen = lsGet(seenKey(), null);
  if (seen === null) { seen = list.length ? new Date(list[0].date).getTime() : Date.now(); lsSet(seenKey(), seen); } // primera vez en este teléfono: lo anterior no cuenta como nuevo
  const n = list.filter(x => new Date(x.date).getTime() > Number(seen)).length;
  dot.textContent = n > 9 ? '9+' : n; dot.classList.toggle('hidden', !n);
}
function noticesCheck() {
  const list = notesOf();
  if (S.knownNotices) {
    const fresh = list.filter(n => !S.knownNotices.includes(n.id) && (S.role === 'adm' ? n.type === 'COMPROBANTE' : n.type !== 'PAGADA')); // lo demás ya tiene su propio aviso
    if (fresh.length) { toast('🔔 ' + fresh[0].title + (fresh.length > 1 ? ' (+' + (fresh.length - 1) + ')' : '')); beep(); }
  }
  S.knownNotices = list.map(n => n.id); renderBell();
}
function openBell() {
  const list = notesOf();
  openSheet(`<h2>Avisos</h2>${list.length ? '<div class="notes">' + list.map(n => `<button type="button" class="note" data-nv="${esc(n.type)}"><span class="ni">${NOTE_ICON[n.type] || '🔔'}</span><span><b>${esc(n.title)}</b><small>${esc(n.text)}</small><small>${esc(ago(n.date))}</small></span></button>`).join('') + '</div>' : '<div class="empty">Todavía no hay avisos.</div>'}<button class="btn ghost block" id="bellOk">Cerrar</button>`, () => { $('bellOk').onclick = closeSheet; });
  if (list.length) { lsSet(seenKey(), new Date(list[0].date).getTime()); renderBell(); }
}
$('revBell').onclick = openBell; $('admBell').onclick = openBell;
document.addEventListener('click', e => {
  const t = e.target.closest('[data-nv]'); if (!t) return; const ty = t.dataset.nv; closeSheet();
  go(S.role === 'adm' ? 'aPay' : (ty === 'TASA' || ty === 'RUTA') ? 'rHome' : 'rOps');
});

/* ---------- comprobantes de pago (imagen guardada en Drive; se piden con sesión) ---------- */
function readProof(file) { // reduce la foto para que suba rápido
  return new Promise((ok, no) => {
    const fr = new FileReader();
    fr.onerror = () => no(new Error('No se pudo leer la imagen'));
    fr.onload = () => { const im = new Image(); im.onerror = () => no(new Error('Esa imagen no se puede usar')); im.onload = () => {
      const s = Math.min(1, 1400 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * s)); c.height = Math.max(1, Math.round(im.height * s));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      let d = c.toDataURL('image/jpeg', .8); if (d.length > 3000000) d = c.toDataURL('image/jpeg', .55); ok(d); }; im.src = fr.result; };
    fr.readAsDataURL(file);
  });
}
let proofId = null; const proofIn = document.createElement('input'); proofIn.type = 'file'; proofIn.accept = 'image/*'; proofIn.className = 'hidden'; document.body.appendChild(proofIn);
proofIn.onchange = async () => {
  const f = proofIn.files && proofIn.files[0], id = proofId; proofIn.value = ''; if (!f || !id) return;
  try { toast('Subiendo comprobante…'); const data = await readProof(f); await api(S.role === 'adm' ? 'adminUploadProof' : 'uploadProof', { id, data }, 90000); toast('✅ Comprobante subido'); await (S.role === 'adm' ? loadAdm() : loadMe()); } catch (e) { fail(e); }
};
const pickProof = id => { proofId = id; proofIn.click(); };
async function viewProof(id, which) {
  try {
    toast('Abriendo comprobante…');
    const j = await api(S.role === 'adm' ? 'adminGetProof' : 'getProof', { id, which }, 60000);
    if (!/^data:image\//.test(j.dataUrl || '')) throw new Error('No se pudo abrir el comprobante');
    openSheet(`<h2>${which === 'adm' ? 'Comprobante del mayorista' : 'Comprobante del revendedor'}</h2><p class="muted">${esc(id)}</p><img class="proof-img" src="${j.dataUrl}" alt="Comprobante"><div class="row2"><button class="btn ghost" id="pvDl">Descargar</button><button class="btn primary" id="pvSh">Compartir</button></div><button class="btn ghost block" id="pvNo">Cerrar</button>`, () => {
      $('pvNo').onclick = closeSheet;
      const mk = async () => { const b = await (await fetch(j.dataUrl)).blob(); return new File([b], 'comprobante-' + id + '.jpg', { type: b.type || 'image/jpeg' }); };
      $('pvDl').onclick = async () => { const f = await mk(), a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); };
      $('pvSh').onclick = async () => { try { const f = await mk(); if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], text: 'Comprobante ' + id }); else $('pvDl').click(); } catch (e) { if (e && e.name !== 'AbortError') toast('No se pudo compartir', true); } };
    });
  } catch (e) { fail(e); }
}
function proofBlock(o, admin) {
  const my = admin ? o.proofAdm : o.proofRev, other = admin ? o.proofRev : o.proofAdm, myWho = admin ? 'adm' : 'rev', otWho = admin ? 'rev' : 'adm';
  const myLbl = admin ? 'Tu comprobante de pago al destinatario' : 'Tu comprobante de pago al mayorista', otLbl = admin ? 'Comprobante del revendedor' : 'Comprobante del mayorista (para tu cliente)';
  return `<div class="proofs"><div class="pf"><span>${myLbl}${my ? ' <i class="ok">✓</i>' : ''}</span><div class="pfb">${my ? `<button class="btn ghost small" data-pv="${esc(o.id)}:${myWho}">Ver</button>` : ''}<button class="btn ghost small" data-pu="${esc(o.id)}">${my ? 'Cambiar' : 'Subir'}</button></div></div><div class="pf"><span>${otLbl}${other ? ' <i class="ok">✓</i>' : ''}</span><div class="pfb">${other ? `<button class="btn ghost small" data-pv="${esc(o.id)}:${otWho}">Ver</button>` : '<small>Aún no hay</small>'}</div></div></div>`;
}
async function hideOps(ids, clear) {
  try { const j = await api('adminHideOps', clear ? { clearHist: true } : ids ? { ids } : { all: true }); toast(j.hidden ? (clear ? 'Historial vaciado' : 'Enviadas al historial: ' + j.hidden) : (clear ? 'El historial ya estaba vacío' : 'No había pagadas para enviar')); await loadAdm(); } catch (e) { fail(e); }
}
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t || !S.token) return; const D = t.dataset;
  if (D.vf) busy(t, async () => { try { await api('adminVerifyOp', { id: D.vf }); toast('Verificada: ya está por pagar'); await loadAdm(); } catch (err) { fail(err); } });
  else if (D.pu) pickProof(D.pu);
  else if (D.pv) { const k = D.pv.lastIndexOf(':'); viewProof(D.pv.slice(0, k), D.pv.slice(k + 1)); }
  else if (D.hide && S.role === 'adm') hideOps([D.hide]);
});
$('aHistClear').onclick = () => openSheet(`<h2>Vaciar historial</h2><p class="muted">Se quitan de la app las operaciones del historial. Siguen guardadas en Google Sheets.</p><div class="row2"><button class="btn ghost" id="hxNo">Cancelar</button><button class="btn danger" id="hxYes">Vaciar</button></div>`, () => { $('hxNo').onclick = closeSheet; $('hxYes').onclick = () => busy($('hxYes'), async () => { closeSheet(); await hideOps(null, true); }); });
$('aClean').onclick = () => {
  if (!((S.adm && S.adm.recent) || []).some(o => o.status === 'PAGADA')) return toast('No hay operaciones pagadas en la lista');
  openSheet(`<h2>Limpiar pagadas</h2><p class="muted">Todas las operaciones pagadas pasan al Historial y aquí quedan solo las pendientes. En el Historial se conservan 3 días y luego salen de la app. En Google Sheets siguen guardadas y la Caja, los cierres y los bonos no cambian.</p><div class="row2"><button class="btn ghost" id="hcNo">Cancelar</button><button class="btn danger" id="hcYes">Limpiar pagadas</button></div>`, () => {
    $('hcNo').onclick = closeSheet; $('hcYes').onclick = () => busy($('hcYes'), async () => { closeSheet(); await hideOps(); });
  });
};

/* ============================================================
   ADMINISTRADOR
   ============================================================ */
function enterAdm() { $('vLogin').classList.add('hidden'); $('vAdm').classList.remove('hidden'); go('aPay'); loadAdm().catch(fail); startPolling(loadAdm, 20000); }
async function loadAdm() {
  const d = await api('adminDashboard'); const sig = JSON.stringify(d); if (S.adm && sig === S.sigAdm) return; S.sigAdm = sig; const ids = d.pending.map(o => o.id);
  if (S.knownPending && ids.some(i => !S.knownPending.includes(i))) { toast('🔔 Nueva operación por pagar'); beep(); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
  S.knownPending = ids; S.adm = d; document.title = (ids.length ? '(' + ids.length + ') ' : '') + 'bridigistore · Remesas'; renderAdm(); noticesCheck();
  if (!S.bonusAt) loadBonus().then(() => { if (S.adm && S.token) { renderAdm(); if (!$('aBonus').classList.contains('hidden')) renderBonusAdmin(false); } });
}
const sumObj = (o, empty) => { const e = Object.entries(o || {}).filter(([, v]) => v); return e.length ? e.map(([c, v]) => money(v, c)).join('<br>') : (empty || '0,00'); };
function renderAdm() {
  const d = S.adm, t = d.totals, recv = {};
  d.pending.forEach(o => { const c = String(o.route).split('-')[0]; recv[c] = r2((recv[c] || 0) + Number(o.send)); });
  $('aSum').innerHTML = `<div class="hl"><small>Verificado por pagar</small><strong>${sumObj(t.porPagar)}</strong></div><div><small>Operaciones pendientes</small><strong>${t.opsPendientes}</strong></div><div><small>Pagado hoy</small><strong>${sumObj(t.pagadoHoy)}</strong></div><div class="wide"><small>Por recibir de revendedores (operaciones pendientes)</small><strong>${esc(sumLine(recv))}</strong></div>`;
  $('aCount').textContent = t.opsPendientes || '';
  [['aPayDot', t.opsPendientes]].forEach(([i, n]) => { $(i).textContent = n; $(i).classList.toggle('hidden', !n); });
  $('aPending').innerHTML = d.pending.length ? d.pending.slice().sort((x, y) => !!y.verified - !!x.verified).map(o => `<div class="op">${o.verified ? '<span class="tag PAGADA">✔ Verificada · por pagar</span>' : '<span class="tag PENDIENTE">Por verificar</span>'}<div class="op-h"><b>${esc(o.id)} · ${esc(o.rev)}</b><small>${esc(ago(o.date))}</small></div><small>${esc(o.route)} · Cliente: ${esc(o.client)}${o.payRef ? ' · Ref. cliente: ' + esc(o.payRef) : ''}</small><div class="pay">PAGAR ${esc(money(o.pay, o.currency))}</div>${detCtl(o)}${sendBlock(o, true)}${recBlock(o.id, o.recipient)}${proofBlock(o, true)}<div class="acts"><button class="btn ghost small" data-cpd="${esc(o.id)}">Copiar todo</button><button class="btn ghost small" data-cpm="${esc(o.id)}">Copiar monto</button>${o.verified ? `<button class="btn primary small" data-pay="${esc(o.id)}">Marcar pagada</button>` : `<button class="btn primary small" data-vf="${esc(o.id)}">✔ Verificar recibido</button>`}</div></div>`).join('') : '<div class="empty">🎉 No hay nada por pagar.</div>';
  $('aRecent').innerHTML = d.recent.length ? d.recent.map(o => opCard(o, true)).join('') : '<div class="empty">Aún no hay operaciones cerradas.</div>';
  const hs = d.history || []; $('aHistN').textContent = hs.length ? '(' + hs.length + ')' : '';
  $('aHistList').innerHTML = hs.length ? hs.map(o => opCard(o, true, true)).join('') : '<div class="empty">El historial está vacío.</div>';
  $('aHistClear').classList.toggle('hidden', !hs.length);
  $('aAccList').innerHTML = d.accounts.length ? d.accounts.map(x => accCard(x, true)).join('') : '<div class="empty">Agrega las cuentas del mayorista (Pix, Zelle, transferencia…).</div>';
  $('aRevList').innerHTML = d.resellers.length ? d.resellers.map(r => `<div class="op"><div class="op-h"><b>${esc(r.name)}</b>${!r.active ? '<span class="tag off">Suspendido</span>' : r.expired ? '<span class="tag vencido">Vencido</span>' : '<span class="tag PAGADA">Activo</span>'}</div><small>${esc(r.id)} · ${esc(r.whatsapp || 'sin WhatsApp')} · vence ${esc(r.expiry || 'nunca')}</small><div class="meta">${monthCell(r)}${r.maxMargin != null ? '<span>Comisión máx. <b>' + esc(pctTxt(r.maxMargin)) + '</b></span>' : ''}</div><div class="acts"><button class="btn ghost small" data-editrev="${esc(r.id)}">Editar / renovar</button></div></div>`).join('') : '<div class="empty">Crea tu primer revendedor.</div>';
  renderRates(d.rates);
  renderCtl();
}
['ctlRev', 'ctlSt', 'ctlFrom', 'ctlTo'].forEach(i => { $(i).onchange = () => S.adm && renderCtl(); });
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
    return `<div class="op"><div class="op-h"><b>${i + 1}. ${esc(r.name)}</b><span class="tag ${ts.reached ? 'PAGADA' : 'off'}">${pl(n, 'operación', 'operaciones')}</span></div>${bar}<small>${esc(line)}</small>${ts.reached ? '<small>Bono ganado: <b>' + esc(money(ts.reached.bonus, bonusCur())) + '</b> (se paga aparte, no pasa por saldo)</small>' : ''}</div>`;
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
/* ---------- caja del día (administrador) ---------- */
const dayLong = d => { const s = new Date(d + 'T12:00:00').toLocaleDateString('es-VE', { weekday: 'long', day: 'numeric', month: 'long' }); return s.charAt(0).toUpperCase() + s.slice(1); };
const dayShort = d => new Date(d + 'T12:00:00').toLocaleDateString('es-VE', { weekday: 'short', day: 'numeric', month: 'short' });
const hhmm = d => new Date(d).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });
const pctTxt = n => String(Math.round(Number(n) * 100) / 100).replace('.', ',') + '%';
async function loadCaja(date) {
  const d = await api('adminCaja', date ? { date } : {});
  S.caja = d; S.cajaDate = d.date; renderCaja();
}
const cjIn = () => { const o = {}; let ok = true; document.querySelectorAll('[data-cjr]').forEach(i => { const p = parseNum(i.value); if (!(p >= 0 && p <= 100)) ok = false; o[i.dataset.cjr] = p >= 0 && p <= 100 ? p : 0; }); return { o, ok }; };
function cjTotals(pcts) { // por moneda de origen: lo que te envían, bruto estimado, costos y neto
  const vol = {}, est = {}, cost = {}, net = {};
  S.caja.routes.forEach(r => { const c = r.from, g = r.vol * (pcts[r.route] || 0) / 100; vol[c] = r2((vol[c] || 0) + r.vol); est[c] = r2((est[c] || 0) + g); cost[c] = r2((cost[c] || 0) + r.cost); net[c] = r2((net[c] || 0) + g - r.cost); });
  return { vol, est, cost, net };
}
const neg = o => Object.values(o).some(v => v < 0);
function renderCaja() {
  const d = S.caja, ops = d.routes.reduce((n, r) => n + r.ops, 0), paid = d.routes.reduce((n, r) => n + r.paid, 0), pend = ops - paid;
  const changed = d.closed && (d.closed.ops !== ops || d.closed.paid !== paid);
  const pcts = {}; d.routes.forEach(r => { pcts[r.route] = r.pct; });
  const t = cjTotals(pcts);
  let h = `<div class="op-h" style="margin:0 2px 10px"><b style="font-size:16px">${esc(dayLong(d.date))}${d.date === d.today ? ' · hoy' : ''}</b>${d.closed ? '<span class="tag PAGADA">Caja cerrada</span>' : '<span class="tag PENDIENTE">Sin cerrar</span>'}</div>`;
  if (changed) h += '<div class="cj-warn">Hubo cambios desde que cerraste este día (se pagaron o registraron operaciones). Vuelve a cerrar para actualizar el cierre.</div>';
  if (d.closed) h += `<small class="muted" style="display:block;margin:0 2px 10px">Cerrada ${esc(fdate(d.closed.at))}${d.closed.note ? ' · ' + esc(d.closed.note) : ''}</small>`;
  h += `<div class="sum"><div class="hl"><small>Neto estimado (tu % menos costos)</small><strong id="cjHl">${esc(sumLine(t.net))}</strong></div><div><small>Bruto estimado</small><strong id="cjGross">${esc(sumLine(t.est))}</strong></div><div><small>Costos por operación</small><strong id="cjCost">${esc(sumLine(t.cost))}</strong></div><div><small>Operaciones</small><strong>${ops}</strong></div><div><small>Pagadas / pendientes</small><strong>${paid} / ${pend}</strong></div><div class="wide"><small>Revendedores te envían</small><strong>${esc(sumLine(t.vol))}</strong></div></div>`;
  h += `<div class="card" style="margin-top:12px"><div class="cj-pct"><div><label for="cjAll">% con el que trabajaste (para todas las rutas)</label><input id="cjAll" inputmode="decimal" value="${esc(String(d.pct).replace('.', ','))}" placeholder="2"></div><div class="chips" style="padding:0 0 3px">${[1, 2, 3].map(x => `<button type="button" data-cjp="${x}">${x}%</button>`).join('')}</div></div><p class="fine" style="margin:8px 2px 0">Bruto = lo que te envían × el % de cada ruta. Neto = bruto − costos. Puedes cambiar el % de una ruta en su tarjeta y el costo de cada transacción abajo. Es un cálculo aproximado.</p></div>`;
  h += `<h3 class="sec">Por ruta</h3><div class="stack">` + (d.routes.length ? d.routes.map(r => `<div class="op cj-route"><div class="op-h"><b class="rt">${esc(r.from)} → ${esc(r.to)}</b><small>${pl(r.ops, 'operación', 'operaciones')}</small></div><div class="cj-pct" style="margin:6px 0"><div><label for="cjr_${esc(r.route)}">% de esta ruta</label><input id="cjr_${esc(r.route)}" data-cjr="${esc(r.route)}" inputmode="decimal" value="${esc(String(r.pct).replace('.', ','))}"></div></div><div class="meta"><span>Te envían <b>${esc(money(r.vol, r.from))}</b></span><span>Pagas <b>${esc(money(r.pay, r.to))}</b></span><span>Costos <b>${esc(money(r.cost, r.from))}</b></span><span>Bruto <b data-est="${esc(r.route)}">${esc(money(r.vol * r.pct / 100, r.from))}</b></span><span>Neto <b data-net="${esc(r.route)}">${esc(money(r.vol * r.pct / 100 - r.cost, r.from))}</b></span></div>${r.breakEven ? `<p class="cj-tip">Para no perder en esta ruta, trabaja al menos al <b>${esc(pctTxt(r.breakEven))}</b>.</p>` : ''}</div>`).join('') : '<div class="empty">No hay operaciones este día.</div>') + '</div>';
  h += `<h3 class="sec">Transacciones <span class="count">${d.ops.length || ''}</span></h3>` + (d.ops.length ? '<div class="cj-tx">' + d.ops.map(o => { const c = o.route.split('-')[0]; return `<div class="cj-row"><div><b>${esc(o.id)}</b> · ${esc(o.route)}<br><small>${esc(hhmm(o.date))} · ${esc(o.rev)} · ${esc(STATUS[o.status] || o.status)}</small></div><div class="pc">${esc(money(o.send, c))}<br><small style="font-weight:500">costo ${esc(money(o.cost, c))}${o.costCustom ? ' ✎' : ''}</small><br><button class="btn ghost small" data-cjcost="${esc(o.id)}">Editar costo</button></div></div>`; }).join('') + '</div>' : '<div class="empty">Sin transacciones.</div>');
  h += `<button class="btn primary block" id="cjClose" ${d.routes.length ? '' : 'disabled'}>${d.closed ? 'Volver a cerrar este día' : (d.date === d.today ? 'Cerrar caja de hoy' : 'Cerrar este día')}</button>`;
  $('cjBody').innerHTML = h;
  if (neg(t.net)) $('cjHl').classList.add('cj-neg');
  $('cjHist').innerHTML = d.history.map(x => `<div class="op"><div class="op-h"><b>${esc(dayShort(x.date))}${x.date === d.today ? ' · hoy' : ''}</b>${x.closed ? '<span class="tag PAGADA">Cerrada</span>' : x.ops ? '<span class="tag PENDIENTE">Sin cerrar</span>' : '<span class="tag off">Sin operaciones</span>'}</div>${x.ops ? `<div class="meta"><span>Operaciones <b>${x.ops}</b></span><span>% <b>${x.pct == null ? 'varios' : esc(pctTxt(x.pct))}</b></span><span>Te enviaron <b>${esc(sumLine(x.vol))}</b></span><span>Neto est. <b>${esc(sumLine(x.net || x.est))}</b></span></div>` : ''}<div class="acts"><button class="btn ghost small full" data-cjday="${esc(x.date)}">${x.date === d.date ? 'Viendo este día' : 'Ver este día'}</button></div></div>`).join('');
}
function cjCalc() { // actualiza los estimados al escribir un %
  const { o: pcts, ok } = cjIn(), t = cjTotals(pcts);
  $('cjHl').textContent = ok ? sumLine(t.net) : '—'; $('cjGross').textContent = ok ? sumLine(t.est) : '—';
  $('cjHl').classList.toggle('cj-neg', ok && neg(t.net));
  S.caja.routes.forEach(r => {
    const e = document.querySelector('[data-est="' + r.route + '"]'), n = document.querySelector('[data-net="' + r.route + '"]'), p = pcts[r.route] || 0;
    if (e) e.textContent = ok ? money(r.vol * p / 100, r.from) : '—';
    if (n) { n.textContent = ok ? money(r.vol * p / 100 - r.cost, r.from) : '—'; n.classList.toggle('cj-neg', ok && r.vol * p / 100 - r.cost < 0); }
  });
  const b = $('cjClose'); if (b) b.disabled = !ok || !S.caja.routes.length;
}
function cjSetAll(v) { document.querySelectorAll('[data-cjr]').forEach(i => { i.value = v; }); cjCalc(); }
document.addEventListener('input', e => {
  if (e.target.id === 'cjAll') { const p = parseNum(e.target.value); if (p >= 0 && p <= 100) cjSetAll(e.target.value); else cjCalc(); }
  else if (e.target.dataset && e.target.dataset.cjr) cjCalc();
});
document.addEventListener('click', e => {
  if (S.role !== 'adm') return; const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.cjp) { $('cjAll').value = t.dataset.cjp; cjSetAll(t.dataset.cjp); }
  else if (t.dataset.cjday) loadCaja(t.dataset.cjday).then(() => window.scrollTo(0, 0)).catch(fail);
  else if (t.dataset.cjcost) cjCostForm(S.caja.ops.find(o => o.id === t.dataset.cjcost));
  else if (t.id === 'cjClose') {
    const { o: pcts, ok } = cjIn(); if (!ok) return toast('Escribe un % entre 0 y 100 en cada ruta', true);
    const d = S.caja, date = d.date, tt = cjTotals(pcts), pend = d.routes.reduce((n, r) => n + r.pending, 0), general = parseNum($('cjAll').value);
    confirmAct(d.closed ? 'Volver a cerrar el día' : 'Cerrar caja', dayLong(date) + ' · Neto estimado: ' + sumLine(tt.net) + (pend ? '. Hay ' + pl(pend, 'operación pendiente', 'operaciones pendientes') + ' que se cuentan igual.' : '') + (d.closed ? ' Reemplaza el cierre anterior.' : ''), 'Nota (opcional)', 'Cerrar', async note => { await api('adminCloseDay', { date, pct: general >= 0 && general <= 100 ? general : 0, pcts, note }); await loadCaja(date); });
  }
});
function cjCostForm(o) { // el administrador corrige el costo real de una transacción
  if (!o) return; const c = o.route.split('-')[0];
  openSheet(`<h2>Costo de ${esc(o.id)}</h2><p class="muted">${esc(o.route)} · te envían ${esc(money(o.send, c))}. Escribe lo que realmente te costó esta operación (comisión del banco, red…) en ${esc(c)}.</p><label for="ccVal">Costo real (${esc(c)})</label><input id="ccVal" inputmode="decimal" value="${esc(String(o.cost).replace('.', ','))}"><div class="row2"><button class="btn ghost" id="ccRuta">Usar el de la ruta</button><button class="btn primary" id="ccOk">Guardar</button></div><button class="btn ghost block" id="ccNo" style="margin-top:8px">Cancelar</button>`, () => {
    const save = v => async () => { try { await api('adminSetOpCost', { id: o.id, cost: v() }); closeSheet(); toast('Costo guardado'); await loadCaja(S.cajaDate); } catch (e) { fail(e); } };
    $('ccNo').onclick = closeSheet;
    $('ccOk').onclick = () => { const v = parseNum($('ccVal').value); if (!(v >= 0)) return toast('Escribe un costo de 0 o más', true); busy($('ccOk'), save(() => v)); };
    $('ccRuta').onclick = () => busy($('ccRuta'), save(() => ''));
  });
}
/* datos del destinatario en el panel del administrador: un botón "Copiar" por dato */
const REC_LABELS = ['Banco', 'Teléfono', 'Cédula', 'Cuenta', 'Titular', 'Tipo de clave', 'Clave Pix'];
function parseRec(text) {
  const parts = String(text || '').split(' | ').map(s => s.trim()).filter(Boolean), fields = []; let title = '';
  parts.forEach((p, i) => { const k = p.indexOf(': '), l = k > 0 ? p.slice(0, k) : ''; if (REC_LABELS.includes(l)) fields.push({ l, v: p.slice(k + 2) }); else if (i === 0 && parts.length > 1 && !/\d/.test(p) && p === p.toUpperCase()) title = p; else fields.push({ l: '', v: p }); });
  return { title, fields, ok: fields.some(f => f.l) };
}
const recText = t => String(t || '').split(' | ').join('\n');
function copyVal(f, fs) {
  const d = s => s.replace(/\D/g, '');
  if (f.l === 'Banco') { const m = f.v.match(/^\d{4}/); return m ? m[0] : f.v; }
  if (f.l === 'Teléfono' || f.l === 'Cuenta' || f.l === 'Cédula') return d(f.v);
  if (f.l === 'Clave Pix') { const t = (fs.find(x => x.l === 'Tipo de clave') || {}).v; return t === 'CPF' || t === 'CNPJ' ? d(f.v) : f.v; }
  return f.v;
}
function recBlock(id, text) {
  const p = parseRec(text); if (!p.ok) return `<div class="rec">${esc(text)}</div>`;
  return '<div class="rec2">' + (p.title ? `<b class="rt">${esc(p.title)}</b>` : '') + p.fields.map((f, i) => f.l ? `<div class="fl"><span>${esc(f.l)}</span><b>${esc(f.v)}</b><button class="btn ghost small" data-cpf="${esc(id)}:${i}">Copiar</button></div>` : `<div class="fl"><b>${esc(f.v)}</b></div>`).join('') + '</div>';
}
const pendOp = id => S.adm.pending.find(o => o.id === id);
const plain = n => Number(n).toFixed(2).replace('.', ',');
document.addEventListener('click', e => {
  if (S.role !== 'adm') return; const t = e.target.closest('button'); if (!t) return; const D = t.dataset;
  if (D.cpd) copy(recText(pendOp(D.cpd).recipient), 'Datos copiados');
  else if (D.cpf) { const k = D.cpf.lastIndexOf(':'), o = pendOp(D.cpf.slice(0, k)), fs = parseRec(o.recipient).fields, f = fs[+D.cpf.slice(k + 1)]; copy(copyVal(f, fs), f.l + ' copiado'); }
  else if (D.cpm) copy(plain(pendOp(D.cpm).pay), 'Monto copiado');
  else if (D.pay) confirmAct('Marcar como pagada', 'Confirma que ya pagaste ' + money(pendOp(D.pay).pay, pendOp(D.pay).currency) + ' al destinatario.', 'Referencia del pago (opcional)', 'Sí, ya pagué', ref => api('adminPayOp', { id: D.pay, ref }));
  else if (D.editrev) revForm(S.adm.resellers.find(r => r.id === D.editrev));
  else if (D.editrate) rateForm(S.adm.rates.find(r => r.id === D.editrate));
  else if (D.mkinv) { const r = S.adm.rates.find(x => x.id === D.mkinv); if (r) rateForm(null, invPre(r)); }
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
  openSheet(`<h2>${r ? 'Editar revendedor' : 'Nuevo revendedor'}</h2><label for="rfName">Nombre</label><input id="rfName" maxlength="60" value="${esc(r ? r.name : '')}"><label for="rfWa">WhatsApp (con código de país)</label><input id="rfWa" inputmode="tel" placeholder="584121234567" value="${esc(r ? r.whatsapp : '')}"><label for="rfExp">Licencia vence</label><div class="two"><input id="rfExp" type="date" value="${esc(r ? r.expiry : today(30))}"><button class="btn ghost" id="rfPlus" type="button">+30 días</button></div><label for="rfMax">Comisión máxima de este revendedor (%) <small class="muted">(vacío = la de cada ruta)</small></label><input id="rfMax" inputmode="decimal" placeholder="Ej. 3" value="${r && r.maxMargin != null ? esc(String(r.maxMargin).replace('.', ',')) : ''}"><label class="switch"><span>Activo</span><input type="checkbox" id="rfAct" ${!r || r.active ? 'checked' : ''}></label>${r ? '<label class="switch"><span>Generar licencia nueva (la anterior deja de servir)</span><input type="checkbox" id="rfReg"></label>' : ''}<div class="row2"><button class="btn ghost" id="rfNo">Cancelar</button><button class="btn primary" id="rfOk">Guardar</button></div>`, () => {
    $('rfNo').onclick = closeSheet;
    $('rfPlus').onclick = () => { const cur = $('rfExp').value; const base = cur && cur > today() ? new Date(cur + 'T12:00:00') : new Date(); base.setDate(base.getDate() + 30); $('rfExp').value = base.toLocaleDateString('en-CA'); $('rfAct').checked = true; };
    $('rfOk').onclick = () => busy($('rfOk'), async () => {
      try { const j = await api('adminSaveReseller', { reseller: { id: r && r.id, name: $('rfName').value, whatsapp: $('rfWa').value, expiry: $('rfExp').value, maxMargin: $('rfMax').value.trim() === '' ? '' : parseNum($('rfMax').value), active: $('rfAct').checked, regenerate: $('rfReg') && $('rfReg').checked } }); await loadAdm(); if (j.license) showLicense(j.license, $('rfName').value, $('rfWa').value); else { closeSheet(); toast('Guardado'); } } catch (e) { fail(e); }
    });
  });
}
function showLicense(lic, name, wa) {
  const url = location.href.split('#')[0].replace(/index\.html$/, '');
  const txt = 'Hola ' + name.split(' ')[0] + ', este es tu código de revendedor bridigistore: ' + lic + '\nEntra aquí: ' + url;
  openSheet(`<h2>Código de ${esc(name)}</h2><p class="muted">Cópialo y envíaselo ahora. <b>Por seguridad no se vuelve a mostrar</b>; si se pierde, genera uno nuevo.</p><div class="lic-box">${esc(lic)}</div><button class="btn primary block" id="lcCopy">Copiar código</button>${wa ? '<a class="btn lime block" target="_blank" rel="noopener" href="' + esc(waLink(wa, txt)) + '">Enviar por WhatsApp</a>' : ''}<button class="btn ghost block" id="lcOk">Listo</button>`, () => { $('lcCopy').onclick = () => copy(lic, 'Código copiado'); $('lcOk').onclick = closeSheet; });
}
/* ---------- cuentas del mayorista: formulario (administrador) ---------- */
$('aNewAcc').onclick = () => accForm(null);
document.addEventListener('click', e => {
  if (S.role !== 'adm') return; const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.acte) accForm(accById(t.dataset.acte));
  else if (t.dataset.actd) { const x = accById(t.dataset.actd); confirmAct('Borrar cuenta', 'Se quita ' + x.currency + ' · ' + x.method + ' de la lista de los revendedores. Para solo ocultarla, edítala y desactívala.', 'Escribe BORRAR para confirmar', 'Borrar', async v => { if (String(v).trim().toUpperCase() !== 'BORRAR') throw new Error('Escribe BORRAR para confirmar'); await api('adminDeleteAccount', { id: x.id }); }, true); }
});
function accForm(x) {
  openSheet(`<h2>${x ? 'Editar cuenta' : 'Nueva cuenta del mayorista'}</h2><div class="two"><div><label for="acCur">Moneda que reciben</label><input id="acCur" maxlength="5" placeholder="BRL" autocapitalize="characters" value="${esc(x ? x.currency : '')}"></div><div><label for="acMet">Método</label><input id="acMet" maxlength="30" list="acMets" placeholder="Pix" value="${esc(x ? x.method : '')}"><datalist id="acMets"><option value="Pix"><option value="Zelle"><option value="Transferencia"><option value="Pago móvil"><option value="Cuenta bancaria"><option value="Otro"></datalist></div></div><label for="acHol">Titular</label><input id="acHol" maxlength="80" value="${esc(x ? x.holder : '')}"><label for="acDat">Datos <small class="muted">(un dato por renglón: banco, cuenta, clave, correo…)</small></label><textarea id="acDat" rows="4" maxlength="500" placeholder="Clave Pix: ...&#10;Banco: ...">${esc(x ? x.data : '')}</textarea><label for="acNote">Nota <small class="muted">(opcional)</small></label><input id="acNote" maxlength="150" value="${esc(x ? x.note : '')}"><label class="switch"><span>Visible para revendedores</span><input type="checkbox" id="acAct" ${!x || x.active ? 'checked' : ''}></label><div class="row2"><button class="btn ghost" id="acNo">Cancelar</button><button class="btn primary" id="acOk">Guardar</button></div>`, () => {
    $('acNo').onclick = closeSheet;
    $('acOk').onclick = () => busy($('acOk'), async () => { try { await api('adminSaveAccount', { account: { id: x && x.id, currency: $('acCur').value, method: $('acMet').value, holder: $('acHol').value, data: $('acDat').value, note: $('acNote').value, active: $('acAct').checked } }); closeSheet(); toast('Cuenta guardada'); await loadAdm(); } catch (e) { fail(e); } });
  });
}
/* ---------- tasas del administrador: agrupadas por país de origen, con «inversa» ---------- */
let rateOpen = null; // grupos abiertos (se conserva al refrescar)
const rSuffix = r => String(r.id).split('-').slice(2).join('-');
const findInv = r => ((S.adm && S.adm.rates) || []).find(x => x.id !== r.id && x.from === r.to && x.to === r.from && rSuffix(x) === rSuffix(r));
const invPre = r => ({ from: r.to, to: r.from, originCountry: r.destCountry || r.toName || '', destCountry: r.originCountry || r.fromName || '', op: r.op === 'div' ? 'mul' : 'div', min: 1, maxMargin: r.maxMargin, variant: rSuffix(r), of: label(r) });
function rateCard(r) {
  const inv = findInv(r), sfx = rSuffix(r);
  return `<div class="op"><div class="op-h"><b>→ ${esc(r.toName || r.to)}${sfx ? ' <small>· ' + esc(sfx) + '</small>' : ''} <small>${esc(r.from)} → ${esc(r.to)}</small></b>${r.active ? '<span class="tag PAGADA">Activa</span>' : '<span class="tag off">Inactiva</span>'}</div><div class="pay">${r.base ? esc(rateText(r)) : 'Sin tasa'}</div><div class="meta"><span>Mínimo <b>${esc(money(r.min, r.from))}</b></span><span>Margen máx. <b>${r.maxMargin}%</b></span><span>Costo por op. <b>${esc(pctTxt(r.costPct || 0))} + ${esc(money(r.costFixed || 0, r.from))}</b></span></div><small>Actualizada ${esc(fdate(r.updated))}</small><div class="acts"><button class="btn primary small" data-editrate="${esc(r.id)}">Cambiar tasa base</button>${inv ? `<button class="btn inv ok small" data-editrate="${esc(inv.id)}" title="Abrir la ruta inversa">✓ Inversa ${esc(inv.from)} → ${esc(inv.to)}</button>` : `<button class="btn inv small" data-mkinv="${esc(r.id)}">⇄ Crear inversa</button>`}</div></div>`;
}
function renderRates(rates) {
  const box = $('aRateList');
  if (!rates.length) { box.innerHTML = '<div class="empty">Todavía no hay rutas. Toca «+ Nueva ruta».</div>'; return; }
  const groups = new Map();
  rates.forEach(r => { const k = (r.fromName || r.from || '').trim() || r.from; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  const keys = [...groups.keys()].sort((x, y) => x.localeCompare(y, 'es'));
  if (!rateOpen) rateOpen = new Set(keys.length <= 3 ? keys : []);
  box.innerHTML = keys.map(k => {
    const list = groups.get(k).slice().sort((x, y) => String(x.toName || x.to).localeCompare(String(y.toName || y.to), 'es') || x.id.localeCompare(y.id));
    const miss = list.filter(r => !findInv(r)).length;
    return `<details class="rgrp" data-grp="${esc(k)}" ${rateOpen.has(k) ? 'open' : ''}><summary><span>${esc(k)}</span><span class="count">${list.length}</span>${miss ? `<span class="tag PENDIENTE">${miss} sin inversa</span>` : '<span class="tag PAGADA">Todas con inversa</span>'}</summary><div class="stack">${list.map(rateCard).join('')}</div></details>`;
  }).join('');
}
$('aRateList').addEventListener('toggle', e => { const g = e.target.dataset && e.target.dataset.grp; if (g == null || !rateOpen) return; if (e.target.open) rateOpen.add(g); else rateOpen.delete(g); }, true);
$('aNewRate').onclick = () => rateForm(null);
const up = s => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
function rateForm(r, pre) {
  const v = r || pre || null;
  openSheet(`<h2>${r ? 'Tasa ' + esc(r.from) + ' → ' + esc(r.to) : pre ? 'Crear inversa' : 'Nueva ruta'}</h2>${pre ? `<p class="fine" style="margin:0 0 4px">Inversa de <b>${esc(pre.of)}</b>. Ya puse las monedas y nombres al revés; solo escribe la tasa de regreso.</p>` : ''}<div class="two"><div><label for="rtO">Moneda origen <small class="muted">(código)</small></label><input id="rtO" maxlength="6" autocapitalize="characters" placeholder="USD" ${r ? 'disabled' : ''} value="${esc(v ? v.from : '')}"></div><div><label for="rtD">Moneda destino <small class="muted">(código)</small></label><input id="rtD" maxlength="6" autocapitalize="characters" placeholder="VES" ${r ? 'disabled' : ''} value="${esc(v ? v.to : '')}"></div></div>${r ? '' : `<label for="rtV">Código de ruta <small class="muted">(opcional; para tener otra ruta con las mismas monedas, ej. ZELLE)</small></label><input id="rtV" maxlength="12" autocapitalize="characters" placeholder="ZELLE" value="${esc(pre ? pre.variant : '')}">`}<div class="two"><div><label for="rtOC">Nombre que se muestra: origen</label><input id="rtOC" maxlength="40" value="${esc(v ? v.originCountry : '')}"></div><div><label for="rtDC">Nombre que se muestra: destino</label><input id="rtDC" maxlength="40" value="${esc(v ? v.destCountry : '')}"></div></div><label for="rtB">Tasa base</label><input id="rtB" inputmode="decimal" value="${r && r.base ? esc(String(r.base).replace('.', ',')) : ''}"><label for="rtOp">Cómo se calcula</label><select id="rtOp"><option value="mul">Multiplicar: monto × tasa (ej. 100 BRL × 8,5 = 850 VES)</option><option value="div">Dividir: monto ÷ tasa (ej. 850 VES ÷ 8,5 = 100 BRL)</option></select><div class="two"><div><label for="rtMin">Monto mínimo</label><input id="rtMin" inputmode="decimal" value="${v ? v.min : 1}"></div><div><label for="rtMax">Margen máx. %</label><input id="rtMax" inputmode="decimal" value="${v ? v.maxMargin : 5}"></div></div><label>Costos por operación <small class="muted">(para saber tu holgura; los revendedores no lo ven)</small></label><div class="two"><div><label for="rtCP">Costo %</label><input id="rtCP" inputmode="decimal" placeholder="0,5" value="${r && r.costPct ? esc(String(r.costPct).replace('.', ',')) : ''}"></div><div><label for="rtCF">Costo fijo</label><input id="rtCF" inputmode="decimal" placeholder="0,20" value="${r && r.costFixed ? esc(String(r.costFixed).replace('.', ',')) : ''}"></div></div><label class="switch"><span>Ruta activa (visible para revendedores)</span><input type="checkbox" id="rtAct" ${r && r.active ? 'checked' : ''}></label><div class="row2"><button class="btn ghost" id="rtNo">Cancelar</button><button class="btn primary" id="rtOk">Guardar</button></div>`, () => {
    if (v) $('rtOp').value = v.op;
    if (pre) { let tocado = false; $('rtAct').addEventListener('change', () => { tocado = true; }); $('rtB').addEventListener('input', () => { if (!tocado) $('rtAct').checked = parseNum($('rtB').value) > 0; }); setTimeout(() => $('rtB').focus(), 50); }
    $('rtNo').onclick = closeSheet;
    $('rtOk').onclick = () => busy($('rtOk'), async () => {
      try { const b = $('rtB').value.trim(); if (!r) { if (!up($('rtO').value) || !up($('rtD').value)) throw new Error('Escribe la moneda de origen y la de destino'); if (up($('rtO').value) === up($('rtD').value)) throw new Error('El origen y el destino no pueden ser iguales'); } await api('adminSaveRate', { rate: { id: r ? r.id : '', variant: r ? '' : $('rtV').value, origin: r ? r.from : up($('rtO').value), dest: r ? r.to : up($('rtD').value), originCountry: $('rtOC').value, destCountry: $('rtDC').value, base: b === '' ? '' : parseNum(b), operation: $('rtOp').value, min: parseNum($('rtMin').value), maxMargin: parseNum($('rtMax').value), costPct: parseNum($('rtCP').value) || 0, costFixed: parseNum($('rtCF').value) || 0, active: $('rtAct').checked } }); closeSheet(); toast('Tasa guardada'); await loadAdm(); } catch (e) { fail(e); }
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
  else { const l = lsGet('bdl', null); if (l) autoLogin(l); }
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => { }));
})();
})();

/* ---------- ajustes de Telegram (administrador) ---------- */
$('tgBtn').onclick = async () => {
  try {
    const c = await api('adminTelegram');
    openSheet(`<h2>Avisos por Telegram</h2><p class="muted">Opcional. Apagado, los avisos siguen llegando a la campanita de la app.</p><label><input type="checkbox" id="tgOn" style="width:auto"${c.active ? ' checked' : ''}> Activar Telegram</label><label for="tgTok">Token del bot</label><input id="tgTok" type="password" autocomplete="off" placeholder="${c.hasToken ? 'Guardado (vacío = no cambiar)' : 'Pégalo aquí'}"><label for="tgChat">Chat ID</label><input id="tgChat" value="${esc(c.chat)}"><div class="row2 mt"><button class="btn ghost" id="tgTest">Guardar y probar</button><button class="btn primary" id="tgSave">Guardar</button></div>`);
    const send = test => api('adminTelegram', { save: true, test: test, active: $('tgOn').checked, token: $('tgTok').value.trim(), chat: $('tgChat').value.trim() });
    $('tgSave').onclick = () => busy($('tgSave'), async () => { try { await send(false); toast('Guardado'); closeSheet(); } catch (e) { fail(e); } });
    $('tgTest').onclick = () => busy($('tgTest'), async () => { try { const r = await send(true); toast(r.sent ? 'Mensaje de prueba enviado' : 'No se pudo enviar: revisa token, chat ID y permisos', !r.sent); } catch (e) { fail(e); } });
  } catch (e) { fail(e); }
};
