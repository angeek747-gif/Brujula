# ¿Cuánto es? 💱

Tasas de cambio de Venezuela al momento (Dólar BCV, Euro BCV y USDT P2P) con calculadora
multimoneda (Bs, $, €, USDT). Es una app web instalable en el teléfono (PWA) que funciona sin conexión.

## Qué trae
- **Calcular**: escribe un monto en cualquier moneda y verás el resultado al instante. Puedes copiar el monto (sin puntos de miles, listo para el banco) o un resumen para WhatsApp. También puedes invertir las monedas, limpiar y guardar montos frecuentes. El dólar se calcula a tasa BCV, USDT, promedio o una tasa propia, y avisa cuando el BCV ya publicó la tasa del día siguiente.
- **Historial**: gráficos de 7 días, 30 días y 1 año, variación diaria y semanal, mínimo y máximo, brecha USDT vs BCV y tabla de los últimos días.
- **Lista**: suma artículos y ve el total en las cuatro monedas.
- **Más**: "¿Qué me conviene pagar?" (Bs vs $/USDT con comisiones), alertas de tasa, historial de conversiones e instalación.

## Cómo se actualiza
`.github/workflows/update-rates.yml` corre cada 30 minutos en GitHub Actions y ejecuta
`scripts/update-rates.mjs`. Ese script lee bcv.org.ve y Binance P2P, con ve.dolarapi.com como respaldo.
Guarda los resultados en `data/latest.json` y `data/history.json`. GitHub Pages sirve la web tal cual, sin compilar nada.

## Pruebas
```
npm test
```
