/**
 * BRIDIGI REMESAS v2 — Backend en Google Apps Script (Google Sheets)
 *
 * Flujo:
 *  1. El administrador carga la TASA BASE de cada ruta (hoja "Tasas" o panel admin).
 *  2. El revendedor cotiza con su margen, cobra a su cliente y REGISTRA la operación.
 *  3. La operación entra a la cola "Por pagar" del administrador (con aviso por correo).
 *  4. El administrador paga al destinatario y marca "Pagada".
 *  5. El revendedor envía al mayorista SOLO lo que le corresponde y se queda su comisión.
 *     El sistema no maneja saldos ni retiros, y el administrador NO ve la comisión de cada revendedor:
 *     solo ve cuánto debe recibir y cuánto debe pagar.
 *
 * Seguridad: el servidor recalcula TODO (el navegador solo envía monto, margen y datos).
 * Las licencias se guardan con hash, las sesiones son tokens que vencen a las 6 horas,
 * los intentos fallidos se limitan y cada pago/retiro se procesa bajo bloqueo para que
 * no pueda liquidarse dos veces.
 */

const HOJAS = {
  Config: ['CLAVE', 'VALOR'],
  Tasas: ['ACTIVA', 'ID', 'ORIGEN', 'PAIS_ORIGEN', 'DESTINO', 'PAIS_DESTINO', 'TASA_BASE', 'OPERACION', 'MINIMO', 'MAX_MARGEN_PCT', 'ACTUALIZADA'],
  Revendedores: ['ID', 'NOMBRE', 'LICENCIA_HASH', 'WHATSAPP', 'ACTIVO', 'VENCE', 'CREADO', 'MAX_MARGEN_PCT'],
  Operaciones: ['ID_OP', 'FECHA', 'REV_ID', 'REV_NOMBRE', 'RUTA', 'MONTO_ORIGEN', 'TASA_BASE', 'TASA_REV', 'MARGEN_PCT', 'A_PAGAR_DESTINATARIO', 'MONEDA_DESTINO', 'GANANCIA_REV', 'CLIENTE', 'DESTINATARIO_DATOS', 'REF_PAGO_CLIENTE', 'ESTADO', 'REF_PAGO', 'FECHA_PAGO', 'NOTA', 'COSTO_REAL', 'COMP_REV', 'COMP_REV_FECHA', 'COMP_ADM', 'COMP_ADM_FECHA', 'OCULTA', 'VERIFICADA'],
  Movimientos: ['ID', 'FECHA', 'REV_ID', 'TIPO', 'MONEDA', 'MONTO', 'REF', 'NOTA'],
  Retiros: ['ID', 'FECHA', 'REV_ID', 'REV_NOMBRE', 'MONEDA', 'MONTO', 'DATOS_COBRO', 'ESTADO', 'REF_PAGO', 'FECHA_PAGO', 'NOTA'],
  Auditoria: ['FECHA', 'ACTOR', 'ACCION', 'DETALLE'],
  // Una fila por DÍA y por RUTA. Filtra o haz una tabla dinámica por FECHA en Excel/Sheets.
  Cierres: ['FECHA', 'RUTA', 'OPS', 'PAGADAS', 'PENDIENTES', 'VOLUMEN_ORIGEN', 'MONEDA_ORIGEN', 'PAGADO_DESTINO', 'MONEDA_DESTINO', 'MARGEN_PROM_PCT', 'PCT_TRABAJO', 'GENERADO_ESTIMADO', 'CERRADO_EN', 'NOTA', 'COSTOS', 'NETO_ESTIMADO'],
  // Cuentas del mayorista donde el revendedor envía su parte (Pix, Zelle, transferencia...). Las ves y editas desde el panel o aquí.
  Cuentas: ['ACTIVA', 'ID', 'MONEDA', 'METODO', 'TITULAR', 'DATOS', 'NOTA'],
  // Avisos dentro del sistema (campanita). PARA: ADMIN, TODOS (revendedores) o el ID de un revendedor.
  Avisos: ['ID', 'FECHA', 'TIPO', 'PARA', 'TITULO', 'TEXTO', 'REF']
};
// Columnas que deben guardarse como texto (evita que Sheets convierta hashes o teléfonos en números/fechas).
const TEXTO = {
  Revendedores: ['LICENCIA_HASH', 'WHATSAPP'],
  Operaciones: ['CLIENTE', 'DESTINATARIO_DATOS', 'REF_PAGO_CLIENTE', 'REF_PAGO', 'NOTA'],
  Retiros: ['DATOS_COBRO', 'REF_PAGO', 'NOTA'],
  Cierres: ['FECHA', 'NOTA'],
  Cuentas: ['TITULAR', 'DATOS', 'NOTA'],
  Avisos: ['TITULO', 'TEXTO', 'REF']
};
const TOKEN_SEG = 21600; // 6 horas (máximo permitido por CacheService)
let MEMO_ = {}; // lecturas de hojas ya hechas en ESTA ejecución (se vacía al escribir o al tomar el bloqueo)
const ULT_OPS_REV = 1500, ULT_OPS_ADM = 3000; // solo se leen las últimas filas de Operaciones en las pantallas

class Aviso extends Error {
  constructor(msg, code) { super(msg); this.aviso = true; this.code = code || 'ERROR'; }
}
function fail_(msg, code) { throw new Aviso(msg, code); }

/* ============================ INSTALACIÓN ============================ */

/** Ejecuta UNA vez desde el editor: crea las hojas, las rutas de ejemplo (sin tasa) y la sal de seguridad. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(HOJAS).forEach(function (n) {
    const sh = ss.getSheetByName(n) || ss.insertSheet(n);
    const h = HOJAS[n];
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, h.length).setValues([h]);
    else if (sh.getLastColumn() < h.length) sh.getRange(1, 1, 1, h.length).setValues([h]); // hoja que ya existía y ganó columnas nuevas
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, h.length).setFontWeight('bold');
    (TEXTO[n] || []).forEach(function (col) {
      sh.getRange(2, h.indexOf(col) + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
    });
  });
  carpetaComp_(); // crea la carpeta de comprobantes y pide el permiso de Drive la primera vez
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SALT')) props.setProperty('SALT', Utilities.getUuid() + Utilities.getUuid());

  const cfg = sh_('Config');
  if (cfg.getLastRow() === 1) {
    cfg.getRange(2, 1, 5, 2).setValues([
      ['NOMBRE_SISTEMA', 'BRIDIGI REMESAS'],
      ['ADMIN_EMAIL', ''],           // correo donde llegan los avisos de operaciones y retiros
      ['ADMIN_WHATSAPP', ''],        // con código de país, solo números. Ej: 584121234567
      ['AVISO_LICENCIA_DIAS', '3'],  // días antes del vencimiento para avisarte
      ['RETIRO_MINIMO', '0']
    ]);
  }
  const t = sh_('Tasas');
  if (t.getLastRow() === 1) {
    const filas = [
      ['BRL', 'Brasil', 'VES', 'Venezuela', 'mul'], ['USD', 'Estados Unidos', 'VES', 'Venezuela', 'mul'],
      ['COP', 'Colombia', 'VES', 'Venezuela', 'mul'], ['PEN', 'Perú', 'VES', 'Venezuela', 'mul'],
      ['EUR', 'Europa', 'VES', 'Venezuela', 'mul'], ['VES', 'Venezuela', 'BRL', 'Brasil', 'div']
    ];
    t.getRange(2, 1, filas.length, 11).setValues(filas.map(function (f) {
      return ['NO', f[0] + '-' + f[2], f[0], f[1], f[2], f[3], '', f[4], 1, 5, new Date()];
    }));
  }
  return 'Listo. Ahora ejecuta definirPinAdmin() y completa las tasas base en la hoja Tasas.';
}

/**
 * Ejecuta UNA vez: escribe tu PIN de administrador (mínimo 6 caracteres) en la línea PIN,
 * pulsa Ejecutar y luego BORRA el PIN de esa línea.
 */
function definirPinAdmin() {
  const PIN = '811756Ss';
  if (PIN === 'ESCRIBE_AQUI_TU_PIN' || PIN.length < 6) throw new Error('Escribe un PIN de al menos 6 caracteres en la línea PIN.');
  PropertiesService.getScriptProperties().setProperty('ADMIN_HASH', hash_(PIN));
  return 'PIN guardado. Borra ahora el PIN del código.';
}

/** Ejecuta UNA vez: programa el resumen diario por correo (8 am) y el aviso de licencias por vencer. */
function instalarAutomatizaciones() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'tareaDiaria') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tareaDiaria').timeBased().everyDays(1).atHour(8).create();
  return 'Resumen diario programado a las 8 am.';
}

