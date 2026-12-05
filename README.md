# bridigistore · Remesas v2 — control y automatización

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
3. A ti te llega un **aviso** (correo + alerta sonora/vibración en el panel) y la operación aparece en **Por pagar**.
4. **Tú solo pagas** al destinatario y tocas **Marcar pagada**. Tienes botones para copiar los datos y el monto.
5. En ese momento la **ganancia del revendedor se acredita a su saldo** (no antes).
6. El revendedor pide un **retiro** y tú se lo pagas desde la pestaña **Retiros**.

### Reglas que protege el servidor (no se pueden saltar desde el celular)
- El revendedor solo puede **empeorar** la tasa para su cliente (ahí está su ganancia); nunca mejorarla ni pasarse del margen máximo.
- Si cambias la tasa base mientras alguien cotiza, esa operación se **rechaza** y debe cotizar de nuevo.
- Una operación o retiro **no se puede pagar dos veces**; un doble toque no crea dos operaciones.
- Licencias guardadas con hash (ni tú las puedes leer después), sesiones de 6 horas, bloqueo tras 5 intentos fallidos.
- **Suspender o vencer una licencia corta la sesión al instante.**
- Todo movimiento de dinero queda en las hojas `Operaciones`, `Movimientos`, `Retiros` y `Auditoria`.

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
- **Retiros:** igual que arriba.
- **Revendedores:** *Editar / renovar* (+30 días), suspender, regenerar código o ajustar saldo (queda auditado).
- **Tasas:** cambiar la tasa base es un toque; los revendedores la ven en menos de 1 minuto.

## Cómo se calcula (por ruta)
- *Multiplicar* (ej. BRL→VES, tasa 8,5): el cliente recibe `monto × tasa × (1 − margen)`.
- *Dividir* (ej. VES→BRL, tasa 8,5): el cliente recibe `monto ÷ (tasa × (1 + margen))`.
- Ganancia del revendedor = lo que recibiría con la tasa base − lo que recibe su cliente (en la moneda de destino). Tú pagas al destinatario lo que ve el cliente; la ganancia la liquidas después desde su saldo.
- Redondeo a 2 decimales, igual en pantalla y en el servidor.

## Límites a tener en cuenta
- Google Sheets rinde bien con decenas de revendedores y miles de operaciones. Si crece mucho, conviene migrar a una base de datos.
- El sistema **no mueve dinero**: registra, calcula y controla. Los pagos los haces tú por tu banco.
- No se incluyó el directorio de remeseros ni el catálogo de servicios del prototipo anterior (eran datos de ejemplo). Se pueden añadir después.
