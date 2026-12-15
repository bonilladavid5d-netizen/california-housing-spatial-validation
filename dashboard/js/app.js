// Aplicación: estado compartido, filtros, selección cruzada y cuatro vistas.
/* global echarts */
import * as C from "./core.js";
import * as E from "./escalas.js";
import { crearMapa, sincronizar, CapaPuntos, capaCeldas } from "./mapas.js";

const MAX_DEFECTO = 501000; // incluye el techo de 500.001 USD
const estado = { diseno: "espacial_5f", modeloA: "rf", modeloB: "gb", obsMin: 0, obsMax: MAX_DEFECTO, nivelError: "todos", celda: null };
const SIN_SOPORTE = "#fbfbfa"; // celdas con menos de N_MIN áreas: blanco con borde gris
const BORDE_SIN_SOPORTE = "#9aa3ab";
const COLOR_DISENO = { aleatorio_5f: "#8fbcc4", espacial_5f: "#0d2b45" };
const NOMBRE_CORTO_DISENO = { aleatorio_5f: "Aleatoria", espacial_5f: "Espacial" };
let D;
let N_MIN;
let vistaActiva = "explorador";
const vistas = {};
const graficos = [];

const $ = (id) => document.getElementById(id);
const miles = (v) => C.formatoUSD(v, { miles: true });
const usd = (v) => C.formatoUSD(v);
const pct = (v, d = 1) => (v == null ? "—" : `${C.formatoNumero(v, d)} %`);

// ---------- Selección ----------
const filtroBase = () => ({ obsMin: estado.obsMin, obsMax: estado.obsMax, celda: estado.celda });
const seleccion = (conNivel = true, conCelda = true) =>
  C.seleccionar(D, { ...filtroBase(), celda: conCelda ? estado.celda : null, nivelError: conNivel ? estado.nivelError : "todos" }, estado.diseno, estado.modeloA);

function avisoTamano(n) {
  if (n === 0) return `<p class="aviso">Sin áreas en la selección. Amplíe el rango, cambie el nivel de error o restablezca los filtros.</p>`;
  if (n < N_MIN) return `<p class="aviso">Selección pequeña (n = ${n}): las métricas son inestables y no permiten conclusiones.</p>`;
  return "";
}

function kpisHTML(mt, titulo) {
  if (mt.n === 0) return `<p class="kpi-titulo">${titulo}</p>${avisoTamano(0)}`;
  const k = (v, e) => `<div class="kpi"><div class="v">${v}</div><div class="e">${e}</div></div>`;
  return `<p class="kpi-titulo">${titulo}</p>${avisoTamano(mt.n)}<div class="kpis">
    ${k(C.formatoNumero(mt.n), "Áreas")}${k(miles(mt.rmse), "RMSE")}${k(miles(mt.mae), "MAE")}
    ${k(miles(mt.mediana_abs), "Mediana |error|")}${k(miles(mt.p90_abs), "P90 |error|")}${k(pct(mt.pct_menor_50k), "Error < 50.000 USD")}
    ${k(C.formatoUSD(mt.sesgo, { miles: true, signo: true }), "Sesgo medio")}${k(pct(mt.pct_sobre), "Sobreestimadas")}</div>`;
}

const descripcionFiltro = (conDiseno = true) => {
  const partes = conDiseno ? [`${C.NOMBRE_DISENO[estado.diseno]}`] : [];
  if (estado.obsMin > 0 || estado.obsMax < MAX_DEFECTO) partes.push(`observado en [${miles(estado.obsMin)}, ${miles(estado.obsMax)})`);
  if (estado.nivelError !== "todos") partes.push(`error de ${C.NOMBRE_MODELO[estado.modeloA]}: ${C.NIVELES_ERROR[estado.nivelError].etiqueta}`);
  if (estado.celda != null) partes.push(`celda ${D.celdas[estado.celda].id}`);
  return partes.join(" · ");
};

// ---------- Filtros globales ----------
function iniciarFiltros() {
  $("f-error").innerHTML = Object.entries(C.NIVELES_ERROR).map(([k, v]) => `<option value="${k}">${v.etiqueta}</option>`).join("");
  const leer = () => {
    estado.diseno = $("f-diseno").value;
    estado.modeloA = $("f-modeloA").value;
    estado.modeloB = $("f-modeloB").value;
    const mn = parseFloat($("f-min").value), mx = parseFloat($("f-max").value);
    estado.obsMin = Number.isFinite(mn) ? Math.round(mn * 1000) : 0;
    estado.obsMax = Number.isFinite(mx) ? Math.round(mx * 1000) : MAX_DEFECTO;
    estado.nivelError = $("f-error").value;
    actualizar();
  };
  for (const id of ["f-diseno", "f-modeloA", "f-modeloB", "f-error"]) $(id).addEventListener("change", leer);
  for (const id of ["f-min", "f-max"]) $(id).addEventListener("change", leer);
  $("f-reset").addEventListener("click", () => {
    Object.assign(estado, { diseno: "espacial_5f", modeloA: "rf", modeloB: "gb", obsMin: 0, obsMax: MAX_DEFECTO, nivelError: "todos", celda: null });
    escribirFiltros();
    actualizar();
  });
  $("f-descarga").addEventListener("click", descargarMetricas);
}

function escribirFiltros() {
  $("f-diseno").value = estado.diseno; $("f-modeloA").value = estado.modeloA; $("f-modeloB").value = estado.modeloB;
  $("f-min").value = +(estado.obsMin / 1000).toFixed(3); $("f-max").value = +(estado.obsMax / 1000).toFixed(3);
  $("f-error").value = estado.nivelError;
  const chip = $("f-celda");
  if (estado.celda == null) { chip.hidden = true; chip.innerHTML = ""; return; }
  chip.hidden = false;
  chip.innerHTML = `Celda ${D.celdas[estado.celda].id} <button type="button" aria-label="Quitar filtro de celda">×</button>`;
  chip.querySelector("button").onclick = () => { estado.celda = null; escribirFiltros(); actualizar(); };
}

