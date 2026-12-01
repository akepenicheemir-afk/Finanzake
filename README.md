# Finanzake

App web para llevar tus finanzas personales completas: ingresos, gastos, presupuesto, ahorro, tarjetas de crédito y préstamos. Funciona en el teléfono y en la computadora, se puede instalar como app (PWA) y funciona sin conexión.

No tiene dependencias ni pasos de compilación: son archivos HTML, CSS y JavaScript.

## Qué hace

La app arranca con lo básico: **ingresos, gastos y deudas**. **Presupuesto**, **Ahorro y metas** e **Inversiones** son módulos opcionales que se activan en *Ajustes → Más herramientas*. Si apagas uno, sus datos no se borran, solo se ocultan.

| Sección | Para qué sirve |
|---|---|
| **Inicio** | **Por atender**: cortes por registrar, pagos de tarjeta y préstamo que vencen y fijos que tocan, con su botón para registrarlos. Además: Ingresos, gastos, balance y tasa de ahorro del mes; patrimonio neto (lo que tienes menos lo que debes); alertas; gráfica de ingresos vs. gastos de 6 meses; gastos por categoría; próximos pagos; saldos de tus cuentas; evolución del patrimonio. |
| **Fijos** | Nómina e ingresos fijos, y gastos fijos (luz, agua, internet, renta, suscripciones), cada uno diario, semanal, quincenal, mensual o bimestral. Muestra cuánto entra y sale al mes, cuánto se va en deudas y cuánto te queda libre. Avisa cuándo toca cada uno y lo registras con un toque (o lo omites). |
| **Movimientos** | Registra gastos, ingresos, transferencias, pagos de tarjeta, pagos de préstamo, aportes y retiros de ahorro. Filtra por tipo y busca por texto. |
| **Presupuesto** | Límite mensual por categoría con avance y estado (en orden, ritmo alto, casi al límite, excedido). Comparación con la regla 50/30/20. |
| **Ahorro** | Metas con fecha objetivo, cuánto apartar al mes, ritmo actual y fecha estimada. Cobertura del fondo de emergencia (meses de gastos cubiertos). |
| **Inversiones** | Portafolio con valor actual, capital aportado, ganancia y rendimiento al año. Reparto por tipo (renta fija, ETF, fondos, acciones, Afore/PPR, cripto, inmuebles, negocio). Evolución del valor contra lo aportado. Registro de aportes, retiros y del valor que marca tu estado de cuenta, con historial. Simulador de interés compuesto con aporte mensual, rendimiento esperado, años e inflación. |
| **Deudas · Tarjetas** | Deuda, límite, utilización y disponible. En cada corte registras lo que dice tu estado de cuenta: **pago para no generar intereses**, **pago mínimo** y fecha límite. La app muestra cuánto te falta de cada uno según tus pagos, y te pregunta los montos cuando la tarjeta corta. |
| **Deudas · Préstamos** | Pagos diarios, semanales, quincenales, mensuales o bimestrales. Saldo, avance, próximo pago, pagos restantes, fecha de liquidación e intereses. Tabla de pagos con fechas reales y simulador de abonos extra a capital. |
| **Deudas · Plan de pago** | Con tu presupuesto mensual para deudas calcula cuándo quedas libre, cuántos intereses pagas y en qué orden liquidar. Compara avalancha, bola de nieve y solo pagos mínimos. |
| **Ajustes** | Cuentas, moneda, categorías propias, respaldo (exportar/importar JSON, CSV de movimientos) y borrado de datos. |

### Cómo se calculan los saldos

- **Cuentas y metas**: saldo inicial + entradas − salidas.
- **Tarjetas**: deuda inicial + compras con la tarjeta − pagos a la tarjeta. Una compra con tarjeta cuenta como gasto del mes; el pago de la tarjeta no se cuenta otra vez como gasto.
- **Inversiones**: valor = último valor que registraste + aportes − retiros posteriores. La ganancia es el valor menos lo aportado. El rendimiento al año usa el método de Dietz modificado: cada aporte o retiro cuenta solo por el tiempo que estuvo invertido. Necesita 90 días de historial.
- **Préstamos**: cada pago se divide en interés (según los días transcurridos y la tasa anual) y capital.
- **Plan de deudas**: simulación mes a mes; cada deuda genera interés, se cubren los mínimos y el resto va a la deuda prioritaria (mayor tasa en avalancha, menor saldo en bola de nieve).

Las proyecciones son estimaciones: tu banco puede calcular intereses, IVA y pagos mínimos de otra forma. Revisa tu estado de cuenta.

## Usarla

La app se abre vacía, lista para tus datos. Elige tu moneda y sigue los **Primeros pasos** de Inicio: tu cuenta o efectivo, tus tarjetas y préstamos (opcionales) y tu primer movimiento. Si quieres ver cómo funciona antes, usa *Ver con datos de ejemplo* y luego *Empezar desde cero*.

