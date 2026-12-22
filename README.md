# bridigistore · Remesas v2 — control y automatización

> **Cambio de modelo:** el sistema ya **no maneja saldos ni retiros**. El revendedor se queda su comisión al enviar al mayorista el monto de la liquidación. Las secciones de este README que hablan de saldo, retiros o "ajustar saldo" ya no aplican.

## Configuración guardada, calculadora y ganancia en reais o bs (nuevo)
- **Guardar mi configuración** (pestaña Cotizar): guarda tu tasa por ruta en tu teléfono (ej. 177) y no se mueve sola ni al recargar. Si el mayorista cambia la tasa base y tu tasa ya no entra en tu rango, la app te avisa y usa tu margen guardado. El botón *Quitar* la borra.
- **Calculadora** (pestaña Calcular): como la de clientes, con tus tasas; calcula lo que paga y recibe tu cliente, tu ganancia y lo que debes enviar al mayorista; copia la cotización para tu cliente. No registra operaciones.
- **Ver mi ganancia en:** elige reais o bs. Tu comisión nace en la moneda que paga tu cliente; la otra moneda se calcula con la tasa del mayorista (bs ÷ tasa = reais; reais × tasa = bs). Es solo visualización: el envío al mayorista no cambia.
- Todo es del lado de la app: **no hay que cambiar `Code.gs`**. Sube `index.html`, `app.js`, `styles.css` y `sw.js`.

## Avisos, comprobantes y limpieza (nuevo)
- **Campanita 🔔** (arriba, revendedor y administrador): avisos dentro del sistema. Los revendedores reciben *tasa actualizada*, *ruta nueva o activada* y *operación pagada*; el administrador recibe *nueva operación* y *comprobante subido*. Se guardan en la hoja **Avisos**.
- **Comprobantes:** el revendedor sube el comprobante de su pago al mayorista y el administrador lo ve en la operación. El administrador sube el comprobante de su pago al destinatario y el revendedor lo ve, lo descarga o lo comparte para enviárselo a su cliente. Son fotos o capturas; se guardan en la carpeta privada **BRIDIGI Comprobantes** de tu Drive y solo se abren con sesión.
- **Historial:** las pagadas pasan solas del panel *Por pagar* al **Historial** a los 2 días, o antes con 🧹 *Limpiar pagadas* (todas) o *Mandar al historial* (una). En el Historial se quedan 3 días y luego salen de la app (hay *Vaciar historial*). Las pendientes nunca se quitan. Todo sigue guardado en la hoja y la Caja, los cierres y los bonos no cambian.
- **Tasa del flyer editable:** en *Mi flyer* cada tarjeta tiene su campo *Tasa a publicar* (ej. redondear 752,40 a 753, dentro de tu margen máximo).
- **`Code.gs` cambió:** pégalo completo, ejecuta `setup` una vez (pide permiso de Drive) y publica una versión nueva.

## Cuentas del mayorista, costos y Caja (nuevo)
- Pestaña **Cuentas** (administrador): cargas las cuentas donde los revendedores te envían su parte (Pix, Zelle, transferencia…). Ellos las ven en su pestaña **Cuentas** y debajo de la liquidación al cotizar, con botón *Copiar* en cada dato.
- **Costos por operación:** en **Tasas → Cambiar tasa base** de cada ruta pones un costo % y un costo fijo. La Caja los resta para darte el neto y te dice el % mínimo para no perder.
- Pestaña **Caja**: transacciones del día con su %, bruto, costos y neto estimado, **Cerrar caja** e historial de 7 días (hoja **Cierres**).
- Cualquier país: cada ruta es un par de monedas (ej. USD→BRL, COP→VES). Crea las que necesites en **Tasas → + Nueva ruta**; el sentido contrario es otra ruta.
- **`Code.gs` cambió:** pégalo completo, ejecuta `setup` una vez y publica una versión nueva. Pasos completos en `LEEME-PASOS.md`.

## Novedades (diciembre 2026)
- **Destinatario guiado:** campos por método (Venezuela: Pago móvil y Transferencia; Brasil: Pix; otras monedas: texto libre), validación en vivo, **pegado inteligente** del mensaje del destinatario y **destinatarios guardados** en el teléfono del revendedor (el servidor no guarda esa lista).
- **Administrador:** cada dato (banco, teléfono, cédula, cuenta, titular) tiene su botón *Copiar*. Ya no se muestra cuánto ganó el revendedor; solo lo que debes pagar y lo que te debe enviar.
- **Tarjeta de comisión:** sin equivalencia en VES.
- **Más liviano:** la app no se vuelve a pintar si el servidor no trae cambios, y `Code.gs` lee solo las últimas filas de `Operaciones` y no repite lecturas dentro de una misma consulta.
- Revisa una vez la lista `BANCOS_VE` en `app.js` (los códigos se armaron de memoria).
- **`Code.gs` cambió:** pégalo completo y publica una versión nueva (*Implementar → Administrar implementaciones → editar → Nueva versión*).

