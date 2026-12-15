// Pruebas de la lógica del dashboard. Se ejecutan igual en node (run_node.mjs) y en el navegador (tests/index.html).
// Los valores esperados vienen de fixtures.json, calculados de forma independiente con numpy en build_data.py.
import * as C from "../js/core.js";

const RMSE_TABLA = { "aleatorio_5f|mco": 72768, "espacial_5f|mco": 73964, "aleatorio_5f|rf": 50201, "espacial_5f|rf": 65642, "aleatorio_5f|gb": 51605, "espacial_5f|gb": 62729 };
const REDUCCION = { "aleatorio_5f|rf": 31.0, "espacial_5f|rf": 11.3, "aleatorio_5f|gb": 29.1, "espacial_5f|gb": 15.2 };

export function ejecutar(D, F) {
  const res = [];
  const prueba = (nombre, fn) => {
    try { fn(); res.push({ nombre, ok: true }); } catch (e) { res.push({ nombre, ok: false, error: e.message }); }
  };
  const igual = (a, b, msg) => { if (a !== b) throw new Error(`${msg}: ${a} ≠ ${b}`); };
  const cerca = (a, b, tol, msg) => {
    if (a == null || b == null) { if (a !== b) throw new Error(`${msg}: ${a} ≠ ${b}`); return; }
    if (Math.abs(a - b) > tol * Math.max(1, Math.abs(b))) throw new Error(`${msg}: ${a} ≠ ${b}`);
  };
  const N = D.meta.n;

  prueba("20.640 áreas, una fila por área en todas las columnas (sin duplicados)", () => {
    igual(N, 20640, "n");
    for (const k of ["lat", "lon", "obs", "celda", "excl_e", "fold_a", "fold_e", "p_a_mco", "p_a_rf", "p_a_gb", "p_e_mco", "p_e_rf", "p_e_gb"]) igual(D[k].length, N, k);
    const claves = new Set(D.lat.map((la, i) => `${i}`));
    igual(claves.size, N, "row_id únicos");
  });

  prueba("cinco folds por diseño, 4.128 áreas cada uno", () => {
    for (const d of Object.keys(C.DISENOS)) {
      const f = C.folds(D, d);
      const conteo = [1, 2, 3, 4, 5].map((k) => f.filter((x) => x === k).length);
      igual(JSON.stringify(conteo), JSON.stringify(F.conteos_fold[d]), d);
      igual(conteo.every((c) => c === 4128), true, `${d} 4.128`);
      igual(new Set(f).size, 5, `${d} cinco folds`);
    }
  });

  prueba("margen de 10 km: exclusiones por fold = tabla original", () => {
    igual(D.meta.margen_km, 10, "margen");
    for (let k = 1; k <= 5; k++) {
      const excl = D.excl_e.reduce((s, b) => s + ((b >> (k - 1)) & 1), 0);
      igual(excl, F.excluidas_por_fold[k - 1], `fold ${k}`);
      const ref = D.referencia.tamanos.find((t) => t.diseno === "espacial_5f" && t.fold === k);
      igual(excl, ref.n_excluidas_margen, `fold ${k} tamanos`);
      const ninguna = D.fold_e.every((f, i) => !(f === k && (D.excl_e[i] >> (k - 1)) & 1));
      igual(ninguna, true, `fold ${k}: ningún área de prueba excluida de su propio fold`);
    }
  });

  prueba("conversión monetaria: unidad original × 100.000 y techo 500.001 USD", () => {
    igual(D.obs[0], Math.round(F.obs_row0_original * 100000), "área 0");
    igual(D.obs[0], 452600, "área 0 en USD");
    igual(D.meta.factor_usd, 100000, "factor");
    igual(Math.max(...D.obs), 500001, "techo");
    igual(D.obs.filter((o) => o === 500001).length, 965, "áreas en el techo");
  });

  prueba("formato monetario en español", () => {
    igual(C.formatoUSD(72768.29), "72.768 USD", "redondeo y miles");
    igual(C.formatoUSD(5000), "5.000 USD", "cuatro cifras agrupadas");
    igual(C.formatoUSD(-1234.6, { signo: true }), "−1.235 USD", "negativo");
    igual(C.formatoUSD(65641.9, { miles: true }), "66 mil USD", "miles");
    igual(C.formatoUSD(null), "—", "nulo");
  });

  prueba("RMSE sobre la muestra completa = tabla obligatoria (al dólar)", () => {
    const todas = C.seleccionar(D, {}, "espacial_5f", "rf");
    igual(todas.length, N, "selección completa");
    for (const [clave, esperado] of Object.entries(RMSE_TABLA)) {
      const [d, m] = clave.split("|");
      igual(Math.round(C.metricas(D.obs, C.prediccion(D, d, m), todas).rmse), esperado, clave);
    }
  });

  prueba("reducción del RMSE frente a MCO: 31,0 / 11,3 / 29,1 / 15,2 %", () => {
    const tabla = C.tablaMetricas(D, C.seleccionar(D, {}, "espacial_5f", "rf"));
    for (const [clave, esperado] of Object.entries(REDUCCION)) {
      const [d, m] = clave.split("|");
      const f = tabla.find((x) => x.diseno === d && x.modelo === m);
      igual(Math.round(f.reduccion_vs_mco * 10) / 10, esperado, clave);
    }
  });

  prueba("métricas globales = metricas.csv (no promedio de folds)", () => {
    const todas = C.seleccionar(D, {}, "espacial_5f", "rf");
    for (const r of D.referencia.metricas_globales) {
      const mt = C.metricas(D.obs, C.prediccion(D, r.diseno, r.modelo), todas);
      cerca(mt.rmse, r.rmse_usd, 1e-5, `${r.diseno} ${r.modelo} RMSE`);
      cerca(mt.mae, r.mae_usd, 1e-5, `${r.diseno} ${r.modelo} MAE`);
      cerca(mt.r2, r.r2, 1e-6, `${r.diseno} ${r.modelo} R²`);
      const folds = D.referencia.metricas_por_fold.filter((f) => f.diseno === r.diseno && f.modelo === r.modelo);
      const promedio = folds.reduce((s, f) => s + f.rmse_usd, 0) / folds.length;
      if (Math.abs(promedio - mt.rmse) < 1) throw new Error(`${r.diseno} ${r.modelo}: el promedio de folds no debería coincidir al dólar`);
    }
  });

  for (const caso of F.casos) {
    prueba(`filtro y métricas: ${caso.nombre}`, () => {
      const idx = C.seleccionar(D, caso.filtro, caso.diseno, caso.modelo);
      const mt = C.metricas(D.obs, C.prediccion(D, caso.diseno, caso.modelo), idx);
      igual(mt.n, caso.esperado.n, "n");
      if (caso.esperado.n === 0) {
        for (const k of ["rmse", "mae", "r2", "mediana_abs", "p90_abs", "pct_menor_50k"]) igual(mt[k], null, `${k} vacío`);
        return;
      }
      for (const k of ["rmse", "mae", "sesgo", "mediana_abs", "p90_abs", "pct_menor_50k"]) cerca(mt[k], caso.esperado[k], 1e-9, k);
      cerca(mt.r2, caso.esperado.r2, 1e-9, "r2");
    });
  }

  prueba("filtro de celda: todas las áreas seleccionadas pertenecen a la celda", () => {
    const caso = F.casos.find((c) => c.filtro.celda != null);
    const idx = C.seleccionar(D, caso.filtro, caso.diseno, caso.modelo);
    igual(Array.from(idx).every((i) => D.celda[i] === caso.filtro.celda), true, "celda");
  });

  prueba("selección vacía e invertida no produce NaN", () => {
    const idx = C.seleccionar(D, { obsMin: 300000, obsMax: 100000 }, "espacial_5f", "gb");
    igual(idx.length, 0, "rango invertido");
    const mt = C.metricas(D.obs, D.p_e_gb, idx);
    igual(Object.values(mt).some((v) => Number.isNaN(v)), false, "sin NaN");
    igual(C.porCelda(D, idx, "espacial_5f").length, 0, "celdas vacías");
    igual(C.ecdf(C.erroresAbsOrdenados(D, idx, "espacial_5f", "gb")).length, 0, "ecdf vacía");
  });

  prueba("segmentos por banda (espacial, GB) = numpy", () => {
    const idx = C.seleccionar(D, {}, "espacial_5f", "gb");
    const seg = C.porSegmento(D, idx, "espacial_5f", "gb", D.meta.bandas_usd, D.meta.techo_usd);
    igual(seg.length, F.segmentos_espacial_gb.length, "número de bandas");
    igual(seg.reduce((s, b) => s + b.n, 0), N, "las bandas cubren todas las áreas una sola vez");
    seg.forEach((b, k) => {
      const e = F.segmentos_espacial_gb[k];
      igual(b.n, e.n, `banda ${k} n`);
      cerca(b.mae, e.mae, 1e-9, `banda ${k} MAE`);
      cerca(b.sesgo, e.sesgo, 1e-9, `banda ${k} sesgo`);
    });
  });

  prueba("agregación por celda: sin duplicar áreas y RMSE de celda coherente", () => {
    const idx = C.seleccionar(D, {}, "espacial_5f", "rf");
    const filas = C.porCelda(D, idx, "espacial_5f");
    igual(filas.reduce((s, f) => s + f.n, 0), N, "suma de n");
    igual(filas.length, 176, "176 celdas");
    const caso = F.casos.find((c) => c.filtro.celda != null);
    const f = filas.find((x) => x.celda === caso.filtro.celda);
    cerca(f.rmse_rf, caso.esperado.rmse, 1e-9, "RMSE celda");
  });

  prueba("menor error observado exige soporte mínimo", () => {
    igual(C.menorErrorObservado({ n: 5, rmse_mco: 1, rmse_rf: 2, rmse_gb: 3 }, 20), null, "soporte insuficiente");
    igual(C.menorErrorObservado({ n: 50, rmse_mco: 3, rmse_rf: 2, rmse_gb: 4 }, 20), "rf", "menor RMSE");
  });

  prueba("percentiles iguales a numpy (interpolación lineal)", () => {
    const orden = Float64Array.from([1, 2, 3, 4]);
    cerca(C.percentil(orden, 50), 2.5, 1e-12, "p50");
    cerca(C.percentil(orden, 90), 3.7, 1e-12, "p90");
    igual(C.percentil(new Float64Array(0), 50), null, "vacío");
  });

  prueba("CSV de descarga escapa comas y comillas", () => {
    const csv = C.aCSV([{ a: 1, b: 'x, "y"' }]);
    igual(csv, 'a,b\n1,"x, ""y"""', "csv");
  });

  return res;
}
