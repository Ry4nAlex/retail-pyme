"""Read-only historical forecast lookup by exact SKU, without LLM calls."""
import re
import unicodedata


def normalize(text):
    return ''.join(c for c in unicodedata.normalize('NFD', text.casefold())
                   if unicodedata.category(c) != 'Mn')


def is_forecast_query(message):
    text = normalize(message)
    return any(term in text for term in ('pronostic', 'prediccion', 'predecir', 'xgboost', 'demanda estimada', 'demanda futura'))


def match_rows(message, rows):
    text = message.casefold()
    return [row for row in rows if row.get('product_id') and re.search(
        rf"(?<![\w-]){re.escape(str(row['product_id']).casefold())}(?![\w-])", text)]


def render_forecasts(rows):
    lines = ['**Pronóstico XGBoost del análisis histórico seleccionado**',
             'No representa existencias vigentes ni una nueva ejecución del modelo.']
    for row in rows:
        def val(key):
            value = row.get(key)
            return 'no disponible' if value is None else str(value)
        lines.extend([f"**{row.get('product_name') or row['product_id']} (SKU: {row['product_id']})**",
                      f"- Demanda pronosticada: {val('forecast_demand_horizon')} unidades.",
                      f"- Horizonte: {val('horizon_months')} meses.",
                      f"- Stock histórico: {val('current_stock')} unidades.",
                      f"- Stock objetivo histórico: {val('target_stock')} unidades.",
                      f"- Déficit histórico: {val('understock_units')} unidades."])
    return '\n\n'.join(lines)