## Cómo funciona (el flujo)
1. **Tú** cargas la **tasa base** de cada ruta (panel admin → Tasas).
2. El **revendedor** cotiza con su margen, cobra a su cliente y **registra la operación** (con los datos del destinatario).
3. A ti te llega un **aviso** (correo + alerta sonora/vibración) y la operación aparece en **Por pagar**, con lo que debes pagar y lo que el revendedor debe enviarte. **No ves su comisión.**
4. **Tú solo pagas** al destinatario y tocas **Marcar pagada**. Tienes botones para copiar los datos y el monto.
5. El revendedor te envía su parte y se queda su comisión. No hay saldos ni retiros ni rechazos.

### Reglas que protege el servidor (no se pueden saltar desde el celular)
- El revendedor solo puede **empeorar** la tasa para su cliente (ahí está su comisión); nunca mejorarla ni pasarse de su margen máximo (el de la ruta o el que le fijaste a él).
- Si cambias la tasa base mientras alguien cotiza, esa operación no se registra y debe cotizar de nuevo.
- Una operación **no se puede pagar dos veces**; un doble toque no crea dos operaciones.
- Licencias guardadas con hash, sesiones de 6 horas, bloqueo tras 5 intentos fallidos.
- **Suspender o vencer una licencia corta la sesión al instante.**
- Todo queda en las hojas `Operaciones` y `Auditoria`.

## Liquidación y bonos (nuevo)
- **Liquidación:** el cotizador muestra *Cliente paga*, *Tu comisión* y **Debes enviar al mayorista** (monto × (1 − margen)), con botón *Copiar liquidación*. El administrador ve en cada operación cuánto debe recibir y el total *Por recibir de revendedores*.
- **Progreso:** el revendedor ve *Tu mes* (operaciones pagadas, barra hacia el próximo bono, comisión, mes pasado).
- **Bonos:** pestaña **Bonos** del administrador: activa/desactiva, moneda, niveles (operaciones del mes → bono), mensaje de motivación y ranking con botón *Acreditar bono*.
- Requiere pegar código en el servidor: ver `SERVIDOR-BONOS.md`.

## Instalación (unos 10 minutos)
1. Crea una hoja de cálculo nueva en Google Sheets → **Extensiones → Apps Script**.
2. Borra lo que haya y pega todo `Code.gs`. En **Configuración del proyecto** pon la zona horaria *America/Caracas*.
3. Arriba, elige la función **`setup`** y pulsa **Ejecutar** (acepta los permisos). Se crean las hojas.
4. En la función `definirPinAdmin`, cambia `ESCRIBE_AQUI_TU_PIN` por tu PIN (mínimo 6 caracteres), elige esa función y pulsa **Ejecutar**. **Luego borra el PIN del código.**
5. (Recomendado) Elige **`instalarAutomatizaciones`** y Ejecutar: te llega un resumen cada día a las 8 am.
6. En la hoja **Config** escribe tu correo en `ADMIN_EMAIL` (avisos) y tu WhatsApp en `ADMIN_WHATSAPP` (con código de país, solo números).
7. **Implementar → Nueva implementación → Aplicación web** · Ejecutar como: *Yo* · Quién tiene acceso: *Cualquier persona*. Copia la URL que termina en `/exec`.
8. Abre `config.js` y pega esa URL en `API_URL`.
9. Sube estos archivos a tu hosting (GitHub Pages, Netlify…): `index.html, styles.css, app.js, config.js, logo.svg, sw.js, manifest.webmanifest` y los 4 iconos `.png`.
10. Abre la página → pestaña **Administrador** → tu PIN → **Tasas** (escribe la tasa base y activa la ruta) → **Revendedores → Nuevo** (te muestra su código una sola vez; envíaselo por WhatsApp desde ahí).

Si cambias `Code.gs` después: **Implementar → Administrar implementaciones → editar → Nueva versión**.

## Uso diario
- **Por pagar:** copia los datos, paga, toca *Marcar pagada* (pon la referencia si quieres).
- **Revendedores:** *Editar / renovar* (+30 días), suspender, regenerar código o fijar su comisión máxima (queda auditado).
- **Tasas:** cambiar la tasa base es un toque; los revendedores la ven en menos de 1 minuto.

## Cómo se calcula (por ruta)
- *Multiplicar* (ej. BRL→VES, tasa 8,5): el cliente recibe `monto × tasa × (1 − margen)`.
- *Dividir* (ej. VES→BRL, tasa 8,5): el cliente recibe `monto ÷ (tasa × (1 + margen))`.
- La comisión del revendedor es lo que cobra de más a su cliente; él se la queda al enviarte su parte. Tú pagas al destinatario lo que ve el cliente.
- Redondeo a 2 decimales, igual en pantalla y en el servidor.

## Límites a tener en cuenta
- Google Sheets rinde bien con decenas de revendedores y miles de operaciones. Si crece mucho, conviene migrar a una base de datos.
- El sistema **no mueve dinero**: registra, calcula y controla. Los pagos los haces tú por tu banco.
- No se incluyó el directorio de remeseros ni el catálogo de servicios del prototipo anterior (eran datos de ejemplo). Se pueden añadir después.
