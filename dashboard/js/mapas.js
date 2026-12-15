// Mapas Leaflet: capa de puntos en un único canvas (sin elementos HTML por área) y celdas de 0,5°.
/* global L */

export const CALIFORNIA = [[32.5, -124.4], [42.0, -114.1]];
const ATRIBUCION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function crearMapa(contenedor) {
  const mapa = L.map(contenedor, { preferCanvas: true, zoomControl: true, zoomSnap: 0.25, zoomDelta: 0.5, minZoom: 4.5, maxZoom: 13, attributionControl: true })
    .fitBounds(CALIFORNIA, { padding: [4, 4] });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 13, attribution: ATRIBUCION, className: "teselas-base" }).addTo(mapa);
  mapa.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  mapa.setMaxBounds([[30.5, -127.5], [44, -110]]);
  return mapa;
}

/** Sincroniza vista entre mapas (comparación simultánea). */
export function sincronizar(mapas) {
  let moviendo = false;
  for (const m of mapas) {
    m.on("move", () => {
      if (moviendo) return;
      moviendo = true;
      for (const otro of mapas) if (otro !== m) otro.setView(m.getCenter(), m.getZoom(), { animate: false });
      moviendo = false;
    });
  }
}

export const CapaPuntos = L.Layer.extend({
  initialize(lat, lon) {
    this._lat = lat; this._lon = lon;
    this._idx = new Int32Array(0); this._clase = null; this._colores = []; this._ordenClases = null;
  },
  onAdd(mapa) {
    this._mapa = mapa;
    this._canvas = L.DomUtil.create("canvas", "capa-puntos leaflet-zoom-hide");
    mapa.getPanes().overlayPane.appendChild(this._canvas);
    mapa.on("moveend zoomend resize viewreset", this._redibujar, this);
    mapa.on("zoomstart", this._ocultar, this);
    mapa.on("mousemove", this._alMover, this);
    mapa.on("click", this._alClic, this);
    mapa.on("mouseout", () => this._tooltip && mapa.closeTooltip(this._tooltip));
    this._redibujar();
  },
  onRemove(mapa) {
    L.DomUtil.remove(this._canvas);
    mapa.off("moveend zoomend resize viewreset", this._redibujar, this);
    mapa.off("zoomstart", this._ocultar, this);
    mapa.off("mousemove", this._alMover, this);
    mapa.off("click", this._alClic, this);
  },
  /** idx: áreas a dibujar; clase(i): índice de color; colores: paleta; ordenClases: orden de dibujo (lo último queda encima). */
  // mezclar: dibuja en el orden de idx (sin agrupar por color) para que ninguna categoría tape a las demás.
  establecer(idx, clase, colores, ordenClases = null, { mezclar = false } = {}) {
    this._idx = idx; this._clase = clase; this._colores = colores; this._ordenClases = ordenClases; this._mezclar = mezclar;
    if (this._mapa) this._redibujar();
  },
  alPasar(fn) { this._fnPasar = fn; return this; },
  alClic(fn) { this._fnClic = fn; return this; },
  _ocultar() { if (this._canvas) this._canvas.style.visibility = "hidden"; },
  _radio() { const z = this._mapa.getZoom(); return z <= 5 ? 1.3 : z <= 6 ? 1.8 : z <= 7 ? 2.4 : z <= 9 ? 3.2 : 4.2; },
  _redibujar() {
    if (!this._mapa || !this._canvas) return;
    const tam = this._mapa.getSize();
    const dpr = window.devicePixelRatio || 1;
    const c = this._canvas;
    c.width = tam.x * dpr; c.height = tam.y * dpr; c.style.width = `${tam.x}px`; c.style.height = `${tam.y}px`;
    L.DomUtil.setPosition(c, this._mapa.containerPointToLayerPoint([0, 0]));
    c.style.visibility = "visible";
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, tam.x, tam.y);
    if (!this._clase || !this._idx.length) { this._rejilla = new Map(); return; }
    const r = this._radio();
    const k = this._colores.length;
    const porClase = Array.from({ length: k }, () => []);
    const xs = new Float32Array(this._idx.length), ys = new Float32Array(this._idx.length);
    const rejilla = new Map();
    const celdaPx = 12;
    for (let j = 0; j < this._idx.length; j++) {
      const i = this._idx[j];
      const p = this._mapa.latLngToContainerPoint([this._lat[i], this._lon[i]]);
      xs[j] = p.x; ys[j] = p.y;
      if (p.x < -r || p.y < -r || p.x > tam.x + r || p.y > tam.y + r) continue;
      porClase[this._clase(i)].push(j);
      const clave = `${Math.floor(p.x / celdaPx)},${Math.floor(p.y / celdaPx)}`;
      if (!rejilla.has(clave)) rejilla.set(clave, []);
      rejilla.get(clave).push(j);
    }
    if (this._mezclar) {
      ctx.globalAlpha = 0.88;
      for (let j = 0; j < this._idx.length; j++) {
        if (xs[j] < -r || ys[j] < -r || xs[j] > tam.x + r || ys[j] > tam.y + r) continue;
        ctx.fillStyle = this._colores[this._clase(this._idx[j])];
        ctx.beginPath(); ctx.arc(xs[j], ys[j], r, 0, 2 * Math.PI); ctx.fill();
      }
      ctx.globalAlpha = 1;
      this._xs = xs; this._ys = ys; this._rejilla = rejilla; this._celdaPx = celdaPx;
      return;
    }
    const orden = this._ordenClases ?? [...Array(k).keys()];
    for (const cl of orden) {
      const lista = porClase[cl];
      if (!lista.length) continue;
      ctx.beginPath();
      for (const j of lista) { ctx.moveTo(xs[j] + r, ys[j]); ctx.arc(xs[j], ys[j], r, 0, 2 * Math.PI); }
      ctx.fillStyle = this._colores[cl];
      ctx.globalAlpha = 0.88;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this._xs = xs; this._ys = ys; this._rejilla = rejilla; this._celdaPx = celdaPx;
  },
  _cercano(punto) {
    if (!this._rejilla) return null;
    const cx = Math.floor(punto.x / this._celdaPx), cy = Math.floor(punto.y / this._celdaPx);
    let mejor = null, dMejor = Math.max(6, this._radio() + 3) ** 2;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const j of this._rejilla.get(`${cx + dx},${cy + dy}`) ?? []) {
        const d = (this._xs[j] - punto.x) ** 2 + (this._ys[j] - punto.y) ** 2;
        if (d < dMejor) { dMejor = d; mejor = this._idx[j]; }
      }
    }
    return mejor;
  },
  _alMover(ev) {
    const i = this._cercano(ev.containerPoint);
    this._mapa.getContainer().style.cursor = i == null ? "" : "pointer";
    if (i == null || !this._fnPasar) { if (this._tooltip) this._mapa.closeTooltip(this._tooltip); return; }
    const html = this._fnPasar(i);
    if (!this._tooltip) this._tooltip = L.tooltip({ direction: "top", offset: [0, -6], className: "tip" });
    this._tooltip.setLatLng([this._lat[i], this._lon[i]]).setContent(html);
    this._mapa.openTooltip(this._tooltip);
  },
  _alClic(ev) {
    const i = this._cercano(ev.containerPoint);
    if (i != null && this._fnClic) { L.DomEvent.stop(ev); this._fnClic(i); }
  },
});

/** Capa de celdas de 0,5° (rectángulos en canvas). Son una agregación analítica, no límites administrativos. */
export function capaCeldas(mapa, celdas, tamano) {
  const grupo = L.featureGroup().addTo(mapa);
  return {
    grupo,
    dibujar(filas, color, { tooltip, alClic, borde = null } = {}) {
      grupo.clearLayers();
      for (const f of filas) {
        const c = celdas[f.celda];
        const r = L.rectangle([[c.lat0, c.lon0], [c.lat0 + tamano, c.lon0 + tamano]], {
          weight: borde ? 1.2 : 0.6, color: borde ? borde(f) : "#ffffff", fillColor: color(f), fillOpacity: 0.85, opacity: 1,
        });
        if (tooltip) r.bindTooltip(() => tooltip(f), { sticky: true, className: "tip" });
        if (alClic) r.on("click", (e) => { L.DomEvent.stop(e); alClic(f); });
        grupo.addLayer(r);
      }
    },
    limpiar() { grupo.clearLayers(); },
  };
}
