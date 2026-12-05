# Cambios que necesita el servidor (Code.gs) para los bonos

El zip no traía `Code.gs`, así que la app ya funciona con lo que el servidor envía hoy, pero estas dos cosas requieren pegar código en Apps Script.

## Ya funciona sin tocar el servidor
- Liquidación: "Debes enviar al mayorista" en el cotizador, en cada operación y el total "Por recibir" del administrador.
- Tarjeta "Tu mes" del revendedor (conteo de operaciones pagadas del mes, volumen, comisión, mes pasado). Se calcula con las operaciones que ya devuelve `me`.

## Falta en el servidor
1. **Guardar y leer la configuración de bonos** (acciones `getBonus` y `adminSaveBonus`).
2. **Conteo mensual por revendedor en el panel admin**: en `adminDashboard`, agrega a cada revendedor `monthOps` = número de operaciones PAGADA de ese revendedor con fecha en el mes actual.

## Código (adapta los nombres de helpers a los de tu Code.gs)
```js
const BONUS_VACIO = { enabled: false, currency: 'USD', tiers: [], message: '' };
function bonusGet_() {
  const raw = PropertiesService.getScriptProperties().getProperty('BONUS_CONFIG');
  try { return raw ? JSON.parse(raw) : BONUS_VACIO; } catch (e) { return BONUS_VACIO; }
}
function bonusSave_(b) {
  const tiers = (Array.isArray(b.tiers) ? b.tiers : []).slice(0, 8)
    .map(t => ({ ops: Math.floor(Number(t.ops)), bonus: Math.round(Number(t.bonus) * 100) / 100 }))
    .filter(t => t.ops >= 1 && t.bonus > 0).sort((a, c) => a.ops - c.ops);
  const clean = { enabled: !!b.enabled, currency: String(b.currency || 'USD').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) || 'USD', tiers: tiers, message: String(b.message || '').slice(0, 120) };
  PropertiesService.getScriptProperties().setProperty('BONUS_CONFIG', JSON.stringify(clean));
  return clean;
}
// En el router de acciones:
//   'getBonus'        -> cualquier sesión válida (revendedor o admin): responde { ok:true, bonus: bonusGet_() }
//   'adminSaveBonus'  -> solo sesión de administrador: responde { ok:true, bonus: bonusSave_(data.bonus || {}) }
```

## Decisión pendiente
Si el revendedor se queda su comisión al enviar al mayorista, el servidor **no debería** además acreditarla a su saldo al marcar pagada (se pagaría dos veces). Hoy sí la acredita; hay que quitar ese abono en `adminPayOp`.

## Supuesto
La tarjeta "Tu mes" asume que `me` devuelve todas las operaciones del revendedor (o al menos las del mes actual y el anterior).
