"""Prepara los datos del dashboard a partir de las salidas originales, sin reentrenar modelos.

Uso (desde la raíz del repositorio):
    python3 dashboard/build/build_data.py           # valida y escribe dashboard/data y dashboard/tests/fixtures.json
    python3 dashboard/build/build_data.py --check   # valida y comprueba que los archivos publicados están al día

Toda comprobación fallida detiene el script con código 1. Transformaciones aplicadas:
- Unidades: valores en cientos de miles de USD de 1990 -> USD (x 100.000), redondeados a 1 USD.
- Una sola fila por área censal (row_id); las predicciones de cada diseño son columnas, no filas duplicadas.
- Exclusiones por margen: se toman de outputs/asignacion_folds.csv y se reconstruyen con la regla original
  (haversine < 10 km respecto de alguna área de prueba) para verificarlas.
"""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.neighbors import BallTree

RAIZ = Path(__file__).resolve().parents[2]
DESTINO = RAIZ / "dashboard" / "data" / "dashboard_data.json"
FIXTURES = RAIZ / "dashboard" / "tests" / "fixtures.json"
DISENOS = {"aleatorio_5f": "a", "espacial_5f": "e"}
MODELOS = ["mco", "rf", "gb"]
USD = 100_000
# Valores de la tabla de validación obligatoria (USD redondeados) y reducciones del RMSE frente a MCO (%).
RMSE_ESPERADO = {("aleatorio_5f", "mco"): 72768, ("espacial_5f", "mco"): 73964,
                 ("aleatorio_5f", "rf"): 50201, ("espacial_5f", "rf"): 65642,
                 ("aleatorio_5f", "gb"): 51605, ("espacial_5f", "gb"): 62729}
REDUCCION_ESPERADA = {("aleatorio_5f", "rf"): 31.0, ("espacial_5f", "rf"): 11.3,
                      ("aleatorio_5f", "gb"): 29.1, ("espacial_5f", "gb"): 15.2}


class FalloValidacion(RuntimeError):
    pass


def exigir(condicion, mensaje):
    if not condicion:
        raise FalloValidacion(mensaje)
    print(f"  OK  {mensaje}")


def sha256(ruta):
    return hashlib.sha256(ruta.read_bytes()).hexdigest()


def metricas_usd(obs, pred):
    """Métricas sobre las observaciones indicadas, en USD. Percentiles con interpolación lineal (numpy)."""
    e = pred - obs
    ae = np.abs(e)
    sst = float(np.sum((obs - obs.mean()) ** 2))
    return {"n": int(len(obs)), "rmse": float(np.sqrt(np.mean(e ** 2))), "mae": float(ae.mean()),
            "r2": 1 - float(np.sum(e ** 2)) / sst if sst > 0 else None, "sesgo": float(e.mean()),
            "mediana_abs": float(np.percentile(ae, 50)), "p90_abs": float(np.percentile(ae, 90)),
            "pct_menor_50k": float(100 * np.mean(ae < 50_000))}


def cargar():
    cfg = json.loads((RAIZ / "config.json").read_text(encoding="utf-8"))
    base = pd.read_csv(RAIZ / cfg["datos"]["ruta"])
    exigir(sha256(RAIZ / cfg["datos"]["ruta"]) == cfg["datos"]["sha256"], "huella del CSV original coincide con config.json")
    pred = pd.read_csv(RAIZ / "outputs" / "predicciones.csv")
    asig = pd.read_csv(RAIZ / "outputs" / "asignacion_folds.csv", keep_default_na=False)
    met = pd.read_csv(RAIZ / "outputs" / "metricas.csv")
    tam = pd.read_csv(RAIZ / "outputs" / "tamanos_entrenamiento.csv")
    return cfg, base, pred, asig, met, tam