function seleccionarCelda(c) { estado.celda = estado.celda === c ? null : c; escribirFiltros(); actualizar(); }
function seleccionarRango(a, b) { estado.obsMin = a; estado.obsMax = b; escribirFiltros(); actualizar(); }

function descargarMetricas() {
  const idx = seleccion(false);
  const filas = C.tablaMetricas(D, idx).map((f) => ({
    diseno: f.diseno, modelo: f.modelo, n: f.n, rmse_usd: r2d(f.rmse), mae_usd: r2d(f.mae), r2: r6(f.r2),
    mediana_error_abs_usd: r2d(f.mediana_abs), p90_error_abs_usd: r2d(f.p90_abs), pct_error_menor_50k: r2d(f.pct_menor_50k),
    sesgo_medio_usd: r2d(f.sesgo), reduccion_rmse_vs_mco_pct: r2d(f.reduccion_vs_mco),
    filtro: `observado en [${estado.obsMin}, ${estado.obsMax}) USD${estado.celda != null ? "; celda " + D.celdas[estado.celda].id : ""}`,
  }));
  const blob = new Blob([C.aCSV(filas)], { type: "text/csv;charset=utf-8" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "metricas_seleccion.csv" });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const r2d = (v) => (v == null ? null : Math.round(v * 100) / 100);
const r6 = (v) => (v == null ? null : Math.round(v * 1e6) / 1e6);

// ---------- Utilidades de vista ----------
function segmentado(id, alCambiar) {
  const g = $(id);
  g.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    for (const x of g.querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b));
    alCambiar(b.dataset.v);
  });
  return () => g.querySelector('[aria-pressed="true"]').dataset.v;
}

function grafico(id) {
  const g = echarts.init($(id), null, { renderer: "canvas" });
  graficos.push(g);
  return g;
}