/** Resumen diario: pagos pendientes, retiros por pagar y licencias por vencer. */
function tareaDiaria() {
  const pend = leer_('Operaciones').filter(function (o) { return o.ESTADO === 'PENDIENTE'; });
  const dias = Number(cfg_('AVISO_LICENCIA_DIAS')) || 3;
  const limite = Date.now() + dias * 86400000;
  const lic = leer_('Revendedores').filter(function (r) {
    if (!esSi_(r.ACTIVO) || !r.VENCE) return false;
    return venceFecha_(r.VENCE).getTime() <= limite;
  });
  if (!pend.length && !lic.length) return 'Nada pendiente';
  const lineas = [
    'Operaciones por pagar: ' + pend.length,
    'Licencias vencidas o por vencer (' + dias + ' días): ' + (lic.length ? lic.map(function (r) { return r.NOMBRE + ' (' + expiryStr_(r.VENCE) + ')'; }).join(', ') : 'ninguna')
  ];
  avisar_('BRIDIGI · Resumen del día', lineas.join('\n'));
  return lineas.join(' | ');
}

/* ============================== API ============================== */

function doGet() { return json_({ ok: true, service: 'BRIDIGI REMESAS API v2' }); }

function doPost(e) {
  let out, accion = ''; MEMO_ = {};
  try {
    const b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const a = String(b.action || ''); accion = a;
    if (a === 'login') out = login_(b);
    else if (a === 'adminLogin') out = adminLogin_(b);
    else if (a === 'getBonus') out = getBonus_(b);
    else if (REV[a]) out = REV[a](b, sesion_(b.token, 'rev'));
    else if (ADM[a]) out = ADM[a](b, sesion_(b.token, 'admin'));
    else fail_('Acción no reconocida');
  } catch (err) {
    if (err && err.aviso) out = { ok: false, code: err.code, message: err.message };
    else { Logger.log(err && err.stack || err); out = { ok: false, code: 'ERROR', message: ADM[accion] ? 'Error interno: ' + String((err && err.message) || err).slice(0, 180) : 'Error interno. Intenta de nuevo.' }; }
  }
  return json_(out);
}

const REV = { me: me_, createOperation: createOperation_, uploadProof: subirCompRev_, getProof: verCompRev_ };
const ADM = {
  adminDashboard: adminDashboard_, adminSaveRate: adminSaveRate_, adminSaveReseller: adminSaveReseller_,
  adminPayOp: adminPayOp_, adminVerifyOp: adminVerifyOp_, adminTelegram: adminTelegram_, adminSetOpCost: adminSetOpCost_, adminSaveBonus: adminSaveBonus_,
  adminSaveAccount: adminSaveAccount_, adminDeleteAccount: adminDeleteAccount_,
  adminCaja: adminCaja_, adminCloseDay: adminCloseDay_,
  adminUploadProof: subirCompAdm_, adminGetProof: verCompAdm_, adminHideOps: adminHideOps_
};

/* ========================== SESIONES / LOGIN ========================== */

function login_(b) {
  const lic = String(b.license || '').trim().toUpperCase();
  if (lic.length < 6) fail_('Escribe tu código de revendedor');
  frenar_('lic_' + hash_(lic).slice(0, 12), 5);
  frenar_('lic_global', 60);
  const rev = leer_('Revendedores').find(function (r) { return String(r.LICENCIA_HASH) === hash_(lic); });
  if (!rev) { fallo_('lic_' + hash_(lic).slice(0, 12)); fallo_('lic_global'); fail_('Código incorrecto'); }
  validarRev_(rev);
  const token = crearToken_({ role: 'rev', id: rev.ID });
  aud_(rev.ID, 'LOGIN', '');
  return { ok: true, token: token, user: userOut_(rev) };
}

function adminLogin_(b) {
  frenar_('adm', 5);
  const stored = PropertiesService.getScriptProperties().getProperty('ADMIN_HASH');
  if (!stored) fail_('Falta definir el PIN de administrador (ejecuta definirPinAdmin).');
  if (hash_(String(b.pin || '')) !== stored) { fallo_('adm'); aud_('?', 'ADMIN_LOGIN_FALLIDO', ''); fail_('PIN incorrecto'); }
  aud_('admin', 'ADMIN_LOGIN', '');
  return { ok: true, token: crearToken_({ role: 'admin' }) };
}

function crearToken_(datos) {
  const t = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('t_' + t, JSON.stringify(datos), TOKEN_SEG);
  return t;
}

function sesion_(token, rol) {
  const raw = token && CacheService.getScriptCache().get('t_' + token);
  if (!raw) fail_('Tu sesión venció. Entra de nuevo.', 'SESION');
  const s = JSON.parse(raw);
  if (s.role !== rol) fail_('No autorizado', 'SESION');
  if (rol === 'rev') {
    const rev = leer_('Revendedores').find(function (r) { return r.ID === s.id; });
    if (!rev) fail_('Cuenta no encontrada', 'SESION');
    validarRev_(rev); // suspensión o vencimiento se aplican al instante
    s.rev = rev;
  }
  return s;
}

function validarRev_(rev) {
  if (!esSi_(rev.ACTIVO)) fail_('Tu licencia está suspendida. Contacta a BRIDIGI.', 'SESION');
  if (!vigente_(rev.VENCE)) fail_('Tu licencia venció. Renueva para continuar.', 'SESION');
}

function frenar_(clave, max) {
  if (Number(CacheService.getScriptCache().get('f_' + clave) || 0) >= max) fail_('Demasiados intentos. Espera 15 minutos.');
}
function fallo_(clave) {
  const c = CacheService.getScriptCache();
  c.put('f_' + clave, String(Number(c.get('f_' + clave) || 0) + 1), 900);
}

/* ======================== PANEL DEL REVENDEDOR ======================== */

function me_(b, s) {
  const rev = s.rev;
  const rates = leer_('Tasas').filter(function (t) { return esSi_(t.ACTIVA) && Number(t.TASA_BASE) > 0; }).map(function (t) { const o = rateOut_(t); o.maxMargin = maxMargen_(rev, t); return o; });
  const ops = leerUlt_('Operaciones', ULT_OPS_REV).filter(function (o) { return o.REV_ID === rev.ID; }).reverse();
  return {
    ok: true, user: userOut_(rev), rates: rates,
    ops: ops.slice(0, 100).map(opOut_),
    accounts: cuentasOut_(true),
    notices: avisosOut_(rev.ID),
    adminWhatsapp: String(cfg_('ADMIN_WHATSAPP') || '')
  };
}

/** Misma fórmula que el navegador. El revendedor SOLO puede empeorar la tasa para su cliente (ahí está su ganancia). */
function calc_(base, op, amount, marginPct) {
  const m = marginPct / 100;
  const applied = op === 'div' ? base * (1 + m) : base * (1 - m);
  const dest = r2_(op === 'div' ? amount / applied : amount * applied);
  const baseDest = r2_(op === 'div' ? amount / base : amount * base);
  return { applied: applied, dest: dest, baseDest: baseDest, profit: r2_(baseDest - dest) };
}

function createOperation_(b, s) {
  const rev = s.rev;
  const rid = String(b.requestId || '');
  if (rid.length < 8) fail_('Solicitud inválida');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const cache = CacheService.getScriptCache();
    const previo = cache.get('rq_' + rid);
    if (previo) return JSON.parse(previo); // doble toque o reintento: devuelve la misma operación

    const rate = leer_('Tasas').find(function (t) { return t.ID === String(b.route || '') && esSi_(t.ACTIVA) && Number(t.TASA_BASE) > 0; });
    if (!rate) fail_('Ruta no disponible');
    const base = Number(rate.TASA_BASE), op = String(rate.OPERACION).toLowerCase() === 'div' ? 'div' : 'mul';
    if (Math.abs(Number(b.baseSeen) - base) > 1e-9) fail_('La tasa base cambió. Revisa la cotización y vuelve a registrar.', 'TASA_CAMBIO');
    const amount = Number(b.amount), margin = Number(b.margin);
    if (!isFinite(amount) || amount <= 0 || amount < Number(rate.MINIMO || 0)) fail_('Monto inválido o menor al mínimo (' + rate.MINIMO + ' ' + rate.ORIGEN + ')');
    const tope = maxMargen_(rev, rate);
    if (!isFinite(margin) || margin < 0 || margin > tope) fail_('El margen debe estar entre 0 y ' + tope + '%');
    const cliente = limpio_(b.client, 80), dest = limpio_(b.recipient, 400), refCli = limpio_(b.payRef, 80);
    if (cliente.length < 2) fail_('Escribe el nombre del cliente');
    if (dest.length < 8) fail_('Escribe los datos completos del destinatario');
    const c = calc_(base, op, amount, margin);
    if (c.dest <= 0) fail_('El monto es demasiado pequeño');
    const id = 'BR-' + Utilities.getUuid().slice(0, 8).toUpperCase();
    const fila = {
      ID_OP: id, FECHA: new Date(), REV_ID: rev.ID, REV_NOMBRE: rev.NOMBRE, RUTA: rate.ID, MONTO_ORIGEN: amount,
      TASA_BASE: base, TASA_REV: Math.round(c.applied * 1e6) / 1e6, MARGEN_PCT: margin, A_PAGAR_DESTINATARIO: c.dest,
      MONEDA_DESTINO: rate.DESTINO, GANANCIA_REV: c.profit, CLIENTE: cliente, DESTINATARIO_DATOS: dest,
      REF_PAGO_CLIENTE: refCli, ESTADO: 'PENDIENTE'
    };
    add_('Operaciones', fila);
    aud_(rev.ID, 'COTIZACION', id + ' ' + rate.ID + ' monto=' + amount + ' margen=' + margin + '%');
    const out = { ok: true, operation: opOut_(fila) };
    cache.put('rq_' + rid, JSON.stringify(out), 600);
    notificarCotizacion_(fila, envio_(op, amount, margin), rate.ORIGEN);
    avisoNuevo_('OPERACION', 'ADMIN', 'Nueva operación ' + id, rev.NOMBRE + ' · cotizó ' + amount + ' ' + rate.ORIGEN + ' · ' + margin + '% · comisión ya descontada ' + r2_(amount - envio_(op, amount, margin)) + ' ' + rate.ORIGEN + ' · pagar ' + c.dest + ' ' + rate.DESTINO, id);
    return out;
  } finally { lock.releaseLock(); }
}

