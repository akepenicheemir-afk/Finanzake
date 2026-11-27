# Finanzake

App web para llevar tus finanzas personales completas: ingresos, gastos, presupuesto, ahorro, tarjetas de crédito y préstamos. Funciona en el teléfono y en la computadora, se puede instalar como app (PWA) y funciona sin conexión.

No tiene dependencias ni pasos de compilación: son archivos HTML, CSS y JavaScript.

## Qué hace

La app arranca con lo básico: **ingresos, gastos y deudas**. **Presupuesto**, **Ahorro y metas** e **Inversiones** son módulos opcionales que se activan en *Ajustes → Más herramientas*. Si apagas uno, sus datos no se borran, solo se ocultan.

| Sección | Para qué sirve |
|---|---|
| **Inicio** | Ingresos, gastos, balance y tasa de ahorro del mes; patrimonio neto (lo que tienes menos lo que debes); alertas; gráfica de ingresos vs. gastos de 6 meses; gastos por categoría; próximos pagos; saldos de tus cuentas; evolución del patrimonio. |
| **Movimientos** | Registra gastos, ingresos, transferencias, pagos de tarjeta, pagos de préstamo, aportes y retiros de ahorro. Filtra por tipo y busca por texto. |
| **Presupuesto** | Límite mensual por categoría con avance y estado (en orden, ritmo alto, casi al límite, excedido). Comparación con la regla 50/30/20. |
| **Ahorro** | Metas con fecha objetivo, cuánto apartar al mes, ritmo actual y fecha estimada. Cobertura del fondo de emergencia (meses de gastos cubiertos). |
| **Inversiones** | Portafolio con valor actual, capital aportado, ganancia y rendimiento al año. Reparto por tipo (renta fija, ETF, fondos, acciones, Afore/PPR, cripto, inmuebles, negocio). Evolución del valor contra lo aportado. Registro de aportes, retiros y del valor que marca tu estado de cuenta, con historial. Simulador de interés compuesto con aporte mensual, rendimiento esperado, años e inflación. |
| **Deudas · Tarjetas** | Deuda, límite, utilización (saludable < 30%), disponible, fechas de corte y de pago, pago mínimo, pago para no generar intereses e interés mensual estimado. |
| **Deudas · Préstamos** | Saldo, avance, mensualidad, meses restantes, fecha de liquidación, intereses pagados y por pagar. Tabla de amortización con simulador de abonos extra a capital. |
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

### En tu computadora

```bash
python3 -m http.server 8000
# abre http://localhost:8000
```

### Publicarla con GitHub Pages

1. En GitHub: *Settings → Pages → Build and deployment → Deploy from a branch*.
2. Elige la rama y la carpeta `/ (root)`.
3. Abre la dirección que te da GitHub desde tu teléfono y usa *Agregar a pantalla de inicio* para instalarla.

### Un solo archivo

`node scripts/build-single.mjs` genera `dist/finanzake.html`, la app completa en un archivo que puedes abrir directamente en el navegador.

## Dónde se guardan tus datos

- En la versión normal, en el almacenamiento local de tu navegador (`localStorage`), solo en ese dispositivo. Exporta un respaldo de vez en cuando desde **Ajustes → Respaldo**.
- Cuando se publica como página en claude.ai, además se guardan en tu cuenta (en una sección privada solo para ti), así que puedes abrirla desde otros dispositivos.

## Archivos

```
index.html            estructura de la página
styles.css            estilos (tema claro y oscuro)
app.js                toda la lógica
sw.js                 service worker (uso sin conexión)
manifest.webmanifest  datos para instalarla como app
icon.svg              ícono
scripts/build-single.mjs  genera la versión de un solo archivo
```
