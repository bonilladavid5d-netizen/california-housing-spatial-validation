// Funciones puras del dashboard (sin DOM): selección, métricas y agregaciones.
// Se usan en el navegador y en las pruebas automáticas (node o navegador).
// Todas las métricas se calculan sobre las áreas seleccionadas; nunca se promedian métricas de folds o celdas.

export const MODELOS = ["mco", "rf", "gb"];
export const NOMBRE_MODELO = { mco: "MCO", rf: "Random Forest", gb: "Gradient Boosting" };
export const DISENOS = { aleatorio_5f: "a", espacial_5f: "e" };
export const NOMBRE_DISENO = { aleatorio_5f: "Validación aleatoria", espacial_5f: "Validación espacial" };
// Intervalos [a, b) del error absoluto en USD del modelo A
export const NIVELES_ERROR = {
  todos: { etiqueta: "Todos los errores", rango: null },
  lt25: { etiqueta: "Menor que 25.000 USD", rango: [0, 25000] },
  "25a50": { etiqueta: "25.000 a 50.000 USD", rango: [25000, 50000] },
  "50a100": { etiqueta: "50.000 a 100.000 USD", rango: [50000, 100000] },
  ge100: { etiqueta: "100.000 USD o más", rango: [100000, Infinity] },
};

export const prediccion = (datos, diseno, modelo) => datos[`p_${DISENOS[diseno]}_${modelo}`];
export const folds = (datos, diseno) => datos[`fold_${DISENOS[diseno]}`];

/** Índices de las áreas que cumplen el filtro. Rango observado semiabierto [obsMin, obsMax) en USD. */
export function seleccionar(datos, filtro, diseno, modelo) {
  const { obsMin = -Infinity, obsMax = Infinity, nivelError = "todos", celda = null, fold = null } = filtro;
  const obs = datos.obs;
  const rango = NIVELES_ERROR[nivelError]?.rango ?? null;
  const p = rango ? prediccion(datos, diseno, modelo) : null;
  const f = fold != null ? folds(datos, diseno) : null;
  const salida = [];
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i];
    if (o < obsMin || o >= obsMax) continue;
    if (celda != null && datos.celda[i] !== celda) continue;
    if (f && f[i] !== fold) continue;
    if (rango) {
      const ae = Math.abs(p[i] - o);
      if (ae < rango[0] || ae >= rango[1]) continue;
    }
    salida.push(i);
  }
  return Int32Array.from(salida);
}

/** Percentil con interpolación lineal, igual que numpy.percentile por defecto. `orden` debe estar ordenado. */
export function percentil(orden, q) {
  if (!orden.length) return null;
  const h = (orden.length - 1) * (q / 100);
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, orden.length - 1);
  return orden[lo] + (h - lo) * (orden[hi] - orden[lo]);
}

/** Métricas en USD sobre los índices dados. Con n = 0 todas son null (selección vacía). */
export function metricas(obs, pred, idx) {
  const n = idx.length;
  if (n === 0) return { n: 0, rmse: null, mae: null, r2: null, sesgo: null, mediana_abs: null, p90_abs: null, pct_menor_50k: null, pct_sobre: null };
  let sse = 0, sae = 0, se = 0, so = 0, menor50 = 0, sobre = 0;
  const ae = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const i = idx[k];
    const e = pred[i] - obs[i];
    sse += e * e; sae += Math.abs(e); se += e; so += obs[i];
    ae[k] = Math.abs(e);
    if (ae[k] < 50000) menor50++;
    if (e > 0) sobre++;
  }
  const media = so / n;
  let sst = 0;
  for (let k = 0; k < n; k++) { const d = obs[idx[k]] - media; sst += d * d; }
  ae.sort();
  return {
    n, rmse: Math.sqrt(sse / n), mae: sae / n, r2: sst > 0 ? 1 - sse / sst : null, sesgo: se / n,
    mediana_abs: percentil(ae, 50), p90_abs: percentil(ae, 90), pct_menor_50k: (100 * menor50) / n, pct_sobre: (100 * sobre) / n,
  };
}

/** Tabla de métricas para los tres modelos y ambos diseños sobre la misma selección de áreas. */
export function tablaMetricas(datos, idx) {
  const filas = [];
  for (const d of Object.keys(DISENOS)) {
    const ref = metricas(datos.obs, prediccion(datos, d, "mco"), idx);
    for (const m of MODELOS) {
      const mt = m === "mco" ? ref : metricas(datos.obs, prediccion(datos, d, m), idx);
      filas.push({ diseno: d, modelo: m, ...mt, reduccion_vs_mco: m === "mco" || !ref.rmse ? null : 100 * (1 - mt.rmse / ref.rmse) });
    }
  }
  return filas;
}