def construir():
    print("Validando y construyendo datos del dashboard")
    cfg, base, pred, asig, met, tam = cargar()
    n = len(base)
    exigir(n == cfg["datos"]["filas_esperadas"] == 20640, "20.640 áreas censales en el CSV original")
    exigir(list(asig["row_id"]) == list(range(n)), "asignacion_folds: un row_id por área, 0…20.639, sin duplicados")

    # Coordenadas de la asignación frente al CSV original
    exigir(np.array_equal(asig["latitud"].to_numpy(), base["Latitude"].to_numpy())
           and np.array_equal(asig["longitud"].to_numpy(), base["Longitude"].to_numpy()),
           "asignacion_folds: coordenadas idénticas al CSV original por row_id")

    tamano = cfg["disenos"]["espacial_5f"]["tamano_celda_grados"]
    ci = np.floor(base["Latitude"].to_numpy() / tamano).astype(int)
    cj = np.floor(base["Longitude"].to_numpy() / tamano).astype(int)
    exigir(np.array_equal(ci, asig["celda_lat"]) and np.array_equal(cj, asig["celda_lon"]),
           "celdas de 0,5° = floor(lat/0,5), floor(lon/0,5), como en el protocolo")

    obs_usd = np.round(base["MedHouseVal"].to_numpy() * USD).astype(np.int64)
    exigir(obs_usd.max() == 500_001 and int((obs_usd == 500_001).sum()) == cfg["datos"]["n_techo_esperado"],
           "conversión a USD: techo 5,00001 -> 500.001 USD en 965 áreas")

    columnas, metricas_calc = {}, {}
    for diseno, k in DISENOS.items():
        p = pred[pred["diseno"] == diseno].copy()
        exigir(len(p) == n and p["row_id"].is_unique, f"{diseno}: 20.640 predicciones, una por área (sin duplicados)")
        p = p.set_index("row_id").sort_index()
        exigir(list(p.index) == list(range(n)), f"{diseno}: row_id cubre exactamente 0…20.639")
        exigir(np.array_equal(p["latitud"].to_numpy(), base["Latitude"].to_numpy())
               and np.array_equal(p["longitud"].to_numpy(), base["Longitude"].to_numpy())
               and np.array_equal(p["observado"].to_numpy(), base["MedHouseVal"].to_numpy()),
               f"{diseno}: coordenadas y valor observado coinciden con el CSV original por row_id")
        col_fold = "fold_aleatorio" if k == "a" else "fold_espacial"
        exigir(np.array_equal(p["fold"].to_numpy(), asig[col_fold].to_numpy()),
               f"{diseno}: fold de predicciones = fold de asignacion_folds")
        exigir(sorted(p["fold"].unique()) == [1, 2, 3, 4, 5], f"{diseno}: cinco folds")
        columnas[f"fold_{k}"] = p["fold"].astype(int).tolist()
        for m in MODELOS:
            usd = np.round(p[f"pred_{m}"].to_numpy() * USD).astype(np.int64)
            columnas[f"p_{k}_{m}"] = usd.tolist()
            mt = metricas_usd(obs_usd.astype(float), usd.astype(float))
            metricas_calc[(diseno, m)] = mt
            ref = met[(met["diseno"] == diseno) & (met["modelo"] == m) & (met["nivel"] == "global")].iloc[0]
            exigir(abs(mt["rmse"] - ref["rmse_usd"]) < 1 and abs(mt["mae"] - ref["mae_usd"]) < 1
                   and abs(mt["r2"] - ref["r2"]) < 1e-6,
                   f"{diseno} {m}: RMSE/MAE/R² desde datos del dashboard = metricas.csv (±1 USD)")
            exigir(round(mt["rmse"]) == RMSE_ESPERADO[(diseno, m)],
                   f"{diseno} {m}: RMSE = {RMSE_ESPERADO[(diseno, m)]:,} USD (tabla obligatoria)".replace(",", "."))
    for (d, m), esperado in REDUCCION_ESPERADA.items():
        red = 100 * (1 - metricas_calc[(d, m)]["rmse"] / metricas_calc[(d, "mco")]["rmse"])
        exigir(round(red, 1) == esperado, f"{d} {m}: reducción del RMSE frente a MCO = {esperado} %")

    # Exclusiones por margen: tabla original + reconstrucción con la regla del protocolo
    margen = cfg["disenos"]["espacial_5f"]["margen_km"]
    exigir(margen == 10.0, "margen espacial de 10 km según config.json")
    radio = cfg["disenos"]["espacial_5f"]["radio_tierra_km"]
    mascara = np.zeros(n, dtype=int)
    for i, texto in enumerate(asig["excluida_por_margen_en_folds"]):
        for f in str(texto).split(";"):
            if f:
                mascara[i] |= 1 << (int(f) - 1)
    coords = np.radians(base[["Latitude", "Longitude"]].to_numpy())
    fold_e = asig["fold_espacial"].to_numpy()
    for f in range(1, 6):
        test, train = fold_e == f, fold_e != f
        d, _ = BallTree(coords[test], metric="haversine").query(coords[train], k=1)
        reconstruida = np.zeros(n, dtype=bool)
        reconstruida[np.where(train)[0][d[:, 0] * radio < margen]] = True
        de_tabla = (mascara & (1 << (f - 1))) > 0
        fila = tam[(tam["diseno"] == "espacial_5f") & (tam["fold"] == f)].iloc[0]
        exigir(np.array_equal(reconstruida, de_tabla) and int(de_tabla.sum()) == fila["n_excluidas_margen"]
               and int(train.sum() - de_tabla.sum()) == fila["n_entrenamiento_final"],
               f"fold espacial {f}: {int(de_tabla.sum())} exclusiones reconstruidas = tabla original = tamanos_entrenamiento")
    for f in range(1, 6):
        fila = tam[(tam["diseno"] == "aleatorio_5f") & (tam["fold"] == f)].iloc[0]
        exigir(int((asig["fold_aleatorio"] == f).sum()) == fila["n_prueba"] == 4128, f"fold aleatorio {f}: 4.128 áreas de prueba")
    celdas_por_fold = pd.Series(fold_e).groupby(asig["celda_id"].to_numpy()).nunique()
    exigir(bool((celdas_por_fold == 1).all()), "cada celda de 0,5° pertenece a un único fold espacial")

    celdas = sorted(set(zip(ci.tolist(), cj.tolist())))
    idx_celda = {c: i for i, c in enumerate(celdas)}
    globales = met[(met["nivel"] == "global") & (met["diseno"].isin(DISENOS)) & (met["modelo"].isin(MODELOS))]
    por_fold = met[(met["nivel"] == "fold") & (met["diseno"].isin(DISENOS)) & (met["modelo"].isin(MODELOS))]
    imp = pd.read_csv(RAIZ / "outputs" / "importancias.csv")
    datos = {
        "meta": {
            "titulo": "California Housing | Inteligencia espacial y riesgo predictivo",
            "n": n, "unidad": "USD de 1990", "factor_usd": USD, "techo_usd": 500_001, "margen_km": margen,
            "tamano_celda_grados": tamano, "n_minimo_soporte": cfg["segmentos"]["n_minimo_celda_mapa"],
            "bandas_usd": [round(b * USD) for b in cfg["segmentos"]["bandas_valor_observado"]],
            "fuentes": {r: sha256(RAIZ / r) for r in ["data/california_housing.csv", "outputs/predicciones.csv",
                                                       "outputs/asignacion_folds.csv", "outputs/metricas.csv",
                                                       "outputs/tamanos_entrenamiento.csv", "outputs/importancias.csv"]},
        },
        "lat": base["Latitude"].round(2).tolist(),
        "lon": base["Longitude"].round(2).tolist(),
        "obs": obs_usd.tolist(),
        "celda": [idx_celda[(a, b)] for a, b in zip(ci.tolist(), cj.tolist())],
        "excl_e": mascara.tolist(),
        **columnas,
        "celdas": [{"id": f"{a}_{b}", "lat0": a * tamano, "lon0": b * tamano} for a, b in celdas],
        "referencia": {
            "metricas_globales": [{"diseno": r.diseno, "modelo": r.modelo, "rmse_usd": r.rmse_usd, "mae_usd": r.mae_usd,
                                   "r2": r.r2} for r in globales.itertuples()],
            "metricas_por_fold": [{"diseno": r.diseno, "modelo": r.modelo, "fold": int(r.fold), "n_entrenamiento": int(r.n_entrenamiento),
                                   "n_prueba": int(r.n_prueba), "rmse_usd": r.rmse_usd, "mae_usd": r.mae_usd}
                                  for r in por_fold.itertuples()],
            "tamanos": tam[tam["diseno"].isin(DISENOS)].replace({np.nan: None}).to_dict(orient="records"),
            "importancias": imp.to_dict(orient="records"),
        },
    }
    exigir(len(datos["celdas"]) == 176, "176 celdas de 0,5° con observaciones")
    return datos, fixtures(datos, metricas_calc)


