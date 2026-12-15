# Dashboard: California Housing | Inteligencia espacial y riesgo predictivo

Aplicación estática (HTML, CSS y JavaScript) publicada en GitHub Pages:
**https://bonilladavid5d-netizen.github.io/california-housing-spatial-validation/**

Muestra cómo cambia el error de tres modelos (MCO, Random Forest y Gradient Boosting) cuando se evalúan áreas censales alejadas de los datos de entrenamiento. No reentrena modelos: usa las predicciones fuera de muestra de `outputs/`.

## Vistas

| Vista | Qué permite |
|---|---|
| **Explorador** | Mapa de las 20.640 áreas o de celdas de 0,5°: valor observado, predicho, error absoluto y con signo; comparación simultánea de dos modelos con mapas sincronizados; ficha por área con los tres modelos y ambos diseños. |
| **Desempeño de modelos** | RMSE, MAE, R², mediana y P90 del error absoluto, % de áreas con error < 50.000 USD y reducción del RMSE frente a MCO, para ambos diseños; observado frente a predicho; distribución acumulada del error; importancia de variables. |
| **Validación espacial** | Asignación de los cinco folds aleatorios y espaciales; por fold, áreas de prueba, de entrenamiento y excluidas por el margen de 10 km, con conteos comparados contra la tabla original. |
| **Riesgo y error** | Sobre y subestimación; diferencia de RMSE entre Random Forest y Gradient Boosting por celda; modelo con menor error observado por celda (con soporte mínimo de 20 áreas); error por banda de valor y por fold; comparación de modelos en una celda. |

## Arquitectura

```
outputs/*.csv, data/*.csv ──► build/build_data.py ──► data/dashboard_data.json ──► navegador
   (resultados originales)      (cruce y validación)     (1 fila por área, USD)      (métricas en JS)
```

- **Preparación (Python):** `build/build_data.py` cruza `predicciones.csv`, `asignacion_folds.csv` y el CSV original por `row_id` y diseño; verifica 45 condiciones (una predicción por área y diseño, coordenadas y valores idénticos al CSV, cinco folds, RMSE iguales a `metricas.csv`, exclusiones del margen reconstruidas con la regla haversine < 10 km). Cualquier fallo detiene el script. Escribe una sola fila por área: las predicciones de ambos diseños son columnas, no filas duplicadas.
- **Transformaciones:** valores × 100.000 → USD nominales de 1990, redondeados al dólar (las métricas resultantes coinciden con `metricas.csv` con diferencias menores de 1 USD). Ninguna otra.
- **Aplicación:** `index.html`, `css/estilos.css` y módulos ES en `js/`:
  - `core.js`: funciones puras (selección, métricas, agregación por celda, segmentos, percentiles iguales a numpy). Todas las métricas se calculan sobre las áreas seleccionadas; nunca se promedian folds ni celdas.
  - `mapas.js`: Leaflet con una capa de puntos dibujada en un único canvas (sin un elemento HTML por área) y búsqueda del área bajo el cursor con una rejilla de píxeles.
  - `escalas.js`: escala secuencial para valores, divergente centrada en cero para errores con signo, categórica para modelos y folds.
  - `app.js`: estado compartido, filtros, selección cruzada y las cuatro vistas (gráficos con Apache ECharts).
- **Librerías incluidas** en `vendor/` (sin CDN): Leaflet 1.9.4 (BSD-2-Clause) y Apache ECharts 5.5.1 (Apache-2.0), descargadas del registro de npm y verificadas con su hash de integridad. Las licencias van en cada carpeta.
- **Mapa base:** teselas estándar de OpenStreetMap, sin claves. Se muestran en gris con un filtro CSS y con la atribución visible enlazada a `openstreetmap.org/copyright`. Su política de uso permite la navegación interactiva normal; no ofrece garantía de servicio y prohíbe la descarga masiva y el uso sin conexión. Si las teselas no cargan, los datos se siguen dibujando sobre fondo neutro.

## Pruebas

| Prueba | Comando | Qué comprueba |
|---|---|---|
| Construcción y validación | `python3 dashboard/build/build_data.py --check` | Las 45 condiciones de cruce y métricas, y que `data/` y `tests/fixtures.json` están al día. |
| Datos (Python) | `python3 -m unittest discover -s dashboard/tests -p 'test_*.py'` | Una fila por área, cruce por `row_id`, conversión a USD, RMSE de la tabla obligatoria, exclusiones y celdas. |
| Lógica (JavaScript) | `node dashboard/tests/run_node.mjs` o abrir `tests/index.html` en el sitio publicado | 26 pruebas: indicadores, filtros, conversiones monetarias, errores, selecciones vacías, ausencia de duplicados y coincidencia con valores calculados en numpy. |

GitHub Actions (`.github/workflows/pages.yml`) ejecuta las tres antes de cada despliegue; si alguna falla, no se publica.

## Cómo actualizar el tablero

1. Si cambian los resultados, regenera las salidas con `python3 run.py` en la raíz del repositorio.
2. Reconstruye y valida los datos del dashboard: `python3 dashboard/build/build_data.py`.
3. Ejecuta las pruebas (tabla anterior). Para revisar en local: `python3 -m http.server 8765 --directory dashboard` y abre `http://localhost:8765`.
4. Haz commit en una rama, abre un pull request y fusiónalo en `main`. El flujo de GitHub Actions vuelve a validar y publica en Pages.

## Límites de interpretación

California, 1990; medianas por área censal, no viviendas; objetivo limitado en 500.001 USD; no estima precios actuales; predicciones fuera de muestra; las comparaciones son descriptivas y no establecen superioridad estadística de ningún modelo. Las celdas de 0,5° son una agregación analítica, no límites administrativos. El “menor error observado por celda” es retrospectivo y no recomienda modelos para regiones nuevas.

## Datos y créditos

Datos: California Housing (Pace y Barry, 1997), derivados del censo de EE. UU. de 1990 y distribuidos por StatLib y scikit-learn. La documentación de scikit-learn no indica una licencia explícita para este conjunto. Trabajo original de **Andrés Gualdrón, David Bonilla y Luisa Perdomo**.
