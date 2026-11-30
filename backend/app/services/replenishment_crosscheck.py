"""Read-only, reproducible cross-check of historical recommendations and open followups."""

def build_crosscheck(rows, catalog, open_followups):
    by_sku = {str(p['sku']).strip().casefold(): p for p in catalog}
    by_product = {}
    for f in open_followups:
        if f['status'] in ('pendiente', 'pospuesto'):
            by_product.setdefault(str(f['product_id']), []).append(f)
    results = []
    for row in rows:
        if row.get('status') != 'bajo_stock':
            continue
        sku = str(row.get('product_id') or '').strip()
        product = by_sku.get(sku.casefold())
        stock = row.get('current_stock')
        target = row.get('target_stock')
        units = max(0, int(round(float(target)-float(stock)))) if stock is not None and target is not None else None
        followups = by_product.get(str(product['id']), []) if product else []
        if product is None:
            action = 'No se encontró el SKU en el catálogo vigente; verificar correspondencia antes de crear una reposición.'
            priority = 2
        elif followups:
            action = 'Revisar el seguimiento existente; no duplicar la reposición. Si está pospuesto, revisar si corresponde reactivarlo.'
            priority = 1
        else:
            action = 'Verificar stock vigente y demanda actual; si persiste la necesidad, registrar una reposición.'
            priority = 0
        results.append(dict(sku=sku, name=row.get('product_name') or sku, historical_stock=stock,
                            target_stock=target, forecast=row.get('forecast_demand_horizon'),
                            horizon=row.get('horizon_months'), recommended=units,
                            current_stock=product['stock'] if product else None,
                            followups=followups, action=action, priority=priority))
    return sorted(results, key=lambda x: (x['priority'], -(x['recommended'] or 0), x['sku']))


def render_crosscheck(results):
    def value(v):
        return 'no disponible' if v is None else str(v)
    lines = ['**Cruce de recomendaciones históricas XGBoost y seguimientos vigentes**',
             'Las cantidades recomendadas corresponden al análisis seleccionado, no a una orden de compra ni a una predicción actualizada.']
    if not results:
        lines.append('No se identificaron productos con bajo stock en el análisis seleccionado.')
    for row in results:
        lines += [f"**{row['name']} (SKU: {row['sku']})**",
                  f"- Stock histórico: {value(row['historical_stock'])}; objetivo histórico: {value(row['target_stock'])} unidades.",
                  f"- Demanda pronosticada: {value(row['forecast'])} unidades (horizonte: {value(row['horizon'])} meses).",
                  f"- Reposición recomendada en el análisis: {value(row['recommended'])} unidades.",
                  f"- Stock vigente del catálogo: {value(row['current_stock'])} unidades."]
        if row['current_stock'] is None:
            lines.append('- Seguimientos: no se pudo verificar la correspondencia con el catálogo.')
        elif not row['followups']:
            lines.append('- Sin seguimientos abiertos (pendientes o pospuestos) registrados.')
        else:
            for f in row['followups']:
                lines.append(f"- Seguimiento {f['status']}: {f['planned_units']} unidades planificadas; {f['received_units']} recibidas.")
        lines.append(f"- **Acción sugerida:** {row['action']}")
        lines.append('')
    lines.append('**Criterio de atención:** revisar primero los productos sin seguimiento abierto y luego gestionar los existentes. La prioridad es orientativa; validar existencias vigentes antes de decidir. No se modificó el inventario.')
    return '\n\n'.join(lines)