### Publicarla en Vercel con Neon (recomendado)

Así tus datos viven en una base de datos Postgres de Neon, protegidos con contraseña, y los ves igual en el teléfono y en la computadora.

1. Entra a [vercel.com](https://vercel.com) con tu cuenta de GitHub.
2. **Add New → Project**, importa el repositorio **Finanzake**. En *Framework Preset* deja **Other**, sin comandos de build. Pulsa **Deploy**.
3. En el proyecto: **Storage → Create Database → Neon**. Acepta, elige la región más cercana y conecta la base al proyecto. Esto crea la variable `DATABASE_URL`.
4. **Settings → Environment Variables**: agrega `APP_PASSWORD` con tu contraseña (mínimo 8 caracteres; mejor 12 o más). Opcional: `SESSION_SECRET` con un texto largo al azar.
5. **Deployments**, menú `⋯` del último despliegue, **Redeploy**, para que tome las variables.
6. Abre `https://<tu-proyecto>.vercel.app`, entra con tu contraseña y, en Chrome de Android, usa **⋮ → Instalar app**.

Para cambiar la contraseña, edita `APP_PASSWORD` y vuelve a desplegar: las sesiones abiertas se cierran.

**Avisos en el teléfono**
- En la app: *Ajustes → Avisos en tu teléfono → Activar avisos* (Chrome te pide permiso).
- Vercel Cron llama a `/api/cron` todos los días a las 14:00 UTC (8:00 a. m. en la Ciudad de México). La app avisa si cortó una tarjeta (para registrar cuánto pagar), si un pago de tarjeta vence en 2 días u hoy, si toca un préstamo, un gasto fijo o la nómina.
- Las llaves para firmar los avisos (VAPID) se crean solas y se guardan en Neon. No tienes que configurarlas.
- Opcional: agrega `CRON_SECRET` en Vercel para que solo Vercel pueda disparar los avisos. Sin ella tampoco se filtran datos y un aviso no se repite el mismo día.

**Cómo funciona**
- La app llama a funciones en `/api` que guardan tus datos en la tabla `fz_state` de Neon. Las tablas se crean solas la primera vez.
- Cada vez que guardas, la versión anterior pasa a `fz_state_history` (se conservan las últimas 60). Se pueden restaurar desde *Ajustes → Versiones guardadas*.
- La sesión es una cookie `HttpOnly` firmada que dura 30 días. Tras 8 contraseñas incorrectas en 15 minutos se bloquean los intentos desde esa red.
- Si guardas desde dos dispositivos a la vez, la app te pregunta qué versión conservar.
- Sin internet sigue funcionando con la copia del dispositivo y sube los cambios al reconectar.

### Publicarla con GitHub Pages (sin servidor)

1. En GitHub: *Settings → Pages → Build and deployment → Deploy from a branch*.
2. Elige la rama y la carpeta `/ (root)`.
3. Abre la dirección desde tu teléfono y usa *Agregar a pantalla de inicio*.

En este modo los datos se guardan solo en ese dispositivo.

### En tu computadora

```bash
npm install
# con un Postgres local:
FZ_TEST_PG=postgresql://usuario@localhost:5432/finanzake APP_PASSWORD=una-clave-larga npm run dev
# con tu base de Neon:
DATABASE_URL=postgresql://... APP_PASSWORD=una-clave-larga npm run dev
```

Abre `http://localhost:3000`. Pruebas de la API: `FZ_TEST_PG=... APP_PASSWORD=... npm run test:api`.

### Un solo archivo

`npm run build:single` genera `dist/finanzake.html`, la app completa en un archivo que puedes abrir directamente en el navegador (modo local, sin servidor).

## Dónde se guardan tus datos

- **En Vercel con Neon**: en tu base de datos de Neon, más una copia en el dispositivo para usarla sin conexión. Al cerrar sesión se borra la copia del dispositivo.
- **En GitHub Pages o el archivo suelto**: en el almacenamiento del navegador (`localStorage`), solo en ese dispositivo. Exporta un respaldo de vez en cuando desde *Ajustes → Respaldo*.
- **Como página en claude.ai**: en tu cuenta de claude.ai, en una sección privada solo para ti.

## Archivos

```
index.html            estructura de la página
styles.css            estilos (tema claro y oscuro)
app.js                toda la lógica de la app
sw.js                 service worker (uso sin conexión)
manifest.webmanifest  datos para instalarla como app
icon.svg              ícono
api/                  funciones de Vercel: sesión, entrada, datos, historial, avisos y tarea diaria (Neon)
shared/schedule.js    calendario de pagos, cortes y pendientes (lo usan la app y el servidor)
vercel.json           cabeceras de seguridad y caché
scripts/              servidor local, pruebas de la API y versión de un solo archivo
```