const ejeBase = { axisLine: { lineStyle: { color: "#c7cdd2" } }, axisLabel: { color: "#4a5866", fontSize: 11 }, splitLine: { lineStyle: { color: "#eceff1" } }, nameTextStyle: { color: "#4a5866", fontSize: 11 } };
const textoBase = { fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--fuente") };

function tooltipArea(i, diseno, modelo) {
  const p = C.prediccion(D, diseno, modelo)[i];
  const e = p - D.obs[i];
  return `<strong>Área ${i}</strong> · ${D.lat[i].toFixed(2)}, ${D.lon[i].toFixed(2)}<br>Observado: ${usd(D.obs[i])}${D.obs[i] === 500001 ? " (techo)" : ""}<br>
    ${C.NOMBRE_MODELO[modelo]}: ${usd(p)}<br>Error: ${C.formatoUSD(e, { signo: true })}`;
}

function fichaArea(i, destino = "x-ficha") {
  const filas = Object.keys(C.DISENOS).map((d) => {
    const celdas = C.MODELOS.map((m) => {
      const p = C.prediccion(D, d, m)[i];
      return `<td>${miles(p)}<br><span class="tenue">${C.formatoUSD(p - D.obs[i], { miles: true, signo: true })}</span></td>`;
    }).join("");
    return `<tr><td>${NOMBRE_CORTO_DISENO[d]}<br><span class="tenue">fold ${C.folds(D, d)[i]}</span></td>${celdas}</tr>`;
  }).join("");
  const excl = [1, 2, 3, 4, 5].filter((f) => (D.excl_e[i] >> (f - 1)) & 1);
  $(destino).innerHTML = `<h3>Área censal ${i}</h3>
    <p class="tenue">${D.lat[i].toFixed(2)}, ${D.lon[i].toFixed(2)} · celda ${D.celdas[D.celda[i]].id}</p>
    <p>Observado: <strong>${usd(D.obs[i])}</strong>${D.obs[i] === 500001 ? " — en el techo: el valor real puede ser mayor" : ""}</p>
    <table><thead><tr><th>Diseño</th><th>MCO</th><th>RF</th><th>GB</th></tr></thead><tbody>${filas}</tbody></table>
    <p class="tenue">Predicción y error (predicho − observado). ${excl.length ? `Excluida del entrenamiento por el margen de 10 km en los folds espaciales ${excl.join(", ")}.` : "Nunca excluida por el margen de 10 km."}</p>`;
}

function escalaVariable(variable) {
  if (variable === "obs" || variable === "pred") return E.secuencial(0, 500001);
  if (variable === "abs") return E.secuencial(0, 200000);
  return E.divergente(200000);
}
const ordenDesdeCentro = (k) => [...Array(k).keys()].sort((a, b) => Math.abs(a - (k - 1) / 2) - Math.abs(b - (k - 1) / 2));

// ---------- A. Explorador ----------
vistas.explorador = {
  iniciar() {
    this.variable = segmentado("x-variable", () => this.render());
    this.repr = segmentado("x-repr", () => this.render());
    this.mapas = [this.crear("x-mapa-a", () => estado.modeloA)];
    $("x-comparar").addEventListener("change", () => {
      const on = $("x-comparar").checked;
      $("x-caja-b").hidden = !on;
      $("x-mapas").classList.toggle("comparar", on);
      if (on && this.mapas.length === 1) { this.mapas.push(this.crear("x-mapa-b", () => estado.modeloB)); sincronizar(this.mapas.map((m) => m.mapa)); }
      for (const m of this.mapas) m.mapa.invalidateSize();
      if (on) this.mapas[1].mapa.setView(this.mapas[0].mapa.getCenter(), this.mapas[0].mapa.getZoom());
      this.render();
    });
  },
  crear(id, modelo) {
    const mapa = crearMapa(id);
    const capa = new CapaPuntos(D.lat, D.lon).addTo(mapa);
    capa.alPasar((i) => tooltipArea(i, estado.diseno, modelo())).alClic((i) => fichaArea(i));
    const celdas = capaCeldas(mapa, D.celdas, D.meta.tamano_celda_grados);
    return { mapa, capa, celdas, modelo };
  },
  render() {
    const variable = this.variable(), repr = this.repr();
    const comparar = $("x-comparar").checked;
    const idx = seleccion(true);
    const escala = escalaVariable(variable);
    const orden = variable === "signo" ? ordenDesdeCentro(escala.colores.length) : null;
    const nombreVar = { obs: "Valor mediano observado", pred: "Valor mediano predicho", abs: "Error absoluto", signo: "Error con signo (predicho − observado)" }[variable];
    for (const [k, m] of this.mapas.entries()) {
      if (k === 1 && !comparar) continue;
      const modelo = m.modelo();
      const p = C.prediccion(D, estado.diseno, modelo);
      const valor = { obs: (i) => D.obs[i], pred: (i) => p[i], abs: (i) => Math.abs(p[i] - D.obs[i]), signo: (i) => p[i] - D.obs[i] }[variable];
      if (repr === "puntos") {
        m.celdas.limpiar();
        m.capa.establecer(idx, (i) => escala.clase(valor(i)), escala.colores, orden);
      } else {
        m.capa.establecer(new Int32Array(0), null, []);
        const filas = C.porCelda(D, seleccion(true, false), estado.diseno);
        const v = (f) => ({ obs: f.obs_media, pred: f[`pred_media_${modelo}`], abs: f[`rmse_${modelo}`], signo: f[`sesgo_${modelo}`] }[variable]);
        m.celdas.dibujar(filas, (f) => (f.n < N_MIN ? SIN_SOPORTE : escala.colores[escala.clase(v(f))]), {
          tooltip: (f) => `<strong>Celda ${D.celdas[f.celda].id}</strong> · ${f.n} áreas${f.n < N_MIN ? " — soporte insuficiente" : ""}<br>${{ obs: "Media de medianas observadas", pred: "Media de predicciones", abs: "RMSE", signo: "Sesgo medio" }[variable]}: ${C.formatoUSD(v(f), { signo: variable === "signo" })}`,
          alClic: (f) => seleccionarCelda(f.celda),
          borde: (f) => (f.celda === estado.celda ? "#d0673a" : f.n < N_MIN ? BORDE_SIN_SOPORTE : "#ffffff"),
        });
      }
      const sujeto = variable === "obs" ? "Observado" : C.NOMBRE_MODELO[modelo];
      $(k === 0 ? "x-titulo-a" : "x-titulo-b").textContent = `${sujeto} · ${C.NOMBRE_DISENO[estado.diseno]} · ${repr === "puntos" ? `${C.formatoNumero(idx.length)} áreas` : "celdas de 0,5°"}`;
    }
    const tituloLeyenda = repr === "puntos" ? nombreVar : `${{ obs: "Media de medianas observadas", pred: "Media de predicciones", abs: "RMSE", signo: "Sesgo medio" }[variable]} por celda`;
    const notaLeyenda = [variable === "signo" ? "Negativo: subestima. Positivo: sobreestima." : "",
      repr === "puntos" ? (variable === "signo" ? "Donde los puntos se superponen, los errores mayores se dibujan encima." : "Donde los puntos se superponen, los valores mayores se dibujan encima.") : "", repr === "celdas" ? `Blanco con borde gris: menos de ${N_MIN} áreas. Celdas de 0,5° = agregación analítica, no límites administrativos.` : "", "Misma escala para ambos modelos."].filter(Boolean).join(" ");
    $("x-leyenda").innerHTML = E.leyendaHTML(escala, `${tituloLeyenda} (USD de 1990)`, miles, notaLeyenda);
    let html = kpisHTML(C.metricas(D.obs, C.prediccion(D, estado.diseno, estado.modeloA), idx), `Modelo A · ${C.NOMBRE_MODELO[estado.modeloA]}`);
    if (comparar) html += kpisHTML(C.metricas(D.obs, C.prediccion(D, estado.diseno, estado.modeloB), idx), `Modelo B · ${C.NOMBRE_MODELO[estado.modeloB]}`);
    $("x-kpis").innerHTML = html;
    $("x-nota").textContent = `Selección: ${descripcionFiltro()}. Con el filtro de nivel de error, ambos mapas muestran las mismas áreas (definidas por el error del modelo A). Métricas calculadas sobre las áreas seleccionadas.`;
  },
  mostrar() { for (const m of this.mapas) m.mapa.invalidateSize(); },
};

// ---------- B. Desempeño de modelos ----------
vistas.laboratorio = {
  iniciar() {
    this.g = { barras: grafico("l-barras"), pendiente: grafico("l-pendiente"), disp: grafico("l-dispersion"), ecdf: grafico("l-ecdf"), imp: grafico("l-importancia") };
    this.tipoImp = segmentado("l-imp-tipo", () => this.importancias());
    this.importancias();
  },
  render() {
    const idx = seleccion(false);
    $("l-aviso").innerHTML = avisoTamano(idx.length) + (idx.length ? `<p class="tenue">Selección: ${descripcionFiltro(false) || "todas las áreas"} · ${C.formatoNumero(idx.length)} áreas por diseño.${idx.length < D.obs.length ? " El R² se calcula respecto de la media de la selección y no es comparable con el R² global." : ""}</p>` : "");
    const tabla = C.tablaMetricas(D, idx);
    const fila = (f) => `<tr><td>${C.NOMBRE_MODELO[f.modelo]}</td><td>${C.formatoNumero(f.n)}</td><td>${usd(f.rmse)}</td><td>${usd(f.mae)}</td><td>${C.formatoNumero(f.r2, 3)}</td><td>${usd(f.mediana_abs)}</td><td>${usd(f.p90_abs)}</td><td>${pct(f.pct_menor_50k)}</td><td>${f.reduccion_vs_mco == null ? "—" : pct(f.reduccion_vs_mco)}</td></tr>`;
    $("l-tabla").innerHTML = `<thead><tr><th>Modelo</th><th>Áreas</th><th>RMSE</th><th>MAE</th><th>R²</th><th>Mediana |error|</th><th>P90 |error|</th><th>Error &lt; 50.000 USD</th><th>Reducción RMSE vs MCO</th></tr></thead><tbody>
      ${Object.keys(C.DISENOS).map((d) => `<tr class="grupo"><td colspan="9">${C.NOMBRE_DISENO[d]}</td></tr>${tabla.filter((f) => f.diseno === d).map(fila).join("")}`).join("")}</tbody>`;
    if (!idx.length) { for (const k of ["barras", "pendiente", "disp", "ecdf"]) this.g[k].clear(); return; }
    const val = (d, m, k) => tabla.find((f) => f.diseno === d && f.modelo === m)[k];
    const modelos = C.MODELOS.map((m) => C.NOMBRE_MODELO[m]);
    this.g.barras.setOption({
      textStyle: textoBase, animation: false, grid: { left: 56, right: 16, top: 30, bottom: 58 },
      legend: { bottom: 0, textStyle: { fontSize: 11 }, itemWidth: 12, itemHeight: 10 },
      tooltip: { trigger: "axis", valueFormatter: (v) => miles(v * 1000) },
      xAxis: { type: "category", data: modelos, ...ejeBase },
      yAxis: { type: "value", name: "Miles de USD", ...ejeBase, nameTextStyle: { ...ejeBase.nameTextStyle, align: "left" } },
      series: Object.keys(C.DISENOS).flatMap((d) => [
        { name: `RMSE · ${NOMBRE_CORTO_DISENO[d]}`, type: "bar", barGap: "8%", data: C.MODELOS.map((m) => +(val(d, m, "rmse") / 1000).toFixed(2)), itemStyle: { color: COLOR_DISENO[d] } },
        { name: `MAE · ${NOMBRE_CORTO_DISENO[d]}`, type: "bar", data: C.MODELOS.map((m) => +(val(d, m, "mae") / 1000).toFixed(2)), itemStyle: { color: COLOR_DISENO[d], opacity: 0.45 } },
      ]),
    }, true);
    this.g.pendiente.setOption({
      textStyle: textoBase, animation: false, grid: { left: 56, right: 130, top: 24, bottom: 30 },
      tooltip: { trigger: "item", formatter: (p) => `${p.seriesName}<br>${p.name}: ${miles(p.value * 1000)}` },
      xAxis: { type: "category", data: ["Aleatoria", "Espacial"], boundaryGap: false, ...ejeBase },
      yAxis: { type: "value", name: "RMSE, miles de USD", scale: true, ...ejeBase, nameTextStyle: { ...ejeBase.nameTextStyle, align: "left" } },
      series: C.MODELOS.map((m) => ({
        name: C.NOMBRE_MODELO[m], type: "line", symbolSize: 8, data: Object.keys(C.DISENOS).map((d) => +(val(d, m, "rmse") / 1000).toFixed(2)),
        lineStyle: { color: E.CATEGORICO[m], width: 2 }, itemStyle: { color: E.CATEGORICO[m] },
        endLabel: { show: true, formatter: (p) => `${p.seriesName} ${C.formatoNumero(p.value, 1)}`, color: E.CATEGORICO[m], fontSize: 11 },
      })),
    }, true);
    const p = C.prediccion(D, estado.diseno, estado.modeloA);
    $("l-titulo-disp").textContent = `Observado frente a predicho · ${C.NOMBRE_MODELO[estado.modeloA]} · ${C.NOMBRE_DISENO[estado.diseno]} (miles de USD)`;
    this.g.disp.setOption({
      textStyle: textoBase, animation: false, grid: { left: 56, right: 20, top: 16, bottom: 44 },
      tooltip: { trigger: "item", formatter: (q) => q.seriesType === "scatter" ? `Observado ${miles(q.value[0] * 1000)}<br>Predicho ${miles(q.value[1] * 1000)}` : "Diagonal: predicción perfecta" },
      xAxis: { type: "value", name: "Observado", nameLocation: "middle", nameGap: 26, min: 0, max: 600, ...ejeBase },
      yAxis: { type: "value", name: "Predicho", min: 0, max: 600, ...ejeBase, nameTextStyle: { ...ejeBase.nameTextStyle, align: "left" } },
      series: [
        { type: "scatter", large: true, largeThreshold: 2000, symbolSize: 3, itemStyle: { color: E.CATEGORICO[estado.modeloA], opacity: 0.22 },
          data: Array.from(idx, (i) => [D.obs[i] / 1000, p[i] / 1000]) },
        { type: "line", data: [[0, 0], [600, 600]], symbol: "none", lineStyle: { color: "#0c1b2a", type: "dashed", width: 1 }, silent: false },
      ],
    }, true);
    $("l-titulo-ecdf").textContent = `Distribución acumulada del error absoluto · ${C.NOMBRE_DISENO[estado.diseno]}`;
    this.g.ecdf.setOption({
      textStyle: textoBase, animation: false, grid: { left: 56, right: 20, top: 28, bottom: 72 },
      legend: { bottom: 0, textStyle: { fontSize: 11 } },
      tooltip: { trigger: "axis", formatter: (ps) => ps.map((q) => `${q.seriesName}: ${C.formatoNumero(q.value[1], 1)} % con error ≤ ${miles(q.value[0] * 1000)}`).join("<br>") },
      xAxis: { type: "value", name: "Error absoluto, miles de USD", nameLocation: "middle", nameGap: 26, min: 0, max: 250, ...ejeBase },
      yAxis: { type: "value", name: "% de áreas", min: 0, max: 100, ...ejeBase, nameTextStyle: { ...ejeBase.nameTextStyle, align: "left" } },
      series: C.MODELOS.map((m) => ({
        name: C.NOMBRE_MODELO[m], type: "line", showSymbol: false, lineStyle: { width: 2, color: E.CATEGORICO[m] }, itemStyle: { color: E.CATEGORICO[m] },
        data: C.ecdf(C.erroresAbsOrdenados(D, idx, estado.diseno, m)).map(([x, y]) => [x / 1000, y * 100]),
        markLine: m === "mco" ? { silent: true, symbol: "none", lineStyle: { color: "#9aa5ae", type: "dotted" }, label: { formatter: "50.000 USD", fontSize: 10 }, data: [{ xAxis: 50 }] } : undefined,
      })),
    }, true);
  },
  importancias() {
    const tipo = this.tipoImp();
    const imp = D.referencia.importancias;
    const vars = [...new Set(imp.map((r) => r.variable))].sort((a, b) =>
      imp.find((r) => r.modelo === "rf" && r.variable === a).aumento_rmse_permutacion - imp.find((r) => r.modelo === "rf" && r.variable === b).aumento_rmse_permutacion);
    const v = (m, x) => { const r = imp.find((q) => q.modelo === m && q.variable === x); return tipo === "perm" ? +(r.aumento_rmse_permutacion * 100).toFixed(2) : +r.importancia_impureza.toFixed(4); };
    const ETIQ = { MedInc: "Ingreso mediano", HouseAge: "Edad mediana vivienda", AveRooms: "Habitaciones por hogar", AveBedrms: "Dormitorios por hogar", Population: "Población", AveOccup: "Personas por hogar", Latitude: "Latitud", Longitude: "Longitud" };
    this.g.imp.setOption({
      textStyle: textoBase, animation: false, grid: { left: 150, right: 30, top: 12, bottom: 66 },
      legend: { bottom: 0, textStyle: { fontSize: 11 } },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (x) => (tipo === "perm" ? `+${C.formatoNumero(x, 1)} mil USD de RMSE` : C.formatoNumero(x, 3)) },
      xAxis: { type: "value", name: tipo === "perm" ? "Aumento del RMSE al permutar, miles de USD" : "Importancia por impureza (suma 1)", nameLocation: "middle", nameGap: 24, ...ejeBase },
      yAxis: { type: "category", data: vars.map((x) => ETIQ[x] ?? x), ...ejeBase },
      series: ["rf", "gb"].map((m) => ({ name: C.NOMBRE_MODELO[m], type: "bar", data: vars.map((x) => v(m, x)), itemStyle: { color: E.CATEGORICO[m] } })),
    }, true);
  },
  mostrar() {},
};

