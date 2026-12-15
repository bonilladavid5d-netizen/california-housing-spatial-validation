// Ejecuta la suite en node (CI de GitHub Actions): node dashboard/tests/run_node.mjs
import { readFileSync } from "node:fs";
import { ejecutar } from "./suite.mjs";

const leer = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const res = ejecutar(leer("../data/dashboard_data.json"), leer("./fixtures.json"));
for (const r of res) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.nombre}${r.ok ? "" : ` — ${r.error}`}`);
const fallos = res.filter((r) => !r.ok).length;
console.log(`\n${res.length - fallos} PASS, ${fallos} FAIL`);
process.exit(fallos ? 1 : 0);
