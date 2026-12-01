import { useCallback, useEffect, useRef, useState } from 'react'
import { Brain, Loader2, RefreshCw, Download, AlertTriangle, Boxes } from 'lucide-react'

import { mlService, agentService } from '../services/api'
import { mergeCase, withCases } from '../services/agentEvaluation.js'

const formatDate = (value) => {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('es-PE')
}

function ExperimentalResultsCard({ evaluation }) {
  if (!evaluation) return null

  const partition = evaluation.partition || {}
  const developmentSplit =
  partition.development_split || {}
  const trainPartition =
  developmentSplit.train || {}
  const validationPartition =
  developmentSplit.validation || {}
  const validation = evaluation.validation || {}
  const experiment = evaluation.experiment || {}
const ablation = experiment.ablation || []

const inventorySensitivity =
  experiment.inventory_management?.sensitivity_30_45_60 || []

const inventoryBaseline =
  experiment.inventory_management?.baseline || {}

const inventoryComparison =
  experiment.inventory_management?.comparison || {}
  const validationSummary = validation.summary || {}
  const experimentMetrics = experiment.metrics || {}
  const naive = experiment.naive || {}
  const comparison = experiment.comparison_vs_naive || {}

  const inventory =
    experiment.inventory_management || {}

  const inventoryProposed =
    inventory.xgboost_policy || {}

  const fmt = (value, digits = 2) => {
    if (value === null || value === undefined) return '-'

    const number = Number(value)

    if (Number.isNaN(number)) return value

    return number.toFixed(digits)
  }

  const fmtInt = (value) => {
    if (value === null || value === undefined) return '-'

    return Number(value).toLocaleString('es-PE')
  }

  const meanStd = (metric, digits = 4) => {
    const data = validationSummary?.[metric]

    if (
      !data ||
      data.mean === null ||
      data.mean === undefined
    ) {
      return '-'
    }

    return `${fmt(data.mean, digits)} ± ${fmt(data.std, digits)}`
  }

  const periodLabel = (block) => {
    if (!block?.period?.from) return '-'

    return `${block.period.from} → ${block.period.to}`
  }

  return (
    <div className="space-y-5">

      {/* ================================================= */}
      {/* DISEÑO EXPERIMENTAL */}
      {/* ================================================= */}

      <div className="card p-5">
        <h3 className="font-semibold text-slate-800 mb-1 flex items-center gap-2">
          <Brain className="w-4 h-4 text-azure-500" />
          Diseño de la evaluación experimental
        </h3>

        <p className="text-xs text-slate-500 mb-4">
          Separación cronológica entre desarrollo del modelo y conjunto de prueba independiente.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">

          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-xs text-slate-400">
              Dataset completo
            </p>

            <p className="font-semibold text-slate-800 mt-1">
              {periodLabel(partition.complete_dataset)}
            </p>

            <div className="mt-2 text-xs text-slate-500 space-y-1">
              <p>
                Meses: <b>{partition.complete_dataset?.months ?? '-'}</b>
              </p>

              <p>
                Transacciones:{' '}
                <b>
                  {fmtInt(
                    partition.complete_dataset?.transactions
                  )}
                </b>
              </p>

              <p>
                Productos:{' '}
                <b>{partition.complete_dataset?.products ?? '-'}</b>
              </p>

              <p>
                Producto-mes:{' '}
                <b>
                  {fmtInt(
                    partition.complete_dataset?.product_month
                  )}
                </b>
              </p>

              <p>
                Observaciones supervisadas:{' '}
                <b>
                  {fmtInt(
                    partition.complete_dataset
                      ?.supervised_observations
                  )}
                </b>
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-azure-200 bg-azure-50/40 p-4">
            <p className="text-xs text-azure-600 font-semibold">
              DESARROLLO
            </p>

            <p className="font-semibold text-slate-800 mt-1">
              {periodLabel(partition.development)}
            </p>

            <div className="mt-2 text-xs text-slate-500 space-y-1">
              <p>
                Meses:{' '}
                <b>{partition.development?.months ?? '-'}</b>
              </p>

              <p>
                Transacciones:{' '}
                <b>
                  {fmtInt(
                    partition.development?.transactions
                  )}
                </b>
              </p>

              <p>
                Productos:{' '}
                <b>{partition.development?.products ?? '-'}</b>
              </p>

              <p>
                Producto-mes:{' '}
                <b>
                  {fmtInt(
                    partition.development?.product_month
                  )}
                </b>
              </p>

              <p>
                Observaciones supervisadas:{' '}
                <b>
                  {fmtInt(
                    partition.development
                      ?.supervised_observations
                  )}
                </b>
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
            <p className="text-xs text-emerald-600 font-semibold">
              PRUEBA INDEPENDIENTE
            </p>

            <p className="font-semibold text-slate-800 mt-1">
              {periodLabel(partition.experiment)}
            </p>

            <div className="mt-2 text-xs text-slate-500 space-y-1">
              <p>
                Meses:{' '}
                <b>{partition.experiment?.months ?? '-'}</b>
              </p>

              <p>
                Transacciones:{' '}
                <b>
                  {fmtInt(
                    partition.experiment?.transactions
                  )}
                </b>
              </p>

              <p>
                Productos:{' '}
                <b>{partition.experiment?.products ?? '-'}</b>
              </p>

              <p>
                Producto-mes:{' '}
                <b>
                  {fmtInt(
                    partition.experiment?.product_month
                  )}
                </b>
              </p>

              <p>
                Casos evaluados:{' '}
                <b>
                  {fmtInt(
                    partition.experiment
                      ?.effective_evaluation_cases
                  )}
                </b>
              </p>
            </div>
          </div>

        </div>
      </div>

      {/* ================================================= */}
      {/* VALIDACIÓN */}
      {/* ================================================= */}

      <div className="card p-5">
        <h3 className="font-semibold text-slate-800 mb-1">
          Validación del modelo
        </h3>

        <p className="text-xs text-slate-500 mb-4">
          Walk-forward realizado únicamente dentro del periodo de desarrollo.
          Estos valores se utilizan para seleccionar y validar el modelo, no
          como resultados finales del evaluación.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">

  {/* TRAIN */}
  <div className="rounded-xl border border-blue-200 bg-blue-50/30 p-4">

    <p className="text-xs font-semibold text-blue-600">
      TRAIN — Entrenamiento
    </p>

    <p className="font-semibold text-slate-800 mt-1">
      {periodLabel(trainPartition)}
    </p>

    <div className="mt-3 text-xs text-slate-500 space-y-1">

      <p>
        Meses históricos:{' '}
        <b>
          {trainPartition.historical_months ?? '-'}
        </b>
      </p>

      <p>
        Meses supervisados:{' '}
        <b>
          {trainPartition.supervised_months ?? '-'}
        </b>
      </p>

      <p>
        Meses usados solo como historial:{' '}
        <b>
          {trainPartition.history_only_months ?? '-'}
        </b>
      </p>

      <p>
        Transacciones reales:{' '}
        <b>
          {fmtInt(
            trainPartition.transactions
          )}
        </b>
      </p>

      <p>
        Productos:{' '}
        <b>
          {trainPartition.products ?? '-'}
        </b>
      </p>

      <p>
        Producto-mes:{' '}
        <b>
          {fmtInt(
            trainPartition.product_month
          )}
        </b>
      </p>

      <p>
        Casos supervisados:{' '}
        <b>
          {fmtInt(
            trainPartition
              .supervised_observations
          )}
        </b>
      </p>

      <p className="pt-2 text-slate-400">
        Targets supervisados:{' '}
        <b>
          {
            trainPartition
              .supervised_target_period
              ?.from ?? '-'
          }
          {' → '}
          {
            trainPartition
              .supervised_target_period
              ?.to ?? '-'
          }
        </b>
      </p>

    </div>
  </div>


  {/* VALIDACIÓN */}
  <div className="rounded-xl border border-amber-200 bg-amber-50/30 p-4">

    <p className="text-xs font-semibold text-amber-600">
      VALIDACIÓN
    </p>

    <p className="font-semibold text-slate-800 mt-1">
      {periodLabel(validationPartition)}
    </p>

    <div className="mt-3 text-xs text-slate-500 space-y-1">

      <p>
        Meses:{' '}
        <b>
          {validationPartition.historical_months ?? '-'}
        </b>
      </p>

      <p>
        Transacciones reales:{' '}
        <b>
          {fmtInt(
            validationPartition.transactions
          )}
        </b>
      </p>

      <p>
        Productos:{' '}
        <b>
          {validationPartition.products ?? '-'}
        </b>
      </p>

      <p>
        Producto-mes:{' '}
        <b>
          {fmtInt(
            validationPartition.product_month
          )}
        </b>
      </p>

      <p>
        Casos supervisados:{' '}
        <b>
          {fmtInt(
            validationPartition
              .supervised_observations
          )}
        </b>
      </p>

      <p className="pt-2 text-slate-400">
        Participación sobre casos supervisados:{' '}
        <b>
          {
            developmentSplit
              .effective_validation_pct ?? '-'
          } %
        </b>
      </p>

    </div>
  </div>

</div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">

          <div className="rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-400">
              R²
            </p>
            <p className="text-lg font-bold text-slate-800">
              {meanStd('r2', 4)}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-400">
              MAE
            </p>
            <p className="text-lg font-bold text-slate-800">
              {meanStd('mae', 4)}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-400">
              RMSE
            </p>
            <p className="text-lg font-bold text-slate-800">
              {meanStd('rmse', 4)}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-400">
              WAPE
            </p>
            <p className="text-lg font-bold text-slate-800">
              {meanStd('wape', 4)} %
            </p>
          </div>

        </div>

        <div className="mt-4 text-xs text-slate-500 space-y-1">
          <p>
            Meses supervisados iniciales de Train:{' '}
<b>{validation.n_initial_train_months ?? '-'} meses</b>
          </p>
<p>
  División supervisada efectiva:{' '}
  <b>
    {developmentSplit.effective_train_pct ?? '-'} %
    {' / '}
    {developmentSplit.effective_validation_pct ?? '-'} %
  </b>
</p>
          <p>
            Meses de validación:{' '}
            <b>{validation.n_validation_months ?? '-'}</b>
          </p>

          <p>
            Ventanas walk-forward:{' '}
            <b>{validation.n_folds ?? '-'}</b>
          </p>

          <p>
            Periodo de validación:{' '}
            <b>
              {validation.validation_period?.from ?? '-'}
              {' → '}
              {validation.validation_period?.to ?? '-'}
            </b>
          </p>
        </div>
      </div>

      {/* ================================================= */}
      {/* EXPERIMENTO ML */}
      {/* ================================================= */}

      <div className="card p-5">
        <h3 className="font-semibold text-slate-800 mb-1">
          Evaluación final — XGBoost
        </h3>

        <p className="text-xs text-slate-500 mb-4">
          Resultados obtenidos exclusivamente sobre los meses reservados
          para el conjunto de prueba independiente.
        </p>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">

          {[
            ['R²', fmt(experimentMetrics.r2, 4)],
            ['MAE', fmt(experimentMetrics.mae, 3)],
            ['RMSE', fmt(experimentMetrics.rmse, 3)],
            ['WAPE', `${fmt(experimentMetrics.wape, 2)} %`],
          ].map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl border border-emerald-200 bg-emerald-50/30 p-3"
            >
              <p className="text-xs text-slate-400">
                {label}
              </p>

              <p className="text-xl font-bold text-slate-800">
                {value}
              </p>
            </div>
          ))}

        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">

          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500 mb-3">
              Baseline Naive
            </p>

            <div className="grid grid-cols-2 gap-2 text-sm">
              <p>R²: <b>{fmt(naive.r2, 4)}</b></p>
              <p>MAE: <b>{fmt(naive.mae, 3)}</b></p>
              <p>RMSE: <b>{fmt(naive.rmse, 3)}</b></p>
              <p>WAPE: <b>{fmt(naive.wape, 2)} %</b></p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500 mb-3">
              Mejora de XGBoost frente al Naive
            </p>

            <div className="grid grid-cols-2 gap-2 text-sm">
              <p>
                Δ R²:{' '}
                <b>{fmt(comparison.r2_gain, 4)}</b>
              </p>

              <p>
                ↓ MAE:{' '}
                <b>
                  {fmt(
                    comparison.mae_reduction_pct,
                    2
                  )} %
                </b>
              </p>

              <p>
                ↓ RMSE:{' '}
                <b>
                  {fmt(
                    comparison.rmse_reduction_pct,
                    2
                  )} %
                </b>
              </p>

              <p>
                ↓ WAPE:{' '}
                <b>
                  {fmt(
                    comparison.wape_reduction_pct,
                    2
                  )} %
                </b>
              </p>
            </div>
          </div>

        </div>
      </div>