// ---------- C. Validación espacial ----------
vistas.validacion = {
  iniciar() {
    this.fold = segmentado("v-fold", () => this.render());
    this.m = {};
    for (const d of Object.keys(C.DISENOS)) {
      const mapa = crearMapa(d === "aleatorio_5f" ? "v-mapa-a" : "v-mapa-e");
      const capa = new CapaPuntos(D.lat, D.lon).addTo(mapa);
      const celdas = capaCeldas(mapa, D.celdas, D.meta.tamano_celda_grados);
      capa.alPasar((i) => this.tooltip(i, d));
      this.m[d] = { mapa, capa, celdas };
    }
    sincronizar(Object.values(this.m).map((x) => x.mapa));
    this.g = grafico("v-folds");
    this.todas = Int32Array.from(D.obs.keys());
  },
  rol(i, d, k) {
    if (C.folds(D, d)[i] === k) return 0;
    if (d === "espacial_5f" && (D.excl_e[i] >> (k - 1)) & 1) return 2;
    return 1;
  },
  tooltip(i, d) {
    const sel = this.fold();
    const f = C.folds(D, d)[i];
    if (sel === "todos") return `<strong>Área ${i}</strong><br>${C.NOMBRE_DISENO[d]}: evaluada en el fold ${f}`;
    const rol = ["Evaluación (prueba)", "Entrenamiento", "Excluida por el margen de 10 km"][this.rol(i, d, +sel)];
    return `<strong>Área ${i}</strong><br>Fold ${sel}: ${rol}<br><span class="tenue">Evaluada en el fold ${f}</span>`;
  },
  render() {
    const sel = this.fold();
    const tam = D.referencia.tamanos;
    for (const d of Object.keys(C.DISENOS)) {
      const { capa, celdas } = this.m[d];
      const f = C.folds(D, d);
      if (sel === "todos") {
        capa.establecer(this.todas, (i) => f[i] - 1, E.FOLDS, null, { mezclar: true });
        celdas.limpiar();
      } else {
        const k = +sel;
        capa.establecer(this.todas, (i) => this.rol(i, d, k), [E.ROLES.prueba, E.ROLES.entrenamiento, E.ROLES.excluida], [1, 2, 0]);
        if (d === "espacial_5f") {
          const filas = D.celdas.map((c, ci) => ({ celda: ci })).filter((x) => {
            const i = D.celda.indexOf(x.celda); return i >= 0 && f[i] === k;
          });
          celdas.dibujar(filas, () => "transparent", { borde: () => "#0d2b45", tooltip: (x) => `Celda ${D.celdas[x.celda].id} · fold de evaluación ${k}` });
          for (const capaR of celdas.grupo.getLayers()) capaR.setStyle({ fillOpacity: 0, weight: 1.2 });
        } else celdas.limpiar();
      }
    }
    $("v-titulo-a").textContent = sel === "todos" ? "Validación aleatoria · color = fold de evaluación" : `Validación aleatoria · fold ${sel}`;
    $("v-titulo-e").textContent = sel === "todos" ? "Validación espacial · color = fold de evaluación" : `Validación espacial · fold ${sel} (recuadros: celdas evaluadas)`;
    $("v-leyenda").innerHTML = sel === "todos"
      ? E.leyendaCategorica(E.FOLDS.map((c, k) => [c, `Fold ${k + 1}`]), "Fold en el que se evalúa cada área (todas las áreas; los filtros no se aplican en esta vista)")
      : E.leyendaCategorica([[E.ROLES.prueba, "Evaluación (prueba)"], [E.ROLES.entrenamiento, "Entrenamiento"], [E.ROLES.excluida, "Excluida por el margen de 10 km (solo espacial)"]], `Papel de cada área en el fold ${sel} (todas las áreas; los filtros no se aplican en esta vista)`);

    const folds = sel === "todos" ? [1, 2, 3, 4, 5] : [+sel];
    let filas = "";
    for (const d of Object.keys(C.DISENOS)) {
      filas += `<tr class="grupo"><td colspan="8">${C.NOMBRE_DISENO[d]}</td></tr>`;
      for (const k of folds) {
        const test = C.seleccionar(D, { fold: k }, d, "rf");
        const excl = d === "espacial_5f" ? D.excl_e.reduce((s, b) => s + ((b >> (k - 1)) & 1), 0) : 0;
        const entrenamiento = D.obs.length - test.length - excl;
        const ref = tam.find((t) => t.diseno === d && t.fold === k);
        const coincide = ref && ref.n_prueba === test.length && ref.n_excluidas_margen === excl && ref.n_entrenamiento_final === entrenamiento;
        const rm = C.MODELOS.map((m) => miles(C.metricas(D.obs, C.prediccion(D, d, m), test).rmse));
        filas += `<tr><td>Fold ${k}</td><td>${C.formatoNumero(test.length)}</td><td>${C.formatoNumero(excl)}</td><td>${C.formatoNumero(entrenamiento)}</td><td>${coincide ? "Sí" : "No"}</td>${rm.map((x) => `<td>${x}</td>`).join("")}</tr>`;
      }
    }
    $("v-tabla").innerHTML = `<thead><tr><th>Fold</th><th>Prueba</th><th>Excluidas</th><th>Entrenamiento</th><th>Coincide con tabla original</th><th>RMSE MCO</th><th>RMSE RF</th><th>RMSE GB</th></tr></thead><tbody>${filas}</tbody>`;

    const puntos = (d) => C.MODELOS.flatMap((m) => [1, 2, 3, 4, 5].map((k) => {
      const t = C.seleccionar(D, { fold: k }, d, m);
      return { value: [C.NOMBRE_MODELO[m], +(C.metricas(D.obs, C.prediccion(D, d, m), t).rmse / 1000).toFixed(2)], fold: k };
    }));
    this.g.setOption({
      textStyle: textoBase, animation: false, grid: { left: 56, right: 16, top: 30, bottom: 56 },
      legend: { bottom: 0, textStyle: { fontSize: 11 } },
      tooltip: { trigger: "item", formatter: (q) => `${q.seriesName} · fold ${q.data.fold}<br>${q.value[0]}: ${miles(q.value[1] * 1000)}` },
      xAxis: { type: "category", data: C.MODELOS.map((m) => C.NOMBRE_MODELO[m]), ...ejeBase },
      yAxis: { type: "value", name: "RMSE del fold, miles de USD", scale: true, ...ejeBase, nameTextStyle: { ...ejeBase.nameTextStyle, align: "left" } },
      series: Object.keys(C.DISENOS).map((d, j) => ({
        name: C.NOMBRE_DISENO[d], type: "scatter", symbolSize: 10, symbolOffset: [j === 0 ? -14 : 14, 0],
        itemStyle: { color: COLOR_DISENO[d], borderColor: "#fff", borderWidth: 1 }, data: puntos(d),
      })),
    }, true);
  },
  mostrar() { for (const x of Object.values(this.m)) x.mapa.invalidateSize(); },
};