/* ======================== PANEL ADMINISTRADOR ======================== */

function adminDashboard_() {
  const ops = leerUlt_('Operaciones', ULT_OPS_ADM), revs = leer_('Revendedores');
  const pend = ops.filter(function (o) { return o.ESTADO === 'PENDIENTE'; });
  const porPagar = {}, pagadasHoy = {}, mesPorRev = {};
  pend.filter(function (o) { return o.VERIFICADA; }).forEach(function (o) { porPagar[o.MONEDA_DESTINO] = r2_((porPagar[o.MONEDA_DESTINO] || 0) + Number(o.A_PAGAR_DESTINATARIO)); });
  const hoy = expiryStr_(new Date()), mesActual = hoy.slice(0, 7); // yyyy-MM
  ops.forEach(function (o) { // una sola pasada: pagado hoy y operaciones pagadas del mes por revendedor
    if (o.ESTADO !== 'PAGADA') return;
    if (o.FECHA_PAGO && expiryStr_(o.FECHA_PAGO) === hoy) pagadasHoy[o.MONEDA_DESTINO] = r2_((pagadasHoy[o.MONEDA_DESTINO] || 0) + Number(o.A_PAGAR_DESTINATARIO));
    if (o.FECHA && expiryStr_(o.FECHA).slice(0, 7) === mesActual) mesPorRev[o.REV_ID] = (mesPorRev[o.REV_ID] || 0) + 1;
  });
  const costos = costosLeer_(), kinds = kindsRutas_(), ahora = Date.now();
  const pagadas = ops.filter(function (o) { return o.ESTADO !== 'PENDIENTE' && o.ESTADO !== 'RECHAZADA'; }).map(function (o) { return { o: o, h: histInfo_(o, ahora) }; });
  return {
    ok: true,
    totals: { porPagar: porPagar, pagadoHoy: pagadasHoy, opsPendientes: pend.length },
    control: controlOps_(historialCorto_(ops.slice().reverse()).slice(0, 500), kinds, costos, revs),
    audit: leerUlt_('Auditoria', 300).reverse().map(function (a) { return { date: a.FECHA, actor: String(a.ACTOR), action: a.ACCION, detail: String(a.DETALLE) }; }),
    pending: pend.map(function (o) { return admOpOut_(o, kinds); }),
    recent: pagadas.filter(function (x) { return x.h.donde === 'visible'; }).slice(-40).reverse().map(function (x) { return admOpOut_(x.o, kinds); }),
    history: pagadas.filter(function (x) { return x.h.donde === 'hist'; }).sort(function (p, q) { return q.h.desde - p.h.desde; }).slice(0, 100).map(function (x) { return Object.assign(admOpOut_(x.o, kinds), { until: new Date(x.h.desde + HIST_DIAS * DIA_MS) }); }),
    resellers: revs.map(function (r) {
      return Object.assign(userOut_(r), { active: esSi_(r.ACTIVO), expired: !vigente_(r.VENCE), monthOps: mesPorRev[r.ID] || 0, maxMargin: (r.MAX_MARGEN_PCT === '' || r.MAX_MARGEN_PCT === undefined) ? null : Number(r.MAX_MARGEN_PCT) });
    }),
    accounts: cuentasOut_(false),
    notices: avisosOut_('ADMIN'),
    rates: leer_('Tasas').map(function (t) {
      const c = costos[t.ID] || {};
      return Object.assign(rateOut_(t), { active: esSi_(t.ACTIVA), originCountry: t.PAIS_ORIGEN, destCountry: t.PAIS_DESTINO, costPct: Number(c.pct) || 0, costFixed: Number(c.fixed) || 0 });
    })
  };
}

/** Quita tildes y deja solo letras/números en MAYÚSCULAS (ej. "Bolívares" -> "BOLIVARES"). */
function codigo_(v, soloLetras) {
  const t = String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return t.replace(soloLetras ? /[^A-Z]/g : /[^A-Z0-9]/g, '');
}
function adminSaveRate_(b) {
  const r = b.rate || {};
  const idIn = String(r.id || '').trim().toUpperCase();   // viene lleno solo al EDITAR una ruta existente
  const existentes = leer_('Tasas');
  let o, d, id;
  if (idIn) {
    const ex = existentes.find(function (t) { return t.ID === idIn; });
    if (!ex) fail_('La ruta que intentas editar ya no existe. Cierra y vuelve a abrir la lista.');
    o = String(ex.ORIGEN); d = String(ex.DESTINO); id = idIn;
  } else {
    o = codigo_(r.origin, true); d = codigo_(r.dest, true);
    if (!/^[A-Z]{2,6}$/.test(o) || !/^[A-Z]{2,6}$/.test(d)) fail_('Escribe la moneda de origen y la de destino con 2 a 6 letras (ej. BRL y VES, USD y VES).');
    if (o === d) fail_('El origen y el destino no pueden ser la misma moneda.');
    const variante = codigo_(r.variant, false).slice(0, 12);  // permite varias rutas con las mismas monedas (ej. USD-VES-ZELLE)
    id = o + '-' + d + (variante ? '-' + variante : '');
    if (existentes.some(function (t) { return t.ID === id; })) fail_('Ya existe la ruta ' + id + '. Edítala desde la lista, o escribe un "Código de ruta" distinto (ej. ZELLE) para crear otra con las mismas monedas.');
  }
  const base = r.base === '' || r.base === null || r.base === undefined ? '' : Number(r.base);
  const activa = !!r.active;
  if (base !== '' && !(base > 0)) fail_('Tasa base inválida');
  if (activa && !(base > 0)) fail_('Para activar la ruta escribe una tasa base mayor a 0');
  const max = Number(r.maxMargin), min = Number(r.min);
  if (!(max >= 0 && max <= 50)) fail_('Margen máximo entre 0 y 50%');
  if (!(min >= 0)) fail_('Mínimo inválido');
  const cp = Number(r.costPct) || 0, cf = Number(r.costFixed) || 0;
  if (cp < 0 || cp > 50 || cf < 0) fail_('Costos inválidos (porcentaje 0 a 50, fijo 0 o más)');
  const op = r.operation === 'div' ? 'div' : 'mul';
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const cur = leer_('Tasas').find(function (t) { return t.ID === id; });
    const datos = {
      ACTIVA: activa ? 'SI' : 'NO', ID: id, ORIGEN: o, PAIS_ORIGEN: limpio_(r.originCountry, 40), DESTINO: d, PAIS_DESTINO: limpio_(r.destCountry, 40),
      TASA_BASE: base, OPERACION: op, MINIMO: min, MAX_MARGEN_PCT: max, ACTUALIZADA: new Date()
    };
    const txtTasa = function (v) { return op === 'div' ? v + ' ' + o + ' = 1 ' + d : '1 ' + o + ' = ' + v + ' ' + d; };
    if (!cur && activa) avisoNuevo_('RUTA', 'TODOS', 'Nueva ruta disponible: ' + id, 'Ya puedes cotizar ' + id + '. Tasa base: ' + txtTasa(base), id);
    else if (cur && activa && !esSi_(cur.ACTIVA)) avisoNuevo_('RUTA', 'TODOS', 'Ruta activada: ' + id, 'Ya puedes cotizar ' + id + '. Tasa base: ' + txtTasa(base), id);
    else if (cur && activa && Number(cur.TASA_BASE) !== base) avisoNuevo_('TASA', 'TODOS', 'Tasa actualizada: ' + id, 'Nueva tasa base: ' + txtTasa(base) + (Number(cur.TASA_BASE) > 0 ? ' (antes ' + Number(cur.TASA_BASE) + ')' : ''), id);
    if (cur) set_('Tasas', cur._fila, datos); else add_('Tasas', datos);
    const costos = costosLeer_(); costos[id] = { pct: cp, fixed: cf };
    PropertiesService.getScriptProperties().setProperty('COSTOS', JSON.stringify(costos));
    aud_('admin', 'TASA', id + ' base=' + base + ' activa=' + datos.ACTIVA + ' max=' + max + ' costo=' + cp + '%+' + cf);
  } finally { lock.releaseLock(); }
  return { ok: true, id: id };
}