def fixtures(datos, metricas_calc):
    """Valores esperados calculados en Python para las pruebas JavaScript (verificación cruzada)."""
    obs = np.array(datos["obs"], dtype=float)
    col = lambda d, m: np.array(datos[f"p_{DISENOS[d]}_{m}"], dtype=float)
    casos = []
    for (d, m), mt in metricas_calc.items():
        casos.append({"nombre": f"global {d} {m}", "diseno": d, "modelo": m, "filtro": {}, "esperado": mt})
    # Rango observado semiabierto [min, max) en USD
    sel = (obs >= 100_000) & (obs < 200_000)
    casos.append({"nombre": "rango 100k-200k espacial rf", "diseno": "espacial_5f", "modelo": "rf",
                  "filtro": {"obsMin": 100_000, "obsMax": 200_000},
                  "esperado": metricas_usd(obs[sel], col("espacial_5f", "rf")[sel])})
    ae = np.abs(col("aleatorio_5f", "gb") - obs)
    sel = ae >= 100_000
    casos.append({"nombre": "nivel de error >=100k aleatorio gb", "diseno": "aleatorio_5f", "modelo": "gb",
                  "filtro": {"nivelError": "ge100"}, "esperado": metricas_usd(obs[sel], col("aleatorio_5f", "gb")[sel])})
    ae = np.abs(col("espacial_5f", "mco") - obs)
    sel = (obs >= 300_000) & (obs < 501_000) & (ae >= 25_000) & (ae < 50_000)
    casos.append({"nombre": "rango 300k-techo + error 25-50k espacial mco", "diseno": "espacial_5f", "modelo": "mco",
                  "filtro": {"obsMin": 300_000, "obsMax": 501_000, "nivelError": "25a50"},
                  "esperado": metricas_usd(obs[sel], col("espacial_5f", "mco")[sel])})
    i_celda = next(i for i, c in enumerate(datos["celdas"]) if c["id"] == "75_-245")
    sel = np.array(datos["celda"]) == i_celda
    casos.append({"nombre": "celda 75_-245 espacial rf", "diseno": "espacial_5f", "modelo": "rf",
                  "filtro": {"celda": i_celda}, "esperado": metricas_usd(obs[sel], col("espacial_5f", "rf")[sel])})
    casos.append({"nombre": "selección vacía", "diseno": "espacial_5f", "modelo": "rf",
                  "filtro": {"obsMin": 600_000, "obsMax": 700_000}, "esperado": {"n": 0}})
    bandas = datos["meta"]["bandas_usd"]
    seg = []
    for a, b in zip(bandas[:-1], bandas[1:]):
        s = (obs >= a) & (obs < b)
        seg.append({"banda": [a, b], **metricas_usd(obs[s], col("espacial_5f", "gb")[s])})
    s = obs == 500_001
    seg.append({"banda": [500_001, 500_001], **metricas_usd(obs[s], col("espacial_5f", "gb")[s])})
    return {"casos": casos, "segmentos_espacial_gb": seg,
            "conteos_fold": {d: [int((np.array(datos[f"fold_{k}"]) == f).sum()) for f in range(1, 6)] for d, k in DISENOS.items()},
            "excluidas_por_fold": [int(((np.array(datos["excl_e"]) >> (f - 1)) & 1).sum()) for f in range(1, 6)],
            "obs_row0": datos["obs"][0], "obs_row0_original": 4.526}


def serializar(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def main():
    try:
        datos, fx = construir()
    except FalloValidacion as e:
        print(f"FALLO: {e}")
        return 1
    contenido_datos, contenido_fx = serializar(datos), json.dumps(fx, ensure_ascii=False, indent=1)
    if "--check" in sys.argv:
        al_dia = DESTINO.read_text(encoding="utf-8") == contenido_datos and FIXTURES.read_text(encoding="utf-8") == contenido_fx
        print("Archivos publicados al día" if al_dia else "FALLO: dashboard/data o fixtures no coinciden con la reconstrucción")
        return 0 if al_dia else 1
    DESTINO.write_text(contenido_datos, encoding="utf-8")
    FIXTURES.write_text(contenido_fx, encoding="utf-8")
    print(f"Escrito {DESTINO.relative_to(RAIZ)} ({DESTINO.stat().st_size / 1e6:.2f} MB) y {FIXTURES.relative_to(RAIZ)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