// ---------- D. Riesgo y error ----------
vistas.riesgo = {
  iniciar() {
    this.modo = segmentado("r-modo", () => this.render());
    this.mapa = crearMapa("r-mapa");
    this.capa = new CapaPuntos(D.lat, D.lon).addTo(this.mapa);
    this.capa.alPasar((i) => tooltipArea(i, estado.diseno, estado.modeloA)).alClic((i) => fichaArea(i, "r-celda"));
    this.celdas = capaCeldas(this.mapa, D.celdas, D.meta.tamano_celda_grados);
    this.g = { seg: grafico("r-segmentos"), cajas: grafico("r-cajas") };
    this.g.seg.on("click", (p) => {
      const b = this.bandas[p.dataIndex];
      if (b) seleccionarRango(b.banda[0], b.banda[0] === b.banda[1] ? MAX_DEFECTO : b.banda[1]);
    });
  },
  render() {
    const modo = this.modo();
    const idx = seleccion(true);
    const pA = C.prediccion(D, estado.diseno, estado.modeloA);
    const filas = C.porCelda(D, seleccion(true, false), estado.diseno);
    const tipCelda = (f) => `<strong>Celda ${D.celdas[f.celda].id}</strong> · ${f.n} áreas${f.n < N_MIN ? " — soporte insuficiente" : ""}<br>${C.MODELOS.map((m) => `RMSE ${C.NOMBRE_MODELO[m]}: ${miles(f[`rmse_${m}`])}`).join("<br>")}`;
    const borde = (f) => (f.celda === estado.celda ? "#d0673a" : f.n < N_MIN ? BORDE_SIN_SOPORTE : "#ffffff");
    if (modo === "signo") {
      const esc = E.divergente(200000);
      this.celdas.limpiar();
      this.capa.establecer(idx, (i) => esc.clase(pA[i] - D.obs[i]), esc.colores, ordenDesdeCentro(esc.colores.length));
      $("r-leyenda").innerHTML = E.leyendaHTML(esc, `Error con signo de ${C.NOMBRE_MODELO[estado.modeloA]} (USD de 1990)`, miles, "Petróleo: subestima. Terracota: sobreestima. Los errores grandes se dibujan encima.");
      $("r-titulo").textContent = `Sobre y subestimación · ${C.NOMBRE_MODELO[estado.modeloA]} · ${C.NOMBRE_DISENO[estado.diseno]} · ${C.formatoNumero(idx.length)} áreas`;
    } else if (modo === "dif") {
      const esc = E.divergente(30000);
      this.capa.establecer(new Int32Array(0), null, []);
      this.celdas.dibujar(filas, (f) => (f.n < N_MIN ? SIN_SOPORTE : esc.colores[esc.clase(f.rmse_rf - f.rmse_gb)]), { tooltip: (f) => `${tipCelda(f)}<br>Diferencia RF − GB: ${C.formatoUSD(f.rmse_rf - f.rmse_gb, { signo: true })}`, alClic: (f) => seleccionarCelda(f.celda), borde });
      $("r-leyenda").innerHTML = E.leyendaHTML(esc, "RMSE de Random Forest − RMSE de Gradient Boosting por celda (USD)", miles, `Negativo: RF con menor RMSE observado. Positivo: GB con menor RMSE observado. Blanco con borde gris: menos de ${N_MIN} áreas.`);
      $("r-titulo").textContent = `Diferencia geográfica Random Forest − Gradient Boosting · ${C.NOMBRE_DISENO[estado.diseno]}`;
    } else {
      this.capa.establecer(new Int32Array(0), null, []);
      const conteo = { mco: 0, rf: 0, gb: 0, nulo: 0 };
      this.celdas.dibujar(filas, (f) => { const m = C.menorErrorObservado(f, N_MIN); conteo[m ?? "nulo"]++; return m ? E.CATEGORICO[m] : SIN_SOPORTE; },
        { tooltip: (f) => `${tipCelda(f)}<br>Menor RMSE observado: ${C.menorErrorObservado(f, N_MIN) ? C.NOMBRE_MODELO[C.menorErrorObservado(f, N_MIN)] : "soporte insuficiente"}`, alClic: (f) => seleccionarCelda(f.celda), borde });
      $("r-leyenda").innerHTML = E.leyendaCategorica([...C.MODELOS.map((m) => [E.CATEGORICO[m], `${C.NOMBRE_MODELO[m]} (${conteo[m]} celdas)`]), [BORDE_SIN_SOPORTE, `Soporte insuficiente, &lt; ${N_MIN} áreas, en blanco (${conteo.nulo})`]], "Modelo con menor RMSE observado por celda") +
        `<div class="leyenda-nota">Retrospectivo: describe estas áreas en 1990, no recomienda un modelo para regiones nuevas. Diferencias pequeñas pueden no ser estables.</div>`;
      $("r-titulo").textContent = `Menor error observado por celda · ${C.NOMBRE_DISENO[estado.diseno]}`;
    }
    const mt = C.metricas(D.obs, pA, idx);
    $("r-resumen").innerHTML = mt.n === 0 ? avisoTamano(0) : `<p class="kpi-titulo">${C.NOMBRE_MODELO[estado.modeloA]} · selección actual</p>${avisoTamano(mt.n)}<div class="kpis">
      <div class="kpi"><div class="v">${pct(mt.pct_sobre)}</div><div class="e">Sobreestimadas</div></div>
      <div class="kpi"><div class="v">${pct(100 - mt.pct_sobre)}</div><div class="e">Subestimadas o exactas</div></div>
      <div class="kpi"><div class="v">${C.formatoUSD(mt.sesgo, { miles: true, signo: true })}</div><div class="e">Sesgo medio</div></div>
      <div class="kpi"><div class="v">${C.formatoNumero(mt.n)}</div><div class="e">Áreas</div></div></div>`;
    this.panelCelda();
    this.segmentos();
    this.cajas();
  },
  panelCelda() {
    if (estado.celda == null) { $("r-celda").innerHTML = `<p class="tenue">Haga clic en un área (modo sobre y subestimación) o en una celda (modos por celda) para comparar los tres modelos en esa zona.</p>`; return; }
    const filtro = { obsMin: estado.obsMin, obsMax: estado.obsMax, celda: estado.celda };
    let html = `<h3 class="kpi-titulo">Celda ${D.celdas[estado.celda].id}: comparación de modelos</h3>`;
    const n = C.seleccionar(D, filtro, estado.diseno, "rf").length;
    html += avisoTamano(n);
    html += `<table class="tabla"><thead><tr><th>Diseño · modelo</th><th>n</th><th>RMSE</th><th>MAE</th><th>Sesgo</th></tr></thead><tbody>`;
    for (const d of Object.keys(C.DISENOS)) {
      const idx = C.seleccionar(D, filtro, d, "rf");
      for (const m of C.MODELOS) {
        const mt = C.metricas(D.obs, C.prediccion(D, d, m), idx);
        html += `<tr><td>${NOMBRE_CORTO_DISENO[d]} · ${C.NOMBRE_MODELO[m]}</td><td>${mt.n}</td><td>${miles(mt.rmse)}</td><td>${miles(mt.mae)}</td><td>${C.formatoUSD(mt.sesgo, { miles: true, signo: true })}</td></tr>`;
      }
    }
    $("r-celda").innerHTML = html + `</tbody></table><p class="tenue">El nivel de error no se aplica en esta tabla. Clic de nuevo en la celda o en × para quitar el filtro.</p>`;
  },
  segmentos() {
    const idx = seleccion(false);
    const bandas = D.meta.bandas_usd;
    const res = Object.fromEntries(C.MODELOS.map((m) => [m, C.porSegmento(D, idx, estado.diseno, m, bandas, D.meta.techo_usd)]));
    this.bandas = res.mco;
    const etiqueta = (b) => (b.banda[0] === b.banda[1] ? "Techo" : b.banda[1] - b.banda[0] === 1 ? "= 500" : `${b.banda[0] / 1000}–${b.banda[1] / 1000}`);
    $("r-titulo-seg").textContent = `Sesgo medio por banda de valor observado (miles de USD) · ${C.NOMBRE_DISENO[estado.diseno]} · clic en una banda para filtrar`;
    this.g.seg.setOption({
      textStyle: textoBase, animation: false, grid: { left: 56, right: 16, top: 30, bottom: 76 },
      legend: { bottom: 0, textStyle: { fontSize: 11 } },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, formatter: (ps) => {
        const k = ps[0].dataIndex;
        return `<strong>Banda ${etiqueta(this.bandas[k])}</strong> · n = ${this.bandas[k].n}<br>` + ps.map((q) => {
          const r = res[C.MODELOS[q.seriesIndex]][k];
          return `${q.seriesName}: sesgo ${C.formatoUSD(r.sesgo, { miles: true, signo: true })}, MAE ${miles(r.mae)}`;
        }).join("<br>") + (this.bandas[k].banda[0] === D.meta.techo_usd ? "<br><em>Error medido contra 500.001 USD, no contra el valor real.</em>" : "");
      } },
      xAxis: { type: "category", data: this.bandas.map((b) => `${etiqueta(b)}\nn=${b.n}`), ...ejeBase, axisLabel: { ...ejeBase.axisLabel, interval: 0, fontSize: 10 } },
      yAxis: { type: "value", name: "Sesgo medio, miles de USD", ...ejeBase, nameTextStyle: { ...ejeBase.nameTextStyle, align: "left" } },
      series: C.MODELOS.map((m) => ({ name: C.NOMBRE_MODELO[m], type: "bar", data: res[m].map((r) => (r.n ? +(r.sesgo / 1000).toFixed(2) : null)), itemStyle: { color: E.CATEGORICO[m] } })),
    }, true);
  },
  cajas() {
    const filtro = filtroBase();
    $("r-titulo-cajas").textContent = `Error absoluto por fold · ${C.NOMBRE_MODELO[estado.modeloA]} (miles de USD; caja: p25–p75, bigotes: p5–p95)`;
    const datos = (d) => [1, 2, 3, 4, 5].map((k) => {
      const idx = C.seleccionar(D, { ...filtro, fold: k }, d, estado.modeloA);
      const r = C.resumenCaja(C.erroresAbsOrdenados(D, idx, d, estado.modeloA));
      return r[0] == null ? [] : r.map((v) => +(v / 1000).toFixed(2));
    });
    this.g.cajas.setOption({
      textStyle: textoBase, animation: false, grid: { left: 56, right: 16, top: 30, bottom: 56 },
      legend: { bottom: 0, textStyle: { fontSize: 11 } },
      tooltip: { trigger: "item", formatter: (q) => `${q.seriesName} · ${q.name}<br>p5 ${q.value[1]} · p25 ${q.value[2]} · mediana ${q.value[3]} · p75 ${q.value[4]} · p95 ${q.value[5]} (miles USD)` },
      xAxis: { type: "category", data: ["Fold 1", "Fold 2", "Fold 3", "Fold 4", "Fold 5"], ...ejeBase },
      yAxis: { type: "value", name: "|error|, miles de USD", ...ejeBase, nameTextStyle: { ...ejeBase.nameTextStyle, align: "left" } },
      series: Object.keys(C.DISENOS).map((d) => ({ name: C.NOMBRE_DISENO[d], type: "boxplot", data: datos(d), itemStyle: { color: d === "espacial_5f" ? "#dbe7ea" : "#f1f6f7", borderColor: COLOR_DISENO[d] }, boxWidth: [8, 22] })),
    }, true);
  },
  mostrar() { this.mapa.invalidateSize(); },
};

