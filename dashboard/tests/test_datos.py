"""Pruebas Python de los datos publicados del dashboard. Uso: python3 -m unittest discover -s dashboard/tests -p 'test_*.py'"""
import json
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

RAIZ = Path(__file__).resolve().parents[2]
D = json.loads((RAIZ / "dashboard" / "data" / "dashboard_data.json").read_text(encoding="utf-8"))


class TestDatosDashboard(unittest.TestCase):
    def test_una_fila_por_area_y_columnas_completas(self):
        n = D["meta"]["n"]
        self.assertEqual(n, 20640)
        for k in ["lat", "lon", "obs", "celda", "excl_e", "fold_a", "fold_e", "p_a_mco", "p_a_rf", "p_a_gb", "p_e_mco", "p_e_rf", "p_e_gb"]:
            self.assertEqual(len(D[k]), n, k)

    def test_cruce_por_row_id_con_predicciones_originales(self):
        pred = pd.read_csv(RAIZ / "outputs" / "predicciones.csv")
        for diseno, k in {"aleatorio_5f": "a", "espacial_5f": "e"}.items():
            p = pred[pred["diseno"] == diseno].set_index("row_id").sort_index()
            self.assertFalse(p.index.duplicated().any())
            np.testing.assert_array_equal(p["fold"].to_numpy(), D[f"fold_{k}"])
            for m in ["mco", "rf", "gb"]:
                np.testing.assert_allclose(np.array(D[f"p_{k}_{m}"]), p[f"pred_{m}"].to_numpy() * 100000, atol=0.5)
            np.testing.assert_array_equal(np.array(D["obs"]), np.round(p["observado"].to_numpy() * 100000))

    def test_conversion_usd(self):
        base = pd.read_csv(RAIZ / "data" / "california_housing.csv")
        np.testing.assert_array_equal(np.array(D["obs"]), np.round(base["MedHouseVal"].to_numpy() * 100000).astype(int))
        self.assertEqual(D["meta"]["factor_usd"], 100000)
        self.assertEqual(D["meta"]["techo_usd"], 500001)

    def test_rmse_tabla_obligatoria(self):
        obs = np.array(D["obs"], dtype=float)
        esperado = {("a", "mco"): 72768, ("e", "mco"): 73964, ("a", "rf"): 50201, ("e", "rf"): 65642, ("a", "gb"): 51605, ("e", "gb"): 62729}
        for (k, m), v in esperado.items():
            self.assertEqual(round(float(np.sqrt(np.mean((np.array(D[f"p_{k}_{m}"]) - obs) ** 2)))), v, (k, m))

    def test_exclusiones_y_celdas(self):
        tam = pd.read_csv(RAIZ / "outputs" / "tamanos_entrenamiento.csv")
        excl = np.array(D["excl_e"])
        fold = np.array(D["fold_e"])
        for f in range(1, 6):
            bit = (excl >> (f - 1)) & 1
            self.assertEqual(int(bit.sum()), int(tam[(tam.diseno == "espacial_5f") & (tam.fold == f)].n_excluidas_margen.iloc[0]))
            self.assertEqual(int((bit[fold == f]).sum()), 0, "un área de prueba no puede estar excluida de su propio fold")
        celda = np.array(D["celda"])
        self.assertEqual(len(D["celdas"]), 176)
        self.assertTrue(all(len(set(fold[celda == c])) == 1 for c in range(176)))

    def test_datos_al_dia_con_las_salidas(self):
        import subprocess, sys
        r = subprocess.run([sys.executable, str(RAIZ / "dashboard" / "build" / "build_data.py"), "--check"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout[-500:])


if __name__ == "__main__":
    unittest.main()