function adminSaveReseller_(b) {
  const r = b.reseller || {};
  const nombre = limpio_(r.name, 60);
  if (nombre.length < 2) fail_('Escribe el nombre');
  const wa = String(r.whatsapp || '').replace(/[^\d+]/g, '');
  const vence = r.expiry ? String(r.expiry).slice(0, 10) : '';
  const tope = (r.maxMargin === '' || r.maxMargin === null || r.maxMargin === undefined) ? '' : Number(r.maxMargin);
  if (tope !== '' && !(tope >= 0 && tope <= 50)) fail_('La comisión máxima debe estar entre 0 y 50%');
  if (vence && !/^\d{4}-\d{2}-\d{2}$/.test(vence)) fail_('Fecha de vencimiento inválida');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const todos = leer_('Revendedores');
    let licencia = '';
    if (r.id) {
      const cur = todos.find(function (x) { return x.ID === r.id; });
      if (!cur) fail_('Revendedor no encontrado');
      const upd = { NOMBRE: nombre, WHATSAPP: wa, ACTIVO: r.active ? 'SI' : 'NO', VENCE: vence, MAX_MARGEN_PCT: tope };
      if (r.regenerate) { licencia = genLicencia_(); upd.LICENCIA_HASH = hash_(licencia); }
      set_('Revendedores', cur._fila, upd);
      aud_('admin', 'REVENDEDOR_EDITA', cur.ID + (r.regenerate ? ' (licencia regenerada)' : '') + ' activo=' + upd.ACTIVO + ' vence=' + vence + ' tope=' + tope);
    } else {
      const n = todos.reduce(function (m, x) { return Math.max(m, Number(String(x.ID).replace(/\D/g, '')) || 0); }, 0) + 1;
      const id = 'R' + ('000' + n).slice(-3);
      licencia = genLicencia_();
      add_('Revendedores', { ID: id, NOMBRE: nombre, LICENCIA_HASH: hash_(licencia), WHATSAPP: wa, ACTIVO: r.active === false ? 'NO' : 'SI', VENCE: vence, CREADO: new Date(), MAX_MARGEN_PCT: tope });
      aud_('admin', 'REVENDEDOR_NUEVO', id + ' ' + nombre);
    }
    return { ok: true, license: licencia }; // la licencia solo se muestra ahora; en la hoja queda el hash
  } finally { lock.releaseLock(); }
}

function adminPayOp_(b) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const op = leer_('Operaciones').find(function (o) { return o.ID_OP === String(b.id || ''); });
    if (!op) fail_('Operación no encontrada');
    if (op.ESTADO !== 'PENDIENTE') fail_('Esta operación ya está ' + op.ESTADO.toLowerCase());
    if (!op.VERIFICADA) fail_('Primero verifica que recibiste el dinero');
    set_('Operaciones', op._fila, { ESTADO: 'PAGADA', REF_PAGO: limpio_(b.ref, 80), FECHA_PAGO: new Date() });
    const g = Number(op.GANANCIA_REV);
    // El sistema NO maneja saldos: el revendedor se queda su comisión al enviar al mayorista.
    // Solo si en Config pones ACREDITAR_GANANCIA = SI se vuelve a sumar a un saldo (no recomendado).
    if (g > 0 && String(cfg_('ACREDITAR_GANANCIA')).trim().toUpperCase() === 'SI') add_('Movimientos', { ID: 'MV-' + Utilities.getUuid().slice(0, 8).toUpperCase(), FECHA: new Date(), REV_ID: op.REV_ID, TIPO: 'GANANCIA', MONEDA: op.MONEDA_DESTINO, MONTO: g, REF: op.ID_OP, NOTA: op.RUTA });
    aud_('admin', 'OP_PAGADA', op.ID_OP + ' ' + op.A_PAGAR_DESTINATARIO + ' ' + op.MONEDA_DESTINO);
    avisoNuevo_('PAGADA', op.REV_ID, 'Operación ' + op.ID_OP + ' pagada', 'Ya pagamos al destinatario (' + op.A_PAGAR_DESTINATARIO + ' ' + op.MONEDA_DESTINO + ').', op.ID_OP);
    return { ok: true };
  } finally { lock.releaseLock(); }
}

/* ===================== COSTOS POR OPERACIÓN (holgura de margen) ===================== */
// Por ruta: % del monto + monto fijo (en la moneda de origen) que te cuesta cada operación (comisión bancaria, red, spread...).
function costosLeer_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('COSTOS') || '{}') || {}; } catch (e) { return {}; }
}
function costoOp_(costos, ruta, monto) {
  const c = costos[ruta] || {};
  return (Number(monto) || 0) * (Number(c.pct) || 0) / 100 + (Number(c.fixed) || 0);
}
/** Costo de UNA operación: si el administrador escribió un costo propio (COSTO_REAL) se usa ese; si no, el de la ruta. */
function costoDe_(o, costos, envio) {
  const v = o.COSTO_REAL;
  if (v !== '' && v !== undefined && v !== null && isFinite(Number(v))) return Number(v);
  return costoOp_(costos, o.RUTA, envio);
}
/** El administrador corrige el costo real de una operación (vacío = volver al costo de la ruta). */
function adminSetOpCost_(b) {
  const vacio = b.cost === '' || b.cost === null || b.cost === undefined;
  const c = vacio ? '' : Number(b.cost);
  if (!vacio && !(isFinite(c) && c >= 0)) fail_('El costo debe ser 0 o más');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const op = leer_('Operaciones').find(function (o) { return o.ID_OP === String(b.id || ''); });
    if (!op) fail_('Operación no encontrada');
    set_('Operaciones', op._fila, { COSTO_REAL: vacio ? '' : r2_(c) });
    aud_('admin', 'OP_COSTO', op.ID_OP + ' costo=' + (vacio ? 'ruta' : c));
  } finally { lock.releaseLock(); }
  return { ok: true };
}
/** Cuánto debe enviarte el revendedor por una operación (monto cobrado menos su comisión). */
function envio_(op, amount, marginPct) {
  const f = (Number(marginPct) || 0) / 100, a = Number(amount) || 0;
  return r2_(op === 'div' ? a / (1 + f) : a * (1 - f));
}
function kindsRutas_() {
  const k = {};
  leer_('Tasas').forEach(function (t) { k[t.ID] = String(t.OPERACION).toLowerCase() === 'div' ? 'div' : 'mul'; });
  return k;
}
function envioOp_(o, kinds) { return envio_(kinds[o.RUTA] || 'mul', o.MONTO_ORIGEN, o.MARGEN_PCT); }
/** Tope de comisión que puede usar este revendedor: el suyo si el administrador se lo fijó; si no, el de la ruta. */
function maxMargen_(rev, rate) {
  const v = rev && rev.MAX_MARGEN_PCT;
  return (v !== '' && v !== undefined && v !== null && isFinite(Number(v))) ? Number(v) : Number(rate.MAX_MARGEN_PCT);
}