/** Agregación por celda de 0,5°: n, media de las medianas observadas y, por modelo, media predicha, RMSE y sesgo. */
export function porCelda(datos, idx, diseno) {
  const nC = datos.celdas.length;
  const acc = Array.from({ length: nC }, () => ({ n: 0, so: 0, m: Object.fromEntries(MODELOS.map((x) => [x, { sp: 0, sse: 0, se: 0 }])) }));
  const preds = Object.fromEntries(MODELOS.map((m) => [m, prediccion(datos, diseno, m)]));
  for (const i of idx) {
    const a = acc[datos.celda[i]];
    a.n++; a.so += datos.obs[i];
    for (const m of MODELOS) {
      const e = preds[m][i] - datos.obs[i];
      const t = a.m[m]; t.sp += preds[m][i]; t.sse += e * e; t.se += e;
    }
  }
  return acc.map((a, c) => a.n === 0 ? null : {
    celda: c, n: a.n, obs_media: a.so / a.n,
    ...Object.fromEntries(MODELOS.flatMap((m) => [
      [`pred_media_${m}`, a.m[m].sp / a.n], [`rmse_${m}`, Math.sqrt(a.m[m].sse / a.n)], [`sesgo_${m}`, a.m[m].se / a.n]])),
  }).filter(Boolean);
}

/** Modelo con menor RMSE observado en una celda; null si el soporte es insuficiente. */
export function menorErrorObservado(fila, nMinimo) {
  if (!fila || fila.n < nMinimo) return null;
  return MODELOS.reduce((mejor, m) => (fila[`rmse_${m}`] < fila[`rmse_${mejor}`] ? m : mejor), MODELOS[0]);
}

/** Métricas por banda de valor observado [a, b) y una banda propia para el techo (500.001 USD). */
export function porSegmento(datos, idx, diseno, modelo, bandas, techo) {
  const p = prediccion(datos, diseno, modelo);
  const grupos = bandas.slice(0, -1).map((a, k) => ({ banda: [a, bandas[k + 1]], idx: [] }));
  const enTecho = { banda: [techo, techo], idx: [] };
  for (const i of idx) {
    const o = datos.obs[i];
    if (o === techo) { enTecho.idx.push(i); continue; }
    const g = grupos.find((x) => o >= x.banda[0] && o < x.banda[1]);
    if (g) g.idx.push(i);
  }
  return [...grupos, enTecho].map((g) => ({ banda: g.banda, ...metricas(datos.obs, p, g.idx) }));
}

/** Error absoluto ordenado (para distribución acumulada y cajas). */
export function erroresAbsOrdenados(datos, idx, diseno, modelo) {
  const p = prediccion(datos, diseno, modelo);
  const ae = new Float64Array(idx.length);
  for (let k = 0; k < idx.length; k++) ae[k] = Math.abs(p[idx[k]] - datos.obs[idx[k]]);
  return ae.sort();
}

/** Puntos de la distribución acumulada, muestreados para graficar. */
export function ecdf(orden, puntos = 300) {
  const n = orden.length;
  if (!n) return [];
  const salida = [];
  for (let k = 0; k <= puntos; k++) {
    const pos = Math.min(n - 1, Math.round((k / puntos) * (n - 1)));
    salida.push([orden[pos], (pos + 1) / n]);
  }
  return salida;
}

/** Resumen para diagramas de caja: [p5, p25, mediana, p75, p95]. */
export const resumenCaja = (orden) => [5, 25, 50, 75, 95].map((q) => percentil(orden, q));

/** Formato de dinero con separador de miles español fijo (5.000 USD, no 5000 USD). */
export function formatoUSD(v, { signo = false, miles = false } = {}) {
  if (v == null || Number.isNaN(v)) return "—";
  const base = miles ? Math.round(v / 1000) : Math.round(v);
  const abs = Math.abs(base).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const pre = base < 0 ? "−" : signo && base > 0 ? "+" : "";
  return `${pre}${abs}${miles ? " mil" : ""} USD`;
}

export function formatoNumero(v, decimales = 0) {
  if (v == null || Number.isNaN(v)) return "—";
  const [ent, dec] = Math.abs(v).toFixed(decimales).split(".");
  const s = ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (dec ? "," + dec : "");
  return (v < 0 ? "−" : "") + s;
}

/** CSV con separador coma y punto decimal (legible por cualquier software). */
export function aCSV(filas) {
  if (!filas.length) return "";
  const cols = Object.keys(filas[0]);
  const esc = (v) => (v == null ? "" : typeof v === "string" && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v));
  return [cols.join(","), ...filas.map((f) => cols.map((c) => esc(f[c])).join(","))].join("\n");
}
