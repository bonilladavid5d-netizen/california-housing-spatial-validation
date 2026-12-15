// Escalas de color discretas (clases) y leyendas. Secuencial para valores, divergente centrada en cero para errores con signo.

const SECUENCIAL = ["#c4dde2", "#a3cad2", "#80b4bf", "#5e9dab", "#418596", "#2a6d80", "#1a5469", "#0e3b52", "#06243a"];
// Divergente: subestimación (predicho < observado) en petróleo, sobreestimación en terracota, gris neutro en cero.
const DIVERGENTE = ["#0b4a5e", "#2e7a8c", "#6fa9b4", "#a9cbd0", "#c2c3bd", "#ecc3a2", "#dc9566", "#b9612f", "#843a12"];
export const CATEGORICO = { mco: "#4a5d75", rf: "#d0673a", gb: "#1f8f84", vacio: "#c9ccd1" };
export const FOLDS = ["#1f4e79", "#d0673a", "#1f8f84", "#c99a12", "#8a5aa8"];
export const ROLES = { prueba: "#0d3a55", entrenamiento: "#a9c6cc", excluida: "#d0673a" };

/** Escala secuencial con cortes uniformes entre min y max (valores fuera se recortan). */
export function secuencial(min, max) {
  const k = SECUENCIAL.length;
  return {
    tipo: "secuencial", colores: SECUENCIAL, min, max,
    clase: (v) => Math.max(0, Math.min(k - 1, Math.floor(((v - min) / (max - min)) * k))),
  };
}

/** Escala divergente simétrica en ±limite, con la clase central para |v| pequeño. */
export function divergente(limite) {
  const k = DIVERGENTE.length;
  const mitad = (k - 1) / 2;
  return {
    tipo: "divergente", colores: DIVERGENTE, min: -limite, max: limite,
    clase: (v) => {
      const t = Math.max(-1, Math.min(1, v / limite));
      return Math.round(mitad + t * mitad);
    },
  };
}

/** Escala categórica a partir de una lista de colores. */
export const categorica = (colores) => ({ tipo: "categorica", colores, clase: (v) => v });

/** Leyenda HTML de una escala continua discretizada, con unidades. */
export function leyendaHTML(escala, titulo, formato, notas = "") {
  const sw = escala.colores.map((c) => `<span style="background:${c}"></span>`).join("");
  const medio = escala.tipo === "divergente" ? `<span>0</span>` : `<span>${formato((escala.min + escala.max) / 2)}</span>`;
  return `<div class="leyenda-titulo">${titulo}</div><div class="leyenda-barra">${sw}</div>
    <div class="leyenda-ejes"><span>${formato(escala.min)}${escala.tipo === "divergente" ? " o menos" : ""}</span>${medio}<span>${formato(escala.max)} o más</span></div>${notas ? `<div class="leyenda-nota">${notas}</div>` : ""}`;
}

export function leyendaCategorica(items, titulo) {
  return `<div class="leyenda-titulo">${titulo}</div><ul class="leyenda-cat">${items
    .map(([c, t]) => `<li><span style="background:${c}"></span>${t}</li>`).join("")}</ul>`;
}