/* ===================== CUENTAS DEL MAYORISTA ===================== */
function cuentasOut_(soloActivas) {
  return leer_('Cuentas').filter(function (c) { return !soloActivas || esSi_(c.ACTIVA); }).map(function (c) {
    return { id: c.ID, active: esSi_(c.ACTIVA), currency: String(c.MONEDA).toUpperCase(), method: String(c.METODO || ''), holder: String(c.TITULAR || ''), data: String(c.DATOS || ''), note: String(c.NOTA || '') };
  });
}
function adminSaveAccount_(b) {
  const a = b.account || {};
  const cur = String(a.currency || '').trim().toUpperCase();
  if (!/^[A-Z]{3,5}$/.test(cur)) fail_('Moneda inválida (ej. BRL, USD, VES)');
  const metodo = limpio_(a.method, 30), titular = limpio_(a.holder, 80), nota = limpio_(a.note, 150);
  const datos = String(a.data || '').replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f]+/g, ' ').trim().slice(0, 500); // permite saltos de línea
  if (metodo.length < 2) fail_('Escribe el método (Pix, Zelle, Transferencia...)');
  if (datos.length < 4) fail_('Escribe los datos de la cuenta');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const todos = leer_('Cuentas');
    const fila = { ACTIVA: a.active === false ? 'NO' : 'SI', MONEDA: cur, METODO: metodo, TITULAR: titular, DATOS: datos, NOTA: nota };
    if (a.id) {
      const cur0 = todos.find(function (x) { return x.ID === a.id; });
      if (!cur0) fail_('Cuenta no encontrada');
      set_('Cuentas', cur0._fila, fila);
      aud_('admin', 'CUENTA_EDITA', a.id + ' ' + cur + ' ' + metodo);
    } else {
      const n = todos.reduce(function (m, x) { return Math.max(m, Number(String(x.ID).replace(/\D/g, '')) || 0); }, 0) + 1;
      fila.ID = 'C' + ('000' + n).slice(-3);
      add_('Cuentas', fila);
      aud_('admin', 'CUENTA_NUEVA', fila.ID + ' ' + cur + ' ' + metodo);
    }
  } finally { lock.releaseLock(); }
  return { ok: true };
}
function adminDeleteAccount_(b) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const c = leer_('Cuentas').find(function (x) { return x.ID === String(b.id || ''); });
    if (!c) fail_('Cuenta no encontrada');
    sh_('Cuentas').deleteRow(c._fila); memoLimpiar_('Cuentas');
    aud_('admin', 'CUENTA_BORRA', c.ID + ' ' + c.MONEDA + ' ' + c.METODO);
  } finally { lock.releaseLock(); }
  return { ok: true };
}

/* ============================ CAJA DEL DÍA ============================ */
// La app muestra los últimos 7 días. La hoja "Cierres" conserva TODO (nunca se borra sola).
const CAJA_DIAS = 7, CAJA_PCT_DEF = 2;

function cajaFechas_() { // hoy, ayer, ... (7 días) en la zona horaria del proyecto
  const out = [];
  for (let i = 0; i < CAJA_DIAS; i++) out.push(expiryStr_(new Date(Date.now() - i * 86400000)));
  return out;
}
/** Agrupa las operaciones por día y por ruta. Se trabaja con lo que el revendedor te ENVÍA (no con lo que cobra a su cliente). */
function cajaAgrupar_(ops, fechas) {
  const dias = {}, costos = costosLeer_(), kinds = kindsRutas_();
  fechas.forEach(function (f) { dias[f] = { rutas: {}, lista: [] }; });
  ops.forEach(function (o) {
    const d = dias[expiryStr_(o.FECHA)];
    if (!d || o.ESTADO === 'RECHAZADA') return; // RECHAZADA = filas viejas de antes; ya no existe esa opción
    const r = d.rutas[o.RUTA] || (d.rutas[o.RUTA] = { route: o.RUTA, from: String(o.RUTA).split('-')[0], to: o.MONEDA_DESTINO, ops: 0, paid: 0, pending: 0, vol: 0, pay: 0, cost: 0 });
    const envio = envioOp_(o, kinds), costo = costoDe_(o, costos, envio);
    r.ops++; if (o.ESTADO === 'PAGADA') r.paid++; else r.pending++;
    r.vol += envio; r.pay += Number(o.A_PAGAR_DESTINATARIO) || 0; r.cost += costo;
    d.lista.push({ o: o, envio: envio, costo: costo });
  });
  return dias;
}
function cajaRutas_(d) {
  return Object.keys(d.rutas).sort().map(function (k) {
    const r = d.rutas[k];
    return { route: r.route, from: r.from, to: r.to, ops: r.ops, paid: r.paid, pending: r.pending, vol: r2_(r.vol), pay: r2_(r.pay), cost: r2_(r.cost), breakEven: r.vol > 0 ? Math.round(r.cost / r.vol * 10000) / 100 : 0 };
  });
}
function cajaPctDef_() {
  const v = Number(PropertiesService.getScriptProperties().getProperty('CAJA_PCT'));
  return isFinite(v) && v > 0 ? v : CAJA_PCT_DEF;
}
/** % de trabajo recordado por ruta (el que usaste la última vez). Si una ruta no tiene, se usa el general. */
function cajaPctsLeer_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('CAJA_PCTS') || '{}') || {}; } catch (e) { return {}; }
}

/** Pantalla Caja: detalle de un día (por defecto hoy) + historial de los últimos 7 días. */
function adminCaja_(b) {
  const fechas = cajaFechas_();
  const fecha = fechas.indexOf(String(b.date || '')) >= 0 ? String(b.date) : fechas[0];
  const dias = cajaAgrupar_(leerUlt_('Operaciones', ULT_OPS_ADM), fechas);
  const cierres = {};
  leer_('Cierres').forEach(function (r) { const f = expiryStr_(r.FECHA); (cierres[f] = cierres[f] || []).push(r); });
  const pctDef = cajaPctDef_(), guardados = cajaPctsLeer_();
  const pctRuta = function (ruta) { const v = Number(guardados[ruta]); return isFinite(v) && guardados[ruta] !== undefined ? v : pctDef; };

  const history = fechas.map(function (f) {
    const rows = cierres[f] || [], vol = {}, est = {}, net = {};
    let ops = 0, pct = pctDef, at = null;
    if (rows.length) { // día cerrado: se muestra lo que quedó guardado
      const ps = rows.map(function (r) { return Number(r.PCT_TRABAJO); });
      pct = ps.every(function (x) { return x === ps[0]; }) ? ps[0] : null; at = rows[0].CERRADO_EN;
      rows.forEach(function (r) {
        ops += Number(r.OPS) || 0;
        vol[r.MONEDA_ORIGEN] = r2_((vol[r.MONEDA_ORIGEN] || 0) + Number(r.VOLUMEN_ORIGEN));
        est[r.MONEDA_ORIGEN] = r2_((est[r.MONEDA_ORIGEN] || 0) + Number(r.GENERADO_ESTIMADO));
        net[r.MONEDA_ORIGEN] = r2_((net[r.MONEDA_ORIGEN] || 0) + (r.NETO_ESTIMADO === '' || r.NETO_ESTIMADO === undefined ? Number(r.GENERADO_ESTIMADO) : Number(r.NETO_ESTIMADO)));
      });
    } else { // día abierto: cálculo en vivo con el % de cada ruta
      cajaRutas_(dias[f]).forEach(function (r) {
        const p = pctRuta(r.route);
        ops += r.ops;
        vol[r.from] = r2_((vol[r.from] || 0) + r.vol);
        est[r.from] = r2_((est[r.from] || 0) + r.vol * p / 100);
        net[r.from] = r2_((net[r.from] || 0) + r.vol * p / 100 - r.cost);
      });
    }
    return { date: f, closed: rows.length > 0, closedAt: at, ops: ops, pct: pct, vol: vol, est: est, net: net };
  });

  const rows = cierres[fecha] || [], d = dias[fecha];
  const cerradoPct = {}; rows.forEach(function (r) { cerradoPct[r.RUTA] = Number(r.PCT_TRABAJO); });
  const closed = rows.length ? {
    at: rows[0].CERRADO_EN, note: String(rows[0].NOTA || ''),
    ops: rows.reduce(function (n, r) { return n + (Number(r.OPS) || 0); }, 0),
    paid: rows.reduce(function (n, r) { return n + (Number(r.PAGADAS) || 0); }, 0)
  } : null;
  const rutas = cajaRutas_(d).map(function (r) {
    return Object.assign(r, { pct: cerradoPct[r.route] !== undefined ? cerradoPct[r.route] : pctRuta(r.route) });
  });
  const lista = d.lista.slice().sort(function (p, q) { return new Date(q.o.FECHA) - new Date(p.o.FECHA); }).slice(0, 300).map(function (x) {
    const o = x.o, c = o.COSTO_REAL;
    return { id: o.ID_OP, date: o.FECHA, rev: o.REV_NOMBRE, route: o.RUTA, send: x.envio, pay: Number(o.A_PAGAR_DESTINATARIO), currency: o.MONEDA_DESTINO, status: o.ESTADO, cost: r2_(x.costo), costCustom: !(c === '' || c === undefined || c === null) };
  });
  return { ok: true, date: fecha, today: fechas[0], pct: pctDef, closed: closed, routes: rutas, ops: lista, history: history };
}