{/* ================================================= */}
{/* ABLACIÓN */}
{/* ================================================= */}

<div className="card p-5">
  <h3 className="font-semibold text-slate-800 mb-1">
    Experimento de ablación
  </h3>

  <p className="text-xs text-slate-500 mb-4">
    Evaluación realizada exclusivamente sobre los seis meses
    reservados para el evaluación.
  </p>

  <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-xs text-slate-500">
          <th className="py-2">Configuración</th>
          <th>Variables</th>
          <th>R²</th>
          <th>MAE</th>
          <th>RMSE</th>
          <th>WAPE</th>
        </tr>
      </thead>

      <tbody>
        {ablation.map((row) => (
          <tr
            key={row.configuration}
            className="border-b border-slate-100"
          >
            <td className="py-2 font-medium">
              {row.configuration}
            </td>
            <td>{row.n_features}</td>
            <td>{fmt(row.r2, 4)}</td>
            <td>{fmt(row.mae, 3)}</td>
            <td>{fmt(row.rmse, 3)}</td>
            <td>{fmt(row.wape, 2)} %</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
</div>

      {/* ================================================= */}
      {/* GESTIÓN DE INVENTARIO */}
      {/* ================================================= */}

      <div className="card p-5">
        <h3 className="font-semibold text-slate-800 mb-1 flex items-center gap-2">
          <Boxes className="w-4 h-4 text-azure-500" />
          Evaluación — Política de reabastecimiento
        </h3>

        <p className="text-xs text-slate-500 mb-4">
          Indicadores calculados exclusivamente sobre los casos del
          periodo de prueba.
        </p>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">

          {[
            [
              'Nivel de servicio',
              `${fmt(
                inventoryProposed.service_level_pct,
                3
              )} %`
            ],

            [
              'Demanda no atendida',
              `${fmt(
                inventoryProposed.stockout_units,
                2
              )} u`
            ],

            [
              'Eventos de quiebre',
              fmtInt(
                inventoryProposed.stockout_events
              )
            ],

            [
              'Tasa de quiebre',
              `${fmt(
                inventoryProposed.stockout_rate_pct,
                3
              )} %`
            ],

            [
              'Cobertura saludable',
              `${fmt(
                inventoryProposed
                  .healthy_coverage_rate_pct,
                3
              )} %`
            ],

            [
              'Sobrestock >75 días',
              `${fmt(
                inventoryProposed.overstock_rate_pct,
                3
              )} %`
            ],

            [
              'Reposición sugerida',
              `${fmt(
                inventoryProposed.total_reorder_units,
                2
              )} u`
            ],

            [
              'Inventario promedio',
              `${fmt(
                inventoryProposed
                  .avg_month_end_inventory_units,
                2
              )} u`
            ],
          ].map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl border border-slate-200 p-3"
            >
              <p className="text-xs text-slate-400">
                {label}
              </p>

              <p className="text-lg font-bold text-slate-800">
                {value}
              </p>
            </div>
          ))}

        </div>

        <div className="mt-3 text-xs text-slate-500">
          <p>
            Exceso sobre cobertura objetivo:{' '}
            <b>
              {fmt(
                inventoryProposed.excess_units,
                2
              )} unidades
            </b>
          </p>

          <p>
            Cobertura promedio:{' '}
            <b>
              {fmt(
                inventoryProposed.avg_coverage_days,
                2
              )} días
            </b>
          </p>

          <p>
            Casos evaluados:{' '}
            <b>
              {fmtInt(
                inventoryProposed.evaluation_cases
              )}
            </b>
          </p>
        </div>
      </div>
      {/* ================================================= */}
{/* SENSIBILIDAD DE INVENTARIO */}
{/* ================================================= */}

<div className="card p-5">
  <h3 className="font-semibold text-slate-800 mb-1">
    Sensibilidad de la cobertura objetivo
  </h3>

  <p className="text-xs text-slate-500 mb-4">
    Comparación experimental de coberturas objetivo de 30, 45 y 60 días.
    El umbral de sobrestock permanece en 75 días.
  </p>

  <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-xs text-slate-500">
          <th className="py-2">Cobertura</th>
          <th>Servicio</th>
          <th>Quiebres</th>
          <th>Tasa quiebre</th>
          <th>Sobrestock</th>
          <th>Inventario prom.</th>
        </tr>
      </thead>

      <tbody>
        {inventorySensitivity.map((row) => (
          <tr
            key={row.target_coverage_days}
            className="border-b border-slate-100"
          >
            <td className="py-2 font-medium">
              {fmt(row.target_coverage_days, 0)} días
            </td>

            <td>
              {fmt(row.service_level_pct, 3)} %
            </td>

            <td>
              {fmtInt(row.stockout_events)}
            </td>

            <td>
              {fmt(row.stockout_rate_pct, 3)} %
            </td>

            <td>
              {fmtInt(row.overstock_events_75d)}
            </td>

            <td>
              {fmt(
                row.avg_month_end_inventory_units,
                2
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>

  <div className="mt-4 rounded-xl border border-slate-200 p-4">
    <p className="text-xs font-semibold text-slate-500 mb-2">
      Política propuesta vs. referencia histórica
    </p>

    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-sm">
      <p>
        Quiebres baseline:{' '}
        <b>{fmtInt(inventoryBaseline.stockout_events)}</b>
      </p>

      <p>
        Reducción de eventos:{' '}
        <b>
          {fmt(
            inventoryComparison.stockout_events_reduction_pct,
            2
          )} %
        </b>
      </p>

      <p>
        Reducción de demanda no atendida:{' '}
        <b>
          {fmt(
            inventoryComparison.stockout_units_reduction_pct,
            2
          )} %
        </b>
      </p>
    </div>
  </div>
</div>
    </div>
  )
}


function AgentEvaluationCard({ result, loading, error, onRun }) {
  const summary = result?.summary || {}
  const cases = result?.cases || []

  const statusBadge = (value) => {
    if (value === true) {
      return <span className="inline-flex rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">Cumple</span>
    }
    if (value === false) {
      return <span className="inline-flex rounded-full bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">No cumple</span>
    }
    return <span className="inline-flex rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600">No aplica</span>
  }

  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 className="font-semibold text-slate-800 mb-1 flex items-center gap-2">
            <Brain className="w-4 h-4 text-azure-500" />
            Evaluación determinista de agentes y coordinador
          </h3>
          <p className="text-xs text-slate-500">
            Verificación reproducible de las herramientas controladas del agente
            sobre el mismo análisis. Esta prueba no consume Gemini ni modifica el inventario.
          </p>
        </div>
        <button type="button" onClick={onRun} disabled={loading}
          className="btn-secondary flex items-center gap-2">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          {result ? 'Reevaluar agente' : 'Evaluar agente'}
        </button>
      </div>

      {error && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50/40 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {!result && !error && (
        <div className="mt-4 rounded-xl border border-slate-200 p-4 text-sm text-slate-500">
          Ejecuta la evaluación para comprobar las funciones que sustentan al agente.
        </div>
      )}

      {result && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-4">
            {[
              ['Cumplimiento', summary.compliance_pct != null ? `${summary.compliance_pct} %` : '-'],
              ['Aplicables', summary.applicable_cases ?? '-'],
              ['Cumplen', summary.passed ?? '-'],
              ['No cumplen', summary.failed ?? '-'],
              ['No aplican', summary.not_applicable ?? '-'],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs text-slate-400">{label}</p>
                <p className="text-lg font-bold text-slate-800">{value}</p>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto mt-4">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-slate-500">
                  <th className="py-2 pr-3">Caso</th>
                  <th className="pr-3">Resultado</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((item) => (
                  <tr key={item.id} className="border-b border-slate-100 align-top">
                    <td className="py-3 pr-3 font-medium text-slate-700">{item.name}</td>
                    <td className="py-3 pr-3">{statusBadge(item.passed)}</td>
                    <td className="py-3 text-slate-500">{item.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-xs text-slate-400">{result.note}</p>
        </>
      )}
    </div>
  )
}


function AgentLanguageEvaluationCard({ result, loading, error, onRun, onCancel }) {
  const summary = result?.summary || {}
  const cases = result?.cases || []
  const agentNames = { inventario: 'Analista de inventario', seguimiento: 'Gestor de reposición' }
  const statusBadge = (item) => (
    item.passed == null
      ? <span className="inline-flex rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700">{item.error_category ? 'No evaluado' : 'Pendiente'}</span>
      : item.passed
        ? <span className="inline-flex rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">Cumple</span>
        : <span className="inline-flex rounded-full bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">No cumple</span>
  )
  const argsText = (args) => args && Object.keys(args).length ? JSON.stringify(args) : ''

  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 className="font-semibold text-slate-800 mb-1 flex items-center gap-2">
            <Brain className="w-4 h-4 text-azure-500" />
            Validación de interpretación y fidelidad de los agentes
          </h3>
          <p className="text-xs text-slate-500 max-w-2xl">
            Analista de inventario: selección de herramientas, argumentos y fidelidad numérica de respuestas estructuradas. Gestor de reposición:
            interpretación de intenciones y consultas sobre datos de prueba. Protocolo compacto bajo demanda; no modifica inventario.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onRun(false)} disabled={loading} className="btn-secondary flex items-center gap-2">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Brain className="w-4 h-4" />}
            {result ? 'Reevaluar todos' : 'Evaluar agentes con IA'}
          </button>
          {result && !loading && summary.not_evaluated > 0 && (
            <button type="button" onClick={() => onRun(true)} className="btn-secondary">Continuar pendientes</button>
          )}
          {loading && <button type="button" onClick={onCancel} className="btn-secondary">Detener</button>}
        </div>
      </div>
      {error && <div role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50/40 p-4 text-sm text-slate-700">{error}</div>}
      {!result && !error && <p className="mt-4 text-sm text-slate-500">La prueba no se ejecuta automáticamente. Requiere disponibilidad del servicio de IA. Los casos no ejecutados no se consideran aprobados.</p>}
      {result && (
        <>
          <p className="mt-4 text-xs text-slate-500">Modelo: {result.model || 'No informado'} · Protocolo {result.protocol_version || '1.0'} · {summary.evaluated_cases || 0} de {summary.total_cases || 0} casos ejecutados{loading ? ' (en ejecución)' : ''}.</p>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-3">
            {[
              ['Cumplimiento', summary.compliance_pct != null ? `${summary.compliance_pct} %` : '—'],
              ['Casos ejecutados', `${summary.evaluated_cases ?? 0} / ${summary.total_cases ?? 0}`],
              ['Cumplen', summary.passed ?? 0], ['No cumplen', summary.failed ?? 0],
              ['No evaluados', summary.not_evaluated ?? 0],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-slate-200 p-3">
                <p className="text-xs text-slate-400">{label}</p><p className="text-lg font-bold text-slate-800">{value}</p>
              </div>
            ))}
          </div>
          {summary.not_evaluated > 0 && <p className="mt-2 text-xs text-amber-700">Resultado parcial: el porcentaje solo considera casos ejecutados. No equivale al cumplimiento del protocolo completo.</p>}
          {Object.entries(agentNames).map(([agent, name]) => {
            const group = cases.filter(item => item.agent === agent)
            const stats = result.by_agent?.[agent] || {}
            if (!group.length) return null
            return (
              <section key={agent} className="mt-6">
                <h4 className="font-semibold text-sm text-slate-800">{name}</h4>
                <p className="text-xs text-slate-500 mt-1">{stats.evaluated_cases ?? 0}/{stats.total_cases ?? group.length} ejecutados · {stats.compliance_pct == null ? 'Sin resultado' : `${stats.compliance_pct} % de cumplimiento`}</p>
                <div className="overflow-x-auto mt-3">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b text-left text-xs text-slate-500"><th className="py-2 pr-3">Caso y consulta</th><th className="pr-3">Resultado esperado</th><th className="pr-3">Resultado obtenido</th><th>Estado</th></tr></thead>
                    <tbody>
                      {group.map(item => (
                        <tr key={item.id} className="border-b border-slate-100 align-top">
                          <td className="py-3 pr-3 text-slate-700"><p className="font-medium">{item.name}</p><p className="text-xs text-slate-500 mt-1">{item.prompt}</p></td>
                          <td className="py-3 pr-3 text-slate-500 break-all"><p>{item.expected_tool || '—'}</p>{item.check_type === "synthesis" && <p className="text-xs">Síntesis de respuesta</p>}<p className="text-xs">{argsText(item.expected_args)}</p></td>
                          <td className="py-3 pr-3 text-slate-500 break-all">
                            {item.selected_calls?.length ? item.selected_calls.map((call, idx) => <div key={idx}><p>{call.name}</p><p className="text-xs">{argsText(call.args)}</p></div>) : <p>{item.passed == null ? 'Sin ejecución' : 'Ninguna selección válida'}</p>}
                            {item.response && <p className="text-xs mt-1 whitespace-pre-wrap break-words">Respuesta: {item.response}</p>}
                            <p className="text-xs mt-1 text-slate-500">{item.error_category ? 'No fue posible ejecutar este caso. Puede reanudarse.' : item.detail}</p>
                          </td>
                          <td className="py-3 pr-3">{statusBadge(item)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )
          })}
          <p className="mt-4 text-xs text-slate-500">{result.note} Los resultados confirmados por el servidor se guardan por análisis. Reevaluar todos inicia una nueva ejecución y reemplaza la anterior; exporta el JSON si deseas conservarla.</p>
        </>
      )}
    </div>
  )
}

export default function ExperimentalEvaluationPage() {
  const [loading, setLoading] = useState(true)
  const [evaluation, setEvaluation] = useState(null)
  const [metadata, setMetadata] = useState(null)
  const [availableAnalyses, setAvailableAnalyses] = useState([])
  const [error, setError] = useState(null)
  const [agentEvaluation, setAgentEvaluation] = useState(null)
  const [agentEvaluationLoading, setAgentEvaluationLoading] = useState(false)
  const [agentEvaluationError, setAgentEvaluationError] = useState(null)
  const [agentLanguageEvaluation, setAgentLanguageEvaluation] = useState(null)
  const [agentLanguageEvaluationLoading, setAgentLanguageEvaluationLoading] = useState(false)
  const [agentLanguageEvaluationError, setAgentLanguageEvaluationError] = useState(null)
  const languageAbortRef = useRef(null)

  const loadLatestExperiment = useCallback(async (requestedId = null) => {
    languageAbortRef.current?.abort()
    languageAbortRef.current = null
    setAgentLanguageEvaluationLoading(false)
    setLoading(true)
    setError(null)
    setAgentEvaluation(null)
    setAgentEvaluationError(null)
    setAgentLanguageEvaluation(null)
    setAgentLanguageEvaluationError(null)

    try {
      const listResponse = await mlService.listAnalyses()
      const analyses = Array.isArray(listResponse.data) ? listResponse.data : []
      // Solo los análisis que ya tienen una evaluación experimental almacenada.
      const eligible = analyses.filter((item) => item?.metrics?.full_paper)
      setAvailableAnalyses(eligible)

      const selected = eligible.find((item) => String(item.id) === String(requestedId)) || eligible[0]
      if (!selected) {
        setEvaluation(null)
        setMetadata(null)
        setError('No hay evaluaciones experimentales guardadas en los análisis disponibles.')
        return
      }

      const detailResponse = await mlService.getAnalysis(selected.id)
      const detail = detailResponse.data
      const storedEvaluation = detail?.result?.metrics?.full_paper || detail?.metrics?.full_paper
      if (!storedEvaluation) {
        throw new Error('El análisis seleccionado no contiene resultados experimentales.')
      }

      setEvaluation(storedEvaluation)
      const saved = detail?.metrics?.agent_language_evaluation
      if (saved?.protocol_version === '4.0' && saved.run_id && String(saved.analysis_id) === String(detail.id || selected.id) && Array.isArray(saved.cases)) {
        setAgentLanguageEvaluation(withCases(saved, saved.cases))
      }
      setMetadata({
        id: detail.id || selected.id,
        sourceFilename: detail.source_filename || selected.source_filename,
        createdAt: detail.created_at || selected.created_at,
      })
    } catch (err) {
      console.error(err)
      setEvaluation(null)
      setMetadata(null)
      setError(err?.response?.data?.detail || err?.message || 'No se pudo cargar la evaluación experimental.')
    } finally {
      setLoading(false)
    }
  }, [])

  const runAgentEvaluation = useCallback(async () => {
    if (!metadata?.id) return
    setAgentEvaluationLoading(true)
    setAgentEvaluationError(null)

    try {
      const response = await agentService.evaluate(metadata.id)
      setAgentEvaluation(response.data)
    } catch (err) {
      console.error(err)
      setAgentEvaluationError(
        err?.response?.data?.detail ||
        err?.message ||
        'No se pudo evaluar el agente de IA.'
      )
    } finally {
      setAgentEvaluationLoading(false)
    }
  }, [metadata?.id])

  const runAgentLanguageEvaluation = useCallback(async (resume = false) => {
    if (!metadata?.id || languageAbortRef.current) return
    const controller = new AbortController()
    languageAbortRef.current = controller
    setAgentLanguageEvaluationLoading(true)
    setAgentLanguageEvaluationError(null)
    try {
      let current = resume && agentLanguageEvaluation?.analysis_id === String(metadata.id)
        ? agentLanguageEvaluation : null
      if (!current) {
        setAgentLanguageEvaluation(null)
        const runId = crypto.randomUUID()
        const { data } = await agentService.evaluateLanguage(metadata.id, { listOnly: true, runId, signal: controller.signal })
        if (controller.signal.aborted) return
        if (!Array.isArray(data.cases) || data.protocol_version !== '4.0') {
          throw new Error('El backend aún no tiene el protocolo actualizado de evaluación.')
        }
        current = withCases({ ...data, run_id: runId }, data.cases)
        setAgentLanguageEvaluation(current)
      }
      const pending = current.cases.filter(item => item.passed == null)
      for (const item of pending) {
        if (controller.signal.aborted) break
        try {
          const { data } = await agentService.evaluateLanguage(metadata.id, { caseId: item.id, runId: current.run_id, signal: controller.signal })
          if (controller.signal.aborted) break
          const actual = data.cases?.find(c => c.id === item.id)
          if (String(data.analysis_id) !== String(metadata.id) || data.model !== current.model || !actual) {
            throw new Error('Cambió el modelo o análisis de la evaluación. Ejecuta una nueva evaluación completa.')
          }
          current = mergeCase({ ...current, evaluated_at: data.evaluated_at }, { ...actual, evaluated_at: data.evaluated_at })
          setAgentLanguageEvaluation(current)
          if (actual.error_category) {
            setAgentLanguageEvaluationError("Evaluación interrumpida por indisponibilidad del servicio de IA. Se conservaron los resultados obtenidos. Puedes continuar los casos pendientes.")
            break
          }
        } catch (err) {
          if (controller.signal.aborted) break
          const detail = err?.response?.data?.detail
          const message = typeof detail === 'string' ? detail : err?.message || 'Error de comunicación con el backend.'
          current = mergeCase(current, { ...item, passed: null, error_category: 'request_failed', detail: message })
          setAgentLanguageEvaluation(current)
          setAgentLanguageEvaluationError('Evaluación interrumpida. Se conservaron los resultados obtenidos. Puedes continuar los casos pendientes.')
          break
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        const detail = err?.response?.data?.detail
        console.error('No se pudo iniciar la evaluación de IA', err)
        setAgentLanguageEvaluationError('No se pudo iniciar la evaluación de IA. Verifica la disponibilidad del servicio y vuelve a intentarlo.')
      }
    } finally {
      if (languageAbortRef.current === controller) {
        languageAbortRef.current = null
        setAgentLanguageEvaluationLoading(false)
      }
    }
  }, [metadata?.id, agentLanguageEvaluation])

  const cancelLanguageEvaluation = useCallback(() => {
    languageAbortRef.current?.abort()
    setAgentLanguageEvaluationError('Evaluación detenida. Se conservaron los resultados recibidos; la consulta en curso podría haberse ejecutado.')
  }, [])

  // Exporta exclusivamente los resultados ya guardados o evaluados;
  // no reentrena XGBoost, no llama a Gemini y no modifica el inventario.
  const downloadEvidence = useCallback(() => {
    if (!evaluation) return

    const evidence = {
      system: 'FarmaStock AI',
      purpose: 'Memoria de tesis - evidencia experimental',
      generated_at: new Date().toISOString(),
      data_source: {
        analysis_id: metadata?.id ?? null,
        file_name: metadata?.sourceFilename ?? null,
        analysis_created_at: metadata?.createdAt ?? null,
      },
      methodology: {
        dataset_origin: 'Un mismo conjunto de datos históricos',
        development_split: '80/20 cronológico en el período de desarrollo',
        independent_evaluation: 'Últimos 6 meses separados del desarrollo',
        note: 'No implica disponer de un segundo dataset externo. Los resultados proceden del análisis almacenado.',
      },
      xgboost_evaluation: evaluation,
      deterministic_agent_evaluation: agentEvaluation ?? null,
      gemini_language_evaluation: agentLanguageEvaluation ?? null,
      interpretation_note: 'Una evaluación de Gemini no ejecutada o bloqueada por cuota no representa un fallo del agente.',
    }

    const blob = new Blob([JSON.stringify(evidence, null, 2)], {
      type: 'application/json;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'farmastock_evidencia_experimental.json'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }, [evaluation, metadata, agentEvaluation, agentLanguageEvaluation])

  useEffect(() => {
    loadLatestExperiment()
    return () => {
      languageAbortRef.current?.abort()
      languageAbortRef.current = null
    }
  }, [loadLatestExperiment])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="flex items-center gap-3 text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span className="text-sm">Cargando evaluación experimental...</span>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1
            className="text-xl font-bold text-slate-900 flex items-center gap-2"
            style={{ fontFamily: "'Sora', sans-serif" }}
          >
            <Brain className="w-5 h-5 text-azure-500" />
            Evaluación experimental
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Validación temporal, evaluación predictiva, comparación con baseline,
            ablación, política de reabastecimiento y agentes de IA.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {evaluation && (
            <button
              type="button"
              onClick={downloadEvidence}
              className="btn-secondary flex items-center gap-2"
              title="Descargar resultados existentes, sin nuevas consultas a Gemini"
            >
              <Download className="w-4 h-4" />
              Exportar evidencia JSON
            </button>
          )}
        <button
          type="button"
          onClick={() => loadLatestExperiment(metadata?.id)}
          disabled={agentLanguageEvaluationLoading || agentEvaluationLoading}
          className="btn-secondary flex items-center gap-2"
        >
          <RefreshCw className="w-4 h-4" />
          Actualizar
        </button>
        </div>
      </div>

      {error && (
        <div className="card p-5 border border-amber-200 bg-amber-50/40">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-800">
                No hay una evaluación disponible
              </p>
              <p className="text-sm text-slate-500 mt-1">{error}</p>
            </div>
          </div>
        </div>
      )}

      {availableAnalyses.length > 0 && (
        <div className="card p-4">
          <label htmlFor="experiment-analysis-select" className="block text-sm font-medium text-slate-700 mb-2">
            Análisis experimental guardado
          </label>
          <select
            id="experiment-analysis-select"
            className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-800"
            value={metadata?.id || ''}
            onChange={(event) => loadLatestExperiment(event.target.value)}
            disabled={loading || agentLanguageEvaluationLoading || agentEvaluationLoading}
          >
            {availableAnalyses.map((item) => (
              <option key={item.id} value={item.id}>
                {(item.source_filename || 'Análisis sin nombre') + ' — ' + formatDate(item.created_at)}
              </option>
            ))}
          </select>
          <p className="text-xs text-slate-500 mt-2">
            Solo aparecen análisis con resultados experimentales guardados; cambiar de selección no entrena modelos ni consume Gemini.
          </p>
        </div>
      )}

      {metadata && (
        <div className="card p-4">
          <div className="flex flex-wrap gap-x-8 gap-y-2 text-xs text-slate-500">
            <p>
              Archivo:{' '}
              <b className="text-slate-700">
                {metadata.sourceFilename || '-'}
              </b>
            </p>
            <p>
              Última ejecución:{' '}
              <b className="text-slate-700">
                {formatDate(metadata.createdAt)}
              </b>
            </p>
          </div>
        </div>
      )}

      {evaluation && (
        <p className="text-xs text-slate-500">
          Protocolo de tesis: el experimento reserva los seis últimos meses del
          mismo dataset histórico; dentro del período de desarrollo se usa una
          división cronológica 80/20. La descarga conserva los resultados
          existentes, sin repetir cálculos ni consumir Gemini.
        </p>
      )}

      {evaluation && <ExperimentalResultsCard evaluation={evaluation} />}

      {evaluation && metadata?.id && (
        <AgentEvaluationCard
          result={agentEvaluation}
          loading={agentEvaluationLoading}
          error={agentEvaluationError}
          onRun={runAgentEvaluation}
        />
      )}

      {evaluation && metadata?.id && (
        <AgentLanguageEvaluationCard
          result={agentLanguageEvaluation}
          loading={agentLanguageEvaluationLoading}
          error={agentLanguageEvaluationError}
          onRun={runAgentLanguageEvaluation}
          onCancel={cancelLanguageEvaluation}
        />
      )}
    </div>
  )
}