// ---------- Navegación y arranque ----------
function activarVista(nombre) {
  vistaActiva = nombre;
  for (const b of document.querySelectorAll(".pestanas button")) b.setAttribute("aria-selected", String(b.dataset.vista === nombre));
  for (const s of document.querySelectorAll(".vista")) s.hidden = s.id !== `vista-${nombre}`;
  const v = vistas[nombre];
  if (!v.iniciada) { v.iniciar(); v.iniciada = true; }
  v.mostrar();
  v.render();
  for (const g of graficos) g.resize();
}

function actualizar() {
  const v = vistas[vistaActiva];
  if (v.iniciada) v.render();
}

async function arrancar() {
  const r = await fetch("data/dashboard_data.json");
  if (!r.ok) throw new Error(`No se pudieron cargar los datos (${r.status})`);
  D = await r.json();
  N_MIN = D.meta.n_minimo_soporte;
  iniciarFiltros();
  escribirFiltros();
  for (const b of document.querySelectorAll(".pestanas button")) b.addEventListener("click", () => activarVista(b.dataset.vista));
  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => graficos.forEach((g) => g.resize()), 150); });
  activarVista("explorador");
  $("cargando").hidden = true;
  window.__dashboard = { estado, datos: D, activarVista, listo: true };
}

arrancar().catch((e) => { $("cargando").textContent = `Error al cargar el tablero: ${e.message}`; console.error(e); });