/** Cierra la caja de un día: guarda una fila por ruta en la hoja "Cierres". Si ya estaba cerrado, la reemplaza (re-cierre). */
function adminCloseDay_(b) {
  const fechas = cajaFechas_();
  const fecha = fechas.indexOf(String(b.date || '')) >= 0 ? String(b.date) : fechas[0];
  const general = Number(b.pct), pcts = (b.pcts && typeof b.pcts === 'object') ? b.pcts : {};
  if (!isFinite(general) || general < 0 || general > 100) fail_('El % de trabajo debe estar entre 0 y 100');
  Object.keys(pcts).forEach(function (k) { const v = Number(pcts[k]); if (!isFinite(v) || v < 0 || v > 100) fail_('El % de trabajo de ' + k + ' debe estar entre 0 y 100'); });
  const nota = limpio_(b.note, 200);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const rutas = cajaRutas_(cajaAgrupar_(leerUlt_('Operaciones', ULT_OPS_ADM), [fecha])[fecha]);
    if (!rutas.length) fail_('No hay operaciones ese día para cerrar');
    const s = sh_('Cierres');
    leer_('Cierres').filter(function (r) { return expiryStr_(r.FECHA) === fecha; })
      .map(function (r) { return r._fila; }).sort(function (p, q) { return q - p; })
      .forEach(function (f) { s.deleteRow(f); }); // quita el cierre anterior del mismo día (de abajo hacia arriba)
    memoLimpiar_('Cierres');
    const ahora = new Date();
    let total = 0;
    const props = PropertiesService.getScriptProperties(), guardados = cajaPctsLeer_();
    rutas.forEach(function (r) {
      const pct = pcts[r.route] !== undefined ? Number(pcts[r.route]) : general;
      const gen = r2_(r.vol * pct / 100); total += gen; guardados[r.route] = pct;
      // VOLUMEN_ORIGEN = lo que los revendedores te envían (no lo que cobran a sus clientes). MARGEN_PROM_PCT ya no se usa.
      add_('Cierres', { FECHA: fecha, RUTA: r.route, OPS: r.ops, PAGADAS: r.paid, PENDIENTES: r.pending, VOLUMEN_ORIGEN: r.vol, MONEDA_ORIGEN: r.from, PAGADO_DESTINO: r.pay, MONEDA_DESTINO: r.to, MARGEN_PROM_PCT: '', PCT_TRABAJO: pct, GENERADO_ESTIMADO: gen, CERRADO_EN: ahora, NOTA: nota, COSTOS: r.cost, NETO_ESTIMADO: r2_(gen - r.cost) });
    });
    props.setProperty('CAJA_PCT', String(general));
    props.setProperty('CAJA_PCTS', JSON.stringify(guardados));
    aud_('admin', 'CAJA_CIERRE', fecha + ' pct=' + general + ' rutas=' + rutas.length + (nota ? ' ' + nota : ''));
  } finally { lock.releaseLock(); }
  return { ok: true };
}

/* ============ AVISOS, COMPROBANTES Y LIMPIEZA DE PAGADAS ============ */

/** Crea la hoja o las columnas nuevas si faltan (así no hace falta volver a ejecutar setup para que funcione). */
function asegurar_(n) {
  if (MEMO_['_ok_' + n]) return;
  const ss = SpreadsheetApp.getActive(), h = HOJAS[n];
  let sh = ss.getSheetByName(n);
  if (!sh) { sh = ss.insertSheet(n); sh.getRange(1, 1, 1, h.length).setValues([h]); sh.setFrozenRows(1); sh.getRange(1, 1, 1, h.length).setFontWeight('bold'); memoLimpiar_(n); }
  else if (sh.getLastColumn() < h.length) { sh.getRange(1, 1, 1, h.length).setValues([h]); sh.getRange(1, 1, 1, h.length).setFontWeight('bold'); memoLimpiar_(n); }
  MEMO_['_ok_' + n] = 1;
}

/** Deja un aviso dentro del sistema. Nunca rompe la operación que lo origina. */
function avisoNuevo_(tipo, para, titulo, texto, ref) {
  try {
    asegurar_('Avisos');
    add_('Avisos', { ID: 'AV-' + Utilities.getUuid().slice(0, 8).toUpperCase(), FECHA: new Date(), TIPO: tipo, PARA: para, TITULO: limpio_(titulo, 90), TEXTO: limpio_(texto, 300), REF: limpio_(ref, 40) });
  } catch (e) { Logger.log(e); }
}
/** Últimos 30 avisos de un destinatario: 'ADMIN' o el ID de un revendedor (estos también reciben los de TODOS). */
function avisosOut_(para) {
  try {
    if (!SpreadsheetApp.getActive().getSheetByName('Avisos')) return [];
    return leerUlt_('Avisos', 150).filter(function (a) { return a.PARA === para || (para !== 'ADMIN' && a.PARA === 'TODOS'); })
      .slice(-30).reverse().map(function (a) { return { id: a.ID, date: a.FECHA, type: a.TIPO, title: a.TITULO, text: a.TEXTO, ref: a.REF }; });
  } catch (e) { Logger.log(e); return []; }
}

/** Carpeta privada de Drive donde se guardan los comprobantes (solo se leen a través de esta API, con sesión). */
function carpetaComp_() {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('COMP_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { } }
  const f = DriveApp.createFolder('BRIDIGI Comprobantes');
  p.setProperty('COMP_FOLDER', f.getId());
  return f;
}
/** quien: 'rev' (comprobante del revendedor al mayorista) o 'adm' (comprobante del mayorista al destinatario). */
function subirComp_(quien, b, revId) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+\/=]+)$/.exec(String(b.data || ''));
  if (!m) fail_('La imagen no es válida. Usa una foto o captura (JPG, PNG o WEBP).');
  if (m[2].length > 4200000) fail_('La imagen es muy pesada. Toma una captura más pequeña.');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    asegurar_('Operaciones');
    const op = leer_('Operaciones').find(function (o) { return o.ID_OP === String(b.id || ''); });
    if (!op || (revId && op.REV_ID !== revId)) fail_('Operación no encontrada');
    const ext = m[1] === 'image/png' ? '.png' : m[1] === 'image/webp' ? '.webp' : '.jpg';
    const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], op.ID_OP + '-' + (quien === 'rev' ? 'revendedor' : 'mayorista') + '-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd-HHmmss') + ext);
    const file = carpetaComp_().createFile(blob);
    const campo = quien === 'rev' ? 'COMP_REV' : 'COMP_ADM', previo = String(op[campo] || '');
    set_('Operaciones', op._fila, quien === 'rev' ? { COMP_REV: file.getId(), COMP_REV_FECHA: new Date() } : { COMP_ADM: file.getId(), COMP_ADM_FECHA: new Date() });
    if (previo) { try { DriveApp.getFileById(previo).setTrashed(true); } catch (e) { } } // reemplaza el anterior
    aud_(quien === 'rev' ? op.REV_ID : 'admin', 'COMPROBANTE_' + quien.toUpperCase(), op.ID_OP);
    if (quien === 'rev') {
      avisoNuevo_('COMPROBANTE', 'ADMIN', 'Comprobante de ' + op.REV_NOMBRE, 'Subió el comprobante de su pago de la operación ' + op.ID_OP + '. Verifícalo.', op.ID_OP);
      avisar_('BRIDIGI · Comprobante ' + op.ID_OP, op.REV_NOMBRE + ' subió el comprobante de su pago de la operación ' + op.ID_OP + '.');
    } else {
      avisoNuevo_('COMPROBANTE', op.REV_ID, 'Comprobante de pago · ' + op.ID_OP, 'Ya está el comprobante del pago al destinatario. Descárgalo y envíaselo a tu cliente.', op.ID_OP);
    }
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function verComp_(b, revId) { // b.which: 'rev' o 'adm' (de quién es el comprobante)
  const op = leer_('Operaciones').find(function (o) { return o.ID_OP === String(b.id || ''); });
  if (!op || (revId && op.REV_ID !== revId)) fail_('Operación no encontrada');
  const fid = String((b.which === 'adm' ? op.COMP_ADM : op.COMP_REV) || '');
  if (!fid) fail_('Todavía no hay comprobante');
  let blob;
  try { blob = DriveApp.getFileById(fid).getBlob(); } catch (e) { fail_('No se pudo abrir el comprobante'); }
  return { ok: true, dataUrl: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
}
function subirCompRev_(b, s) { return subirComp_('rev', b, s.rev.ID); }
function verCompRev_(b, s) { return verComp_(b, s.rev.ID); }
function subirCompAdm_(b) { return subirComp_('adm', b, null); }
function verCompAdm_(b) { return verComp_(b, null); }

const DIA_MS = 86400000, VISIBLE_DIAS = 2, HIST_DIAS = 3;
/** Dónde se muestra una operación pagada: 'visible' (Por pagar → Últimas operaciones), 'hist' (Historial) o 'fuera' (ya no sale en la app, sigue en la hoja).
 *  Sin tocar: 2 días visible desde el pago. Al pasar al historial (a mano o solo) se queda 3 días. */
function histInfo_(o, ahora) {
  const raw = o.OCULTA, pago = o.FECHA_PAGO ? new Date(o.FECHA_PAGO).getTime() : (o.FECHA ? new Date(o.FECHA).getTime() : ahora);
  let desde = null;
  if (raw instanceof Date) desde = raw.getTime();
  else if (String(raw || '').trim()) { const t = new Date(raw).getTime(); desde = isFinite(t) ? t : pago; } // 'SI' o texto viejo: cuenta desde el pago
  if (desde === null) { desde = pago + VISIBLE_DIAS * DIA_MS; if (ahora < desde) return { donde: 'visible', desde: desde }; }
  return { donde: ahora - desde < HIST_DIAS * DIA_MS ? 'hist' : 'fuera', desde: desde };
}

/** Manda al HISTORIAL las operaciones YA PAGADAS (ids o todas), o vacía el historial (clearHist) (ids o todas). No borra nada de la hoja:
 *  la Caja, los cierres, los bonos y el historial del revendedor siguen igual. */
function adminHideOps_(b) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    asegurar_('Operaciones');
    const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 300) : [];
    if (!b.all && !b.clearHist && !ids.length) fail_('No hay operaciones para quitar');
    const ahora = Date.now(), vaciar = !!b.clearHist;
    const ops = leerUlt_('Operaciones', ULT_OPS_ADM).filter(function (o) {
      if (o.ESTADO !== 'PAGADA') return false;
      const donde = histInfo_(o, ahora).donde;
      if (vaciar) return donde === 'hist';
      return donde === 'visible' && (b.all || ids.indexOf(o.ID_OP) >= 0);
    });
    if (!ops.length) return { ok: true, hidden: 0 };
    const col = HOJAS.Operaciones.indexOf('OCULTA') + 1, s = sh_('Operaciones');
    const min = ops.reduce(function (m, o) { return Math.min(m, o._fila); }, 1e9), max = ops.reduce(function (m, o) { return Math.max(m, o._fila); }, 0);
    const rng = s.getRange(min, col, max - min + 1, 1), vals = rng.getValues();
    const marca = vaciar ? new Date(2000, 0, 1) : new Date(); // fecha en que pasó al historial (o una vieja para vaciarlo)
    ops.forEach(function (o) { vals[o._fila - min][0] = marca; });
    rng.setValues(vals); memoLimpiar_('Operaciones');
    aud_('admin', vaciar ? 'HISTORIAL_VACIADO' : 'OPS_AL_HISTORIAL', ops.length + (vaciar ? ' quitadas del historial' : ' pagadas enviadas al historial'));
    return { ok: true, hidden: ops.length };
  } finally { lock.releaseLock(); }
}

/* ============================ BONOS ============================ */

const BONUS_VACIO = { enabled: false, currency: 'USD', tiers: [], message: '' };

/** Lo puede leer cualquier sesión válida (revendedor o administrador). */
function getBonus_(b) {
  const raw = b.token && CacheService.getScriptCache().get('t_' + b.token);
  if (!raw) fail_('Tu sesión venció. Entra de nuevo.', 'SESION');
  const s = JSON.parse(raw);
  if (s.role === 'rev') sesion_(b.token, 'rev'); // revalida suspensión/vencimiento
  return { ok: true, bonus: bonusLeer_() };
}
function bonusLeer_() {
  const raw = PropertiesService.getScriptProperties().getProperty('BONUS_CONFIG');
  try { return raw ? JSON.parse(raw) : BONUS_VACIO; } catch (e) { return BONUS_VACIO; }
}
function adminSaveBonus_(b) {
  const x = b.bonus || {};
  const tiers = (Array.isArray(x.tiers) ? x.tiers : []).slice(0, 8)
    .map(function (t) { return { ops: Math.floor(Number(t.ops)), bonus: r2_(Number(t.bonus)) }; })
    .filter(function (t) { return t.ops >= 1 && t.bonus > 0; })
    .sort(function (p, q) { return p.ops - q.ops; });
  const cur = String(x.currency || 'USD').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) || 'USD';
  const clean = { enabled: !!x.enabled, currency: cur, tiers: tiers, message: limpio_(x.message, 120) };
  PropertiesService.getScriptProperties().setProperty('BONUS_CONFIG', JSON.stringify(clean));
  aud_('admin', 'BONOS', JSON.stringify(clean));
  return { ok: true, bonus: clean };
}

/* ============================ UTILIDADES ============================ */

function sh_(n) {
  const s = SpreadsheetApp.getActive().getSheetByName(n);
  if (!s) throw new Error('Falta la hoja ' + n + '. Ejecuta setup().');
  return s;
}
function filas_(h, v, desde) {
  const out = [];
  v.forEach(function (f, i) {
    if (!f.some(function (x) { return x !== ''; })) return;
    const o = { _fila: desde + i };
    h.forEach(function (k, j) { o[k] = f[j]; });
    out.push(o);
  });
  return out;
}
/** Toda la hoja. Si ya se leyó en esta ejecución, devuelve la lectura guardada. */
function leer_(n) {
  if (MEMO_[n]) return MEMO_[n];
  const v = sh_(n).getDataRange().getValues();
  const h = v.shift();
  return (MEMO_[n] = filas_(h, v, 2));
}
/** Solo las últimas `max` filas (las hojas crecen sin parar; así cada consulta cuesta lo mismo). */
function leerUlt_(n, max) {
  const key = n + '#' + max;
  if (MEMO_[key]) return MEMO_[key];
  const s = sh_(n), last = s.getLastRow(), cols = s.getLastColumn();
  if (last < 2) return (MEMO_[key] = []);
  const h = s.getRange(1, 1, 1, cols).getValues()[0];
  const desde = Math.max(2, last - max + 1);
  return (MEMO_[key] = filas_(h, s.getRange(desde, 1, last - desde + 1, cols).getValues(), desde));
}
function memoLimpiar_(n) { Object.keys(MEMO_).forEach(function (k) { if (k === n || k.indexOf(n + '#') === 0) delete MEMO_[k]; }); }
function add_(n, obj) { sh_(n).appendRow(HOJAS[n].map(function (k) { return obj[k] === undefined ? '' : obj[k]; })); memoLimpiar_(n); }
function set_(n, fila, obj) {
  const s = sh_(n);
  Object.keys(obj).forEach(function (k) { s.getRange(fila, HOJAS[n].indexOf(k) + 1).setValue(obj[k]); });
  memoLimpiar_(n);
}
function cfg_(k) {
  const f = leer_('Config').find(function (r) { return r.CLAVE === k; });
  return f ? f.VALOR : '';
}
function aud_(actor, accion, detalle) { add_('Auditoria', { FECHA: new Date(), ACTOR: actor, ACCION: accion, DETALLE: detalle }); }
function avisar_(asunto, cuerpo) {
  try { const to = String(cfg_('ADMIN_EMAIL') || '').trim(); if (to) MailApp.sendEmail(to, asunto, cuerpo); } catch (e) { Logger.log(e); }
}
function hash_(v) {
  const salt = PropertiesService.getScriptProperties().getProperty('SALT') || '';
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(v).trim().toUpperCase() + '|' + salt, Utilities.Charset.UTF_8)
    .map(function (x) { return (x < 0 ? x + 256 : x).toString(16).padStart(2, '0'); }).join('');
}
function genLicencia_() {
  const h = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toUpperCase();
  return 'REV-' + h.slice(0, 4) + '-' + h.slice(4, 8) + '-' + h.slice(8, 12);
}
function r2_(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
function esSi_(v) { return String(v).trim().toUpperCase() === 'SI'; }
function limpio_(v, max) { return String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max); }
function expiryStr_(v) {
  if (!v) return '';
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v).slice(0, 10);
}
function venceFecha_(v) { return new Date(expiryStr_(v) + 'T23:59:59'); }
function vigente_(v) { return !v || venceFecha_(v).getTime() >= Date.now(); }
function userOut_(r) { return { id: r.ID, name: r.NOMBRE, whatsapp: String(r.WHATSAPP || ''), expiry: expiryStr_(r.VENCE) }; }
function rateOut_(t) {
  return {
    id: t.ID, from: t.ORIGEN, to: t.DESTINO, fromName: t.PAIS_ORIGEN, toName: t.PAIS_DESTINO, base: Number(t.TASA_BASE) || 0,
    op: String(t.OPERACION).toLowerCase() === 'div' ? 'div' : 'mul', min: Number(t.MINIMO) || 0, maxMargin: Number(t.MAX_MARGEN_PCT) || 0, updated: t.ACTUALIZADA
  };
}
function opOut_(o) {
  return {
    id: o.ID_OP, date: o.FECHA, revId: o.REV_ID, rev: o.REV_NOMBRE, route: o.RUTA, amount: Number(o.MONTO_ORIGEN), base: Number(o.TASA_BASE),
    applied: Number(o.TASA_REV), margin: Number(o.MARGEN_PCT), pay: Number(o.A_PAGAR_DESTINATARIO), currency: o.MONEDA_DESTINO,
    profit: Number(o.GANANCIA_REV), client: o.CLIENTE, recipient: o.DESTINATARIO_DATOS, payRef: o.REF_PAGO_CLIENTE, status: o.ESTADO,
    paidRef: o.REF_PAGO, paidDate: o.FECHA_PAGO, note: o.NOTA,
    proofRev: !!o.COMP_REV, proofRevDate: o.COMP_REV_FECHA || '', proofAdm: !!o.COMP_ADM, proofAdmDate: o.COMP_ADM_FECHA || ''
  };
}
/** Lo que ve el administrador de una operación: cuánto te envía el revendedor y cuánto pagas. Incluye margen y ganancia del revendedor (control). */
function admOpOut_(o, kinds) {
  return {
    id: o.ID_OP, date: o.FECHA, rev: o.REV_NOMBRE, revId: o.REV_ID, verified: o.VERIFICADA || '', route: o.RUTA, send: envioOp_(o, kinds),
    amount: Number(o.MONTO_ORIGEN), margin: Number(o.MARGEN_PCT), applied: Number(o.TASA_REV), base: Number(o.TASA_BASE),
    profit: Number(o.GANANCIA_REV), fee: r2_(Number(o.MONTO_ORIGEN) - envioOp_(o, kinds)),
    pay: Number(o.A_PAGAR_DESTINATARIO), currency: o.MONEDA_DESTINO, client: o.CLIENTE, recipient: o.DESTINATARIO_DATOS,
    payRef: o.REF_PAGO_CLIENTE, status: o.ESTADO, paidRef: o.REF_PAGO, paidDate: o.FECHA_PAGO,
    proofRev: !!o.COMP_REV, proofRevDate: o.COMP_REV_FECHA || '', proofAdm: !!o.COMP_ADM, proofAdmDate: o.COMP_ADM_FECHA || ''
  };
}
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

/* ===== Aviso completo al administrador (Telegram + correo) ===== */
// En la hoja Config agrega: TELEGRAM_TOKEN, TELEGRAM_CHAT_ID (y ADMIN_EMAIL para el correo).
function htmlEsc_(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function notificarCotizacion_(o, envio, origen) {
  const com = r2_(o.MONTO_ORIGEN - envio), e = htmlEsc_;
  const t = '<b>🔔 NUEVA COTIZACIÓN ' + o.ID_OP + '</b>\n' +
    '<b>Revendedor: ' + e(o.REV_NOMBRE) + '</b>\nRuta: ' + e(o.RUTA) + '\nCliente: ' + e(o.CLIENTE) + '\n\n' +
    '<b>Cotizó (paga su cliente): ' + o.MONTO_ORIGEN + ' ' + origen + '</b>\n' +
    '<b>% al cliente: ' + o.MARGEN_PCT + '%</b>\nTasa base: ' + o.TASA_BASE + ' · tasa al cliente: ' + o.TASA_REV + '\n' +
    '<b>Debe enviarte: ' + envio + ' ' + origen + '</b>\n' +
    '<b>PAGAR al destinatario: ' + o.A_PAGAR_DESTINATARIO + ' ' + o.MONEDA_DESTINO + '</b>\n' +
    '<b>Comisión ganada (ya descontada): ' + com + ' ' + origen + '</b> (≈ ' + o.GANANCIA_REV + ' ' + o.MONEDA_DESTINO + ')\n' +
    '\n' +
    'Destinatario: ' + e(o.DESTINATARIO_DATOS);
  telegram_(t);
  try { const to = String(cfg_('ADMIN_EMAIL') || '').trim(); if (to) MailApp.sendEmail({ to: to, subject: 'BRIDIGI · Cotización ' + o.ID_OP + ' · ' + o.REV_NOMBRE, htmlBody: t.replace(/\n/g, '<br>') }); } catch (err) { Logger.log(err); }
}
function telegram_(texto, prueba) {
  try {
    if (!prueba && !esSi_(cfg_('TELEGRAM_ACTIVO'))) return false;
    const token = String(cfg_('TELEGRAM_TOKEN') || '').trim(), chat = String(cfg_('TELEGRAM_CHAT_ID') || '').trim();
    if (token && chat) return UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', { method: 'post', payload: { chat_id: chat, text: texto, parse_mode: 'HTML' }, muteHttpExceptions: true }).getResponseCode() === 200;
  } catch (err) { Logger.log(err); }
  return false;
}
/** Ejecútala una vez a mano: pide el permiso y manda un mensaje de prueba. */
function probarTelegram() { MEMO_ = {}; telegram_('<b>✅ BRIDIGI: prueba de avisos</b>', true); }

/** Ficha de control: alertas y ganancia estimada del mayorista (% de Caja menos costo). */
function controlOps_(ops, kinds, costos, revs) {
  const pcts = cajaPctsLeer_(), def = cajaPctDef_(), rates = leer_('Tasas');
  return ops.map(function (o) {
    const x = admOpOut_(o, kinds), pct = Number(pcts[o.RUTA] === undefined ? def : pcts[o.RUTA]);
    const rev = revs.find(function (r) { return r.ID === o.REV_ID; }), rate = rates.find(function (t) { return t.ID === o.RUTA; });
    const c = calc_(Number(o.TASA_BASE), kinds[o.RUTA] || 'mul', Number(o.MONTO_ORIGEN), Number(o.MARGEN_PCT));
    x.mine = r2_(x.send * pct / 100 - costoDe_(o, costos, x.send)); x.minePct = pct;
    x.over = !!(rev && rate && x.margin > maxMargen_(rev, rate));
    x.mismatch = Math.abs(c.dest - x.pay) > 0.02 || Math.abs(c.profit - x.profit) > 0.02;
    return x;
  });
}

/** Vista por revendedor: últimas 2 semanas, siempre sus 5 más recientes y todo lo pendiente. No borra nada de la hoja. */
function historialCorto_(ops) { // ops: de la más nueva a la más antigua
  const n = {}, limite = Date.now() - 14 * DIA_MS;
  return ops.filter(function (o) {
    n[o.REV_ID] = (n[o.REV_ID] || 0) + 1;
    return o.ESTADO === 'PENDIENTE' || n[o.REV_ID] <= 5 || new Date(o.FECHA).getTime() >= limite;
  });
}
function adminVerifyOp_(b) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); MEMO_ = {};
  try {
    const op = leer_('Operaciones').find(function (o) { return o.ID_OP === String(b.id || ''); });
    if (!op || op.ESTADO !== 'PENDIENTE') fail_('Operación no disponible');
    if (!op.VERIFICADA) {
      set_('Operaciones', op._fila, { VERIFICADA: new Date() });
      aud_('admin', 'OP_VERIFICADA', op.ID_OP);
      avisoNuevo_('OPERACION', 'ADMIN', 'Por pagar ' + op.ID_OP, op.REV_NOMBRE + ' · ' + op.CLIENTE + ' · pagar ' + op.A_PAGAR_DESTINATARIO + ' ' + op.MONEDA_DESTINO, op.ID_OP);
      telegram_('<b>✅ POR PAGAR ' + op.ID_OP + '</b>\nRevendedor: ' + htmlEsc_(op.REV_NOMBRE) + '\nCliente: ' + htmlEsc_(op.CLIENTE) +
        '\n<b>PAGAR: ' + op.A_PAGAR_DESTINATARIO + ' ' + op.MONEDA_DESTINO + '</b>\n' + htmlEsc_(op.DESTINATARIO_DATOS));
    }
    return { ok: true };
  } finally { lock.releaseLock(); }
}

function cfgSet_(k, v) {
  const f = leer_('Config').find(function (r) { return r.CLAVE === k; });
  if (f) set_('Config', f._fila, { VALOR: v }); else add_('Config', { CLAVE: k, VALOR: v });
}
/** Ajustes de Telegram desde el panel. El token nunca se devuelve al navegador. */
function adminTelegram_(b) {
  MEMO_ = {};
  if (b.save) {
    cfgSet_('TELEGRAM_ACTIVO', b.active ? 'SI' : 'NO');
    cfgSet_('TELEGRAM_CHAT_ID', limpio_(b.chat, 30));
    if (b.token) cfgSet_('TELEGRAM_TOKEN', limpio_(b.token, 80));
    aud_('admin', 'TELEGRAM', b.active ? 'activo' : 'inactivo');
    MEMO_ = {};
  }
  const sent = b.test ? telegram_('<b>✅ BRIDIGI: prueba de avisos</b>', true) : null;
  return { ok: true, active: esSi_(cfg_('TELEGRAM_ACTIVO')), chat: String(cfg_('TELEGRAM_CHAT_ID') || ''), hasToken: !!cfg_('TELEGRAM_TOKEN'), sent: sent };
}
