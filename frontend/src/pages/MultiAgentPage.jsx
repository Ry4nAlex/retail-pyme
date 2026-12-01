
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Link, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";

import {
  mlService,
  multiAgentService,
  productsService,
} from "../services/api";


function getAnalysisLabel(analysis) {
  const name = analysis.source_filename || analysis.name || analysis.title || "Análisis de inventario";
  const dateValue = analysis.created_at || analysis.createdAt || analysis.analysis_date || analysis.analyzed_at;
  // Backend stores UTC timestamps without an offset; display them in Lima time.
  const normalized = typeof dateValue === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(dateValue)
    ? `${dateValue}Z` : dateValue;
  const date = normalized ? new Date(normalized) : null;
  const dateLabel = date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat("es-PE", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Lima" }).format(date)
    : "Fecha no disponible";
  const horizon = Number(analysis.horizon_months);
  return `${name} — ${dateLabel}${horizon > 0 ? ` · ${horizon} meses` : ""} · ID ${String(analysis.id).slice(0, 8)}`;
}


export default function MultiAgentPage() {
  const [searchParams] = useSearchParams();
  const incomingAnalysisId = searchParams.get("analysis_id") || "";
  const incomingSku = searchParams.get("sku") || "";
  const incomingIntent = searchParams.get("intent") || "";
  const [view, setView] = useState(incomingIntent === "planificar" ? "plan" : "consult");
  const [planSource, setPlanSource] = useState(incomingIntent === "planificar" ? "historical" : "catalog");
  const [analyses, setAnalyses] = useState([]);
  const [analysisId, setAnalysisId] = useState("");
  const [followups, setFollowups] = useState([]);
  const [followupId, setFollowupId] = useState("");
  const [followupTab, setFollowupTab] = useState("active");

  const [agent, setAgent] = useState("automatico");
  const [queryScope, setQueryScope] = useState(incomingSku ? "catalogo" : "general");
  const [message, setMessage] = useState(
    incomingSku && incomingIntent === "consultar"
      ? `Explica las recomendaciones del análisis para el SKU ${incomingSku}, distinguiendo el pronóstico histórico del stock vigente.`
      : ""
  );
  const [messages, setMessages] = useState([]);

  const [actionMessage, setActionMessage] = useState("");
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);

  // Selección de cualquier producto del catálogo, sin obligar a entrenar XGBoost.
  const [catalogSearch, setCatalogSearch] = useState(incomingSku);
  const [catalogMatches, setCatalogMatches] = useState([]);
  const [selectedCatalogId, setSelectedCatalogId] = useState("");
  const [stockRule, setStockRule] = useState(null);
  const [stockRulePlanned, setStockRulePlanned] = useState("");
  const [stockRuleBusy, setStockRuleBusy] = useState(false);

  // Los medicamentos se crean desde el módulo Productos existente.
  // Esta sección solo registra seguimientos recomendados por un análisis real.
  const [recommendedProducts, setRecommendedProducts] = useState([]);
  const [recommendationSku, setRecommendationSku] = useState(incomingSku);
  const [recommendationSearch, setRecommendationSearch] = useState("");
  const [followupSearch, setFollowupSearch] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const askConfirmation = (message) => new Promise(resolve => setConfirmation({ message, resolve }));
  const closeConfirmation = (accepted) => {
    confirmation?.resolve(accepted);
    setConfirmation(null);
  };
  const [plannedUnits, setPlannedUnits] = useState("");
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [selectedFollowupData, setSelectedFollowupData] = useState(null);
  const [productStock, setProductStock] = useState(null);
  const [receiptArmed, setReceiptArmed] = useState(false);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptResult, setReceiptResult] = useState(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseBusy, setReverseBusy] = useState(false);
  const role = JSON.parse(localStorage.getItem("user") || "{}").role;
  const canReverse = ["admin", "superadmin"].includes(role);
  useEffect(() => { setReverseReason(""); }, [followupId]);


  const loadFollowups = async () => {
    const response = await multiAgentService.listFollowups();
    const list = Array.isArray(response.data) ? response.data : [];
    setFollowups(list);
    return list;
  };

  const lookupCatalog = async () => {
    const query = catalogSearch.trim();
    if (!query) return toast.error("Escribe el SKU o nombre del medicamento");
    setStockRuleBusy(true);
    setCatalogMatches([]);
    setSelectedCatalogId("");
    setStockRule(null);
    try {
      const { data } = await productsService.list({ search: query, page: 1, size: 50 });
      const matches = data?.items || [];
      setCatalogMatches(matches);
      if (!matches.length) toast("No se encontraron productos con ese nombre o SKU");
    } catch (error) {
      toast.error(error.response?.data?.detail || "No se pudo consultar el catálogo");
    } finally {
      setStockRuleBusy(false);
    }
  };

  const consultInventoryRule = async () => {
    if (!selectedCatalogId) return;
    setStockRuleBusy(true);
    try {
      const { data } = await multiAgentService.chat({
        agent: "inventario",
        product_id: selectedCatalogId,
        message: "¿Conviene reabastecer este producto según sus niveles actuales de stock?",
      });
      setStockRule(data.recommendation || null);
      setStockRulePlanned(String(data.recommendation?.recommended_units || ""));
      setMessages(prev => [...prev,
        { role: "user", text: `¿Conviene reabastecer ${data.recommendation?.product_name} según sus niveles de stock?` },
        { role: "assistant", text: data.response, selectedAgent: "inventario" },
      ]);
    } catch (error) {
      toast.error(error.response?.data?.detail || "No se pudo generar la recomendación");
    } finally {
      setStockRuleBusy(false);
    }
  };

  const registerStockRuleFollowup = async () => {
    if (!stockRule || Number(stockRule.recommended_units) <= 0) return;
    const planned = Number(stockRulePlanned);
    if (!Number.isInteger(planned) || planned <= 0) {
      return toast.error("Ingresa una cantidad planificada válida");
    }
    if (!await askConfirmation(
      `¿Registrar reposición de ${planned} unidades para ${stockRule.product_name}? ` +
      "Se guardará como regla de stock, NO como predicción XGBoost."
    )) return;
    setStockRuleBusy(true);
    try {
      const { data } = await multiAgentService.createFromStockRule({
        product_id: selectedCatalogId,
        planned_units: planned,
        notes: "Seguimiento aceptado desde React; recomendación por regla de stock (no XGBoost)",
      });
      await loadFollowups();
      setFollowupSearch("");
      setFollowupTab("active");
      setFollowupId(String(data.id));
      setPreview(null);
      setActionMessage("");
      setView("manage");
      toast.success("Seguimiento pendiente registrado. Continúa en Gestionar reposiciones.");
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "No se pudo registrar el seguimiento");
    } finally {
      setStockRuleBusy(false);
    }
  };

  // Cargar las recomendaciones guardadas. Un producto solo es elegible
  // si el análisis seleccionado recomienda reponer unidades (understock_units > 0).
  useEffect(() => {
    let active = true;
    setRecommendedProducts([]);
    setRecommendationSearch("");
    setRecommendationSku("");
    setPlannedUnits("");
    if (!analysisId) return () => { active = false; };
    setRecommendationLoading(true);
    mlService.getAnalysis(analysisId)
      .then(({ data }) => {
        if (!active) return;
        const products = Array.isArray(data?.result?.products)
          ? data.result.products : [];
        const eligible = products.filter(p =>
          Number(p.understock_units) > 0 && p.product_id
        );
        setRecommendedProducts(eligible);
        if (incomingSku) {
          const matched = eligible.find(p => String(p.product_id).toLowerCase() === incomingSku.toLowerCase());
          if (matched) {
            setRecommendationSku(String(matched.product_id));
            setPlannedUnits(String(Math.max(1, Math.round(Number(matched.understock_units)))));
          }
        }
      })
      .catch(() => {
        if (active) toast.error("No se pudieron consultar las recomendaciones del análisis");
      })
      .finally(() => {
        if (active) setRecommendationLoading(false);
      });
    return () => { active = false; };
  }, [analysisId, incomingSku]);

  // Mostrar stock actualizado desde el catálogo, no desde un análisis histórico.
  useEffect(() => {
    let active = true;
    setProductStock(null);
    const selected = followups.find(f => String(f.id) === String(followupId));
    setSelectedFollowupData(selected || null);
    if (!selected?.product_id) return () => { active = false; };
    productsService.get(selected.product_id)
      .then(({ data }) => { if (active) setProductStock(data); })
      .catch(() => { if (active) setProductStock(null); });
    return () => { active = false; };
  }, [followupId, followups]);

  useEffect(() => {
    setReceiptResult(null);
    setReceiptArmed(false);
  }, [followupId]);

  const createFollowupFromAnalysis = async (event) => {
    event.preventDefault();
    if (loading || !analysisId || !recommendationSku) return;
    const recommendation = recommendedProducts.find(
      p => String(p.product_id) === String(recommendationSku)
    );
    const qty = Number(plannedUnits);
    if (!Number.isInteger(qty) || qty <= 0) {
      toast.error("Indica una cantidad entera mayor que cero");
      return;
    }
    if (!recommendation) return;
    setLoading(true);
    try {
      // La API de productos usa UUID; el análisis ML usa SKU.
      // Buscamos la coincidencia exacta para evitar crear un seguimiento incorrecto.
      const { data: catalog } = await productsService.list({
        search: recommendationSku,
        page: 1,
        size: 100,
      });
      const product = (catalog?.items || []).find(p =>
        String(p.sku).toLowerCase() === String(recommendationSku).toLowerCase()
      );
      if (!product) {
        toast.error("Ese SKU no existe en Productos. Regístralo primero en el módulo Productos.");
        return;
      }
      const { data: live } = await productsService.get(product.id);
      const liveStock = Number(live?.stock ?? product.stock ?? 0);
      const analysisStock = Number(recommendation.current_stock);
      const note = Number.isFinite(analysisStock) && liveStock !== analysisStock
        ? `El análisis tenía ${analysisStock} unidades; el catálogo tiene actualmente ${liveStock}.`
        : `El stock actual del catálogo es ${liveStock}.`;
      if (!await askConfirmation(
        `¿Registrar ${qty} unidades para ${product.name}?\n${note}\n` +
        "La recomendación es histórica; confirma que aún deseas planificarla."
      )) return;
      const { data } = await multiAgentService.createFollowup({
        analysis_id: analysisId,
        product_id: product.id,
        planned_units: qty,
        notes: "Seguimiento creado desde el asistente multiagente",
      });
      const updated = await loadFollowups();
      setSelectedCatalogId(String(product.id));
      const created = updated.find(f => f.id === data.id);
      setFollowupSearch("");
      setFollowupTab("active");
      setFollowupId(String(data.id));
      setPreview(null);
      setActionMessage("");
      setView("manage");
      toast.success(`Seguimiento creado para ${created?.product_name || product.name}`);
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "No se pudo crear el seguimiento");
    } finally {
      setLoading(false);
    }
  };

  const reverseReceipt = async () => {
    const selected = selectedFollowupData;
    const reason = reverseReason.trim();
    if (!canReverse || reverseBusy || selected?.status !== "recibido" || reason.length < 5) return;
    setReverseBusy(true);
    try {
      if (!await askConfirmation(`¿Anular la recepción de ${selected.received_units} unidades de ${selected.product_name}? Se registrará una salida compensatoria.`)) return;
      await multiAgentService.reverseReceipt(selected.id, { reason, confirmed: true });
      setReceiptResult(null);
      setReverseReason("");
      await loadFollowups();
      const { data } = await productsService.get(selected.product_id);
      setProductStock(data);
      toast.success("Recepción anulada. Movimiento compensatorio registrado.");
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "No se pudo anular la recepción");
    } finally { setReverseBusy(false); }
  };

  const receiveFollowup = async () => {
    const selected = selectedFollowupData;
    if (!selected || receiptBusy || !receiptArmed) return;
    if (selected.status !== "pendiente" || Number(selected.received_units) !== 0) {
      toast.error("Solo puedes recibir un seguimiento pendiente sin unidades recibidas");
      return;
    }
    const qty = Number(selected.planned_units);
    if (!Number.isInteger(qty) || qty <= 0) return;
    setReceiptBusy(true);
    const confirmed = await askConfirmation(
      `¿Confirmas que realmente se recibieron ${qty} unidades de ${selected.product_name} (${selected.product_sku})? ` +
      "Esta operación cambiará el stock REAL del producto y registrará un movimiento de inventario."
    );
    if (!confirmed) { setReceiptBusy(false); return; }
    const stockBefore = productStock?.stock ?? null;
    try {
      const { data } = await multiAgentService.receiveFollowup(selected.id, {
        received_units: qty,
        confirmed: true,
        notes: "Recepción confirmada por usuario desde el asistente multiagente",
      });
      const [productResponse] = await Promise.all([
        productsService.get(selected.product_id),
        loadFollowups(),
      ]);
      const stockAfter = productResponse.data.stock;
      setProductStock(productResponse.data);
      setStockRule(null);
      setReceiptResult({
        stockBefore,
        stockAfter,
        quantity: qty,
        followupId: data.id,
        status: data.status,
        reference: `REPL-${data.id}`,
      });
      setReceiptArmed(false);
      setFollowupSearch("");
      setFollowupTab("history");
      toast.success("Recepción registrada. Stock actualizado.");
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "No se pudo confirmar la recepción");
      setReceiptArmed(false);
    } finally {
      setReceiptBusy(false);
    }
  };

  useEffect(() => {
    mlService.listAnalyses()
      .then(({ data }) => {
        const list = Array.isArray(data) ? data : [];
        const valid = list.filter(a => !String(a.source_filename || "").startsWith("REGLA_STOCK_SIN_XGBOOST_"));
        setAnalyses(valid);
        const incoming = valid.find(a => String(a.id) === incomingAnalysisId);
        setAnalysisId(String(incoming?.id || valid[0]?.id || ""));
      })
      .catch(() => toast.error("No se pudieron cargar los análisis"));

    loadFollowups()
      .catch(() => toast.error("No se pudieron cargar los seguimientos"));
  }, [incomingAnalysisId]);

  // Permite continuar desde una fila concreta del análisis sin volver a buscar el medicamento.
  useEffect(() => {
    if (!incomingSku) return;
    let alive = true;
    productsService.list({ search: incomingSku, page: 1, size: 100 })
      .then(({data}) => {
        if (!alive) return;
        const matched = (data?.items || []).find(p =>
          String(p.sku).toLowerCase() === incomingSku.toLowerCase());
        if (matched) {
          setCatalogMatches([matched]);
          setSelectedCatalogId(String(matched.id));
        }
      }).catch(() => {});
    return () => { alive = false; };
  }, [incomingSku]);

  const sendMessage = async (event) => {
    event.preventDefault();
    const question = message.trim();
    if (!question || loading) return;

    if (agent === "colaboracion" && !analysisId && !(queryScope === "catalogo" && selectedCatalogId) && !(queryScope === "seguimiento" && followupId)) {
      toast.error("Selecciona un análisis, medicamento o seguimiento para la colaboración");
      return;
    }

    if (queryScope === "catalogo" && !selectedCatalogId) return toast.error("Selecciona un medicamento del catálogo");
    if (queryScope === "seguimiento" && !followupId) return toast.error("Selecciona un seguimiento");
    setMessages(prev => [
      ...prev,
      { role: "user", text: question },
    ]);
    setMessage("");
    setLoading(true);

    try {
      const { data } = await multiAgentService.chat({
        message: question,
        agent,
        analysis_id: analysisId || null,
        product_id: queryScope === "catalogo" ? selectedCatalogId || null : null,
        followup_id: queryScope === "seguimiento" ? followupId || null : null,
        history: messages.slice(-10).map(item => ({
          role: item.role,
          content: item.text.slice(0, 1500),
        })),
      });

      setMessages(prev => [
        ...prev,
        {
          role: "assistant",
          text: data.response,
          selectedAgent: data.selected_agent,
          agentsUsed: data.agents_used,
        },
      ]);
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(
        typeof detail === "string"
          ? detail
          : "No se pudo consultar al asistente"
      );
    } finally {
      setLoading(false);
    }
  };

  const prepareAction = async (event) => {
    event.preventDefault();

    if (!canManage || !followupId || !actionMessage.trim() || loading) {
      toast.error("Selecciona un seguimiento y escribe la acción");
      return;
    }

    setPreview(null);
    setLoading(true);

    try {
      const { data } = await multiAgentService.previewAction({
        followup_id: followupId,
        message: actionMessage.trim(),
      });

      if (!data.success) {
        toast.error(data.detail || "Acción no válida");
        return;
      }

      if (!data.requires_confirmation) {
        toast(data.message || "No se identificó un cambio");
        return;
      }

      setPreview(data);
    } catch (error) {
      toast.error(
        error.response?.data?.detail ||
        "No se pudo preparar la acción"
      );
    } finally {
      setLoading(false);
    }
  };

  const confirmAction = async () => {
    if (!preview || loading) return;

    setLoading(true);

    try {
      const { data } = await multiAgentService.confirmAction({
        followup_id: preview.followup_id,
        expected_status: preview.current_status,
        proposed_status: preview.proposed_status,
        confirmed: true,
        notes: preview.proposed_action?.body?.notes ?? null,
      });

      toast.success("Seguimiento actualizado correctamente");

      setMessages(prev => [
        ...prev,
        {
          role: "assistant",
          text: `Se confirmó el cambio de ${data.status} para el seguimiento seleccionado.`,
          selectedAgent: "seguimiento",
        },
      ]);

      setPreview(null);
      setActionMessage("");
      await loadFollowups();
      if (data.status === "descartado") { setFollowupSearch(""); setFollowupTab("history"); }
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(
        typeof detail === "string"
          ? detail
          : "No se pudo confirmar la acción"
      );
      setPreview(null);
      await loadFollowups().catch(() => {});
    } finally {
      setLoading(false);
    }
  };

  const normalizeSearch = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const matchesSearch = (query, ...fields) => normalizeSearch(query).trim().split(/\s+/).every(word => normalizeSearch(fields.join(" ")).includes(word));
  const filteredRecommendations = recommendedProducts.filter(p => String(p.product_id) === String(recommendationSku) || matchesSearch(recommendationSearch, p.product_name, p.product_id));
  const isActiveFollowup = f => ["pendiente", "pospuesto"].includes(f.status);
  const activeFollowups = followups.filter(isActiveFollowup);
  const historicalFollowups = followups.filter(f => !isActiveFollowup(f));
  const visibleFollowups = followupTab === "active" ? activeFollowups : historicalFollowups;
  const filteredFollowups = visibleFollowups.filter(f => matchesSearch(followupSearch, f.product_name, f.product_sku, f.status));
  const switchFollowupTab = tab => {
    if (tab === followupTab) return;
    setFollowupTab(tab);
    setFollowupSearch("");
    setFollowupId("");
    setSelectedFollowupData(null);
    setProductStock(null);
    setPreview(null);
    setActionMessage("");
    setReceiptArmed(false);
    setReceiptResult(null);
    setReverseReason("");
  };
  const canManage = ["pendiente", "pospuesto"].includes(selectedFollowupData?.status);
  const inputClass =
    "w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-800";

  const buttonClass =
    "rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-5">
      {confirmation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="confirmation-title" className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h2 id="confirmation-title" className="text-lg font-semibold">Confirmar operación</h2>
            <p className="whitespace-pre-line text-sm text-slate-700">{confirmation.message}</p>
            <div className="flex justify-end gap-3">
              <button type="button" autoFocus className="rounded-lg border px-4 py-2 text-sm" onClick={() => closeConfirmation(false)}>Cancelar</button>
              <button type="button" className={buttonClass} onClick={() => closeConfirmation(true)}>Confirmar</button>
            </div>
          </div>
        </div>
      )}
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Asistente multiagente
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Predicción, reabastecimiento y seguimiento con agentes de IA.
        </p>
      </div>

      <nav aria-label="Flujo de trabajo" className="grid gap-2 md:grid-cols-3">
        {[["consult", "1. Consultar", "Agente 1, agente 2 o ambos"], ["plan", "2. Planificar reposición", "XGBoost o reglas de stock"], ["manage", "3. Gestionar reposiciones", "Seguimiento, recepción y anulación"]].map(([key, title, description]) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)} className={`rounded-xl border p-4 text-left ${view === key ? "border-blue-600 bg-blue-50 text-blue-900" : "bg-white text-slate-700 hover:bg-slate-50"}`}>
            <span className="block font-semibold">{title}</span><span className="block mt-1 text-xs">{description}</span>
          </button>
        ))}
      </nav>
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm space-y-2">
        <p>{view === "consult" ? "Haz preguntas sobre demanda, existencias o reposiciones. Selecciona un análisis si necesitas pronósticos." : view === "plan" ? "Elige una recomendación, revisa la cantidad y registra una reposición pendiente. El stock no cambia todavía." : "Selecciona una reposición existente. Gestiona su estado y confirma la recepción solo cuando llegue físicamente."}</p>
        {incomingSku && <p className="font-semibold">Medicamento recibido desde el análisis: {incomingSku}.</p>}
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Link className="underline font-semibold" to="/ml/stock-analysis">Ir a Análisis y reabastecimiento</Link>
          <Link className="underline font-semibold" to="/products">Ir a Productos</Link>
          <Link className="underline font-semibold" to="/inventory">Ver inventario y movimientos</Link>
          {role === "admin" && <Link className="underline font-semibold" to="/ml/evaluation">Evaluación experimental</Link>}
        </div>
      </div>
      {view === "plan" && <div className="rounded-xl border bg-white p-4 space-y-2">
        <p className="font-semibold">Origen de la recomendación</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {[["historical", "Pronóstico XGBoost", "Usar una recomendación de un análisis guardado."], ["catalog", "Reglas de stock vigente", "Usar mínimos y máximos, incluso sin historial."]].map(([key, title, description]) => <button key={key} type="button" aria-pressed={planSource === key} onClick={() => setPlanSource(key)} className={`rounded-lg border p-3 text-left ${planSource === key ? "border-blue-600 bg-blue-50" : "bg-white"}`}><span className="block font-semibold">{title}</span><span className="block text-xs text-slate-600">{description}</span></button>)}
        </div>
      </div>}
      <section hidden={!(view === "consult" || (view === "plan" && planSource === "historical"))} className="rounded-xl border bg-white p-5 space-y-2">
        <h2 className="font-semibold">Origen del pronóstico histórico (opcional)</h2>
          <label className="space-y-1 text-sm">
            <span>Análisis de inventario</span>
            <select
              className={inputClass}
              value={analysisId}
              onChange={e => {
                setAnalysisId(e.target.value);
                setMessages([]);
              }}
            >
              <option value="">Sin análisis seleccionado</option>

{analyses.map(a => (
  <option key={a.id} value={a.id}>
    {getAnalysisLabel(a)}
  </option>
))}

            </select>
          </label>
      </section>
      <section hidden={view !== "plan" || planSource !== "catalog"} className="rounded-xl border bg-white p-5 space-y-4">
        <h2 className="font-semibold text-slate-900">Reglas de stock vigente</h2>
        <p className="text-sm text-slate-600">
          Busca cualquier medicamento del módulo <strong>Productos</strong>. El agente 1 consulta sus
          niveles de stock y, si está bajo el mínimo, propone reponer hasta el máximo.
          Puedes aceptar una cantidad y registrar un seguimiento para el agente 2, sin subir un dataset nuevo.
          <strong> Esta recomendación se calcula con reglas de stock, no con XGBoost.</strong>
          Para utilizar pronósticos XGBoost, cambia el origen de la recomendación arriba.
        </p>
        <div className="flex flex-wrap gap-2">
          <input className={`${inputClass} flex-1 min-w-48`} value={catalogSearch}
            onChange={e => setCatalogSearch(e.target.value)} placeholder="SKU o nombre del medicamento" />
          <button type="button" className={buttonClass} disabled={stockRuleBusy}
            onClick={lookupCatalog}>Buscar en Productos</button>
        </div>
        {catalogMatches.length > 0 && (
          <label className="block space-y-1 text-sm">
            <span>Medicamento del catálogo</span>
            <select className={inputClass} value={selectedCatalogId}
              onChange={e => {
                setSelectedCatalogId(e.target.value);
                setStockRule(null);
                setStockRulePlanned("");
              }}>
              <option value="">Seleccionar medicamento</option>
              {catalogMatches.map(p => (
                <option key={p.id} value={p.id}>{p.name} · {p.sku} · stock {p.stock}</option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className={buttonClass}
          disabled={!selectedCatalogId || stockRuleBusy}
          onClick={consultInventoryRule}>Consultar recomendación del agente 1</button>
        {stockRule && (
          <div className="rounded-lg border p-4 space-y-3 text-sm">
            <p><strong>{stockRule.product_name}</strong> · {stockRule.sku}</p>
            <p>Stock actual: <strong>{stockRule.current_stock}</strong> ·
              mínimo: <strong>{stockRule.min_stock}</strong> ·
              máximo: <strong>{stockRule.max_stock}</strong></p>
            <p>Reposición sugerida por regla: <strong>{stockRule.recommended_units}</strong> unidades.</p>
            <p className="text-amber-700">No es una predicción XGBoost. {stockRule.explanation}</p>
            {stockRule.recommended_units > 0 && (
              <div className="flex gap-2 flex-wrap items-end">
                <label className="block space-y-1">
                  <span>Unidades a planificar</span>
                  <input className={inputClass} type="number" min="1" step="1"
                    value={stockRulePlanned} onChange={e => setStockRulePlanned(e.target.value)} />
                </label>
                <button type="button" className={buttonClass} disabled={stockRuleBusy}
                  onClick={registerStockRuleFollowup}>
                  Aceptar y enviar seguimiento al agente 2
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      <section hidden={view !== "consult"} className="rounded-xl border bg-white p-5 space-y-4">
        <h2 className="font-semibold text-slate-900">
          Consultar a los agentes
        </h2>

        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span>Agente</span>
            <select
              className={inputClass}
              value={agent}
              onChange={e => setAgent(e.target.value)}
            >
              <option value="automatico">Selección automática</option>
              <option value="inventario">Agente 1: Inventario</option>
              <option value="seguimiento">Agente 2: Seguimiento</option>
              <option value="colaboracion">Colaboración de ambos</option>
            </select>
          </label>

          <label className="space-y-1 text-sm">
            <span>Contexto de consulta</span>
            <select className={inputClass} value={queryScope} onChange={e => { setQueryScope(e.target.value); setMessages([]); }}>
              <option value="general">General / análisis histórico (sin selección arrastrada)</option>
              <option value="catalogo">Medicamento seleccionado del catálogo</option>
              <option value="seguimiento">Seguimiento seleccionado</option>
            </select>
          </label>
        </div>

        <div className="rounded-lg bg-slate-50 p-3 text-sm space-y-2">
          <p>El análisis es histórico; el catálogo contiene existencias vigentes. En una consulta general puedes escribir el SKU directamente.</p>
          {queryScope === "catalogo" && <p>Medicamento: <strong>{catalogMatches.find(p => String(p.id) === String(selectedCatalogId))?.name || followups.find(f => String(f.product_id) === String(selectedCatalogId))?.product_name || "Sin seleccionar"}</strong>. <button type="button" className="underline text-blue-700" onClick={() => {setPlanSource("catalog"); setView("plan");}}>Elegir medicamento</button></p>}
          {queryScope === "seguimiento" && <p>Seguimiento: <strong>{selectedFollowupData ? `${selectedFollowupData.product_name} · ${selectedFollowupData.status}` : "Sin seleccionar"}</strong>. <button type="button" className="underline text-blue-700" onClick={() => setView("manage")}>Elegir seguimiento</button></p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} disabled={loading} onClick={() => {setMessages([]); setMessage(""); setQueryScope("general");}}>Nueva consulta</button>
          {[["¿Qué productos tienen bajo stock?", "inventario"], ["¿Qué reposiciones están pendientes?", "seguimiento"], ["Compara las recomendaciones de stock con los seguimientos pendientes", "colaboracion"]].map(([q, mode]) => <button key={mode} type="button" className="rounded border px-3 py-2 text-sm" onClick={() => {setQueryScope("general"); setMessages([]); setAgent(mode); setMessage(q);}}>{mode === "inventario" ? "Bajo stock" : mode === "seguimiento" ? "Pendientes" : "Colaboración"}</button>)}
        </div>

        <div className="min-h-48 max-h-96 space-y-3 overflow-y-auto rounded-lg bg-slate-50 p-4">
          {messages.length === 0 && (
            <p className="text-sm text-slate-500">
              Pregunta qué medicamentos necesitan reabastecimiento
              o cuáles tienen seguimientos pendientes.
            </p>
          )}

          {messages.map((item, index) => (
            <div
              key={index}
              className={`rounded-lg p-3 text-sm ${
                item.role === "user"
                  ? "ml-8 bg-blue-100"
                  : "mr-8 border bg-white"
              }`}
            >
              <p className="mb-1 font-semibold">
                {item.role === "user"
                  ? "Tú"
                  : `FarmaStock AI · ${item.selectedAgent || "Asistente"}`}
              </p>

{item.role === "assistant" ? (
  <div className="text-sm leading-relaxed text-slate-700 [&_p]:mb-3 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:mb-1">
    <ReactMarkdown>
      {item.text || ""}
    </ReactMarkdown>
  </div>
) : (
  <p className="whitespace-pre-wrap">{item.text}</p>
)}

            </div>
          ))}
        </div>

        <form onSubmit={sendMessage} className="space-y-3">
          <textarea
            className={inputClass}
            rows={3}
            maxLength={1000}
            value={message}
            onChange={e => setMessage(e.target.value)}
            placeholder="¿Qué medicamentos debo reabastecer y cuáles siguen pendientes?"
          />
          <button className={buttonClass} disabled={loading || !message.trim()}>
            {loading ? "Procesando..." : "Enviar consulta"}
          </button>
        </form>
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => {setPlanSource(analysisId ? "historical" : "catalog"); setView("plan");}}>Ir a planificar reposición →</button>
          <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => setView("manage")}>Ver seguimientos →</button>
        </div>
      </section>

      <section hidden={view !== "plan" || planSource !== "historical"} className="rounded-xl border bg-white p-5 space-y-4">
        <h2 className="font-semibold text-slate-900">Planificar desde un pronóstico XGBoost</h2>
        <p className="text-sm text-slate-600">
          Si llegaste desde Análisis y reabastecimiento, el análisis y medicamento ya vienen seleccionados.
          La cantidad proviene de un análisis histórico de XGBoost. Antes de registrar se consulta el stock vigente de Productos y se muestra una confirmación. La decisión final corresponde al usuario.
          No hace falta crear ni cargar un dataset nuevo para hacer seguimiento de un análisis existente.
        </p>
        <form onSubmit={createFollowupFromAnalysis} className="space-y-3">
          <label className="block space-y-1 text-sm">
            <span>Buscar medicamento por nombre o SKU</span>
            <input className={inputClass} value={recommendationSearch} onChange={e => setRecommendationSearch(e.target.value)} placeholder="Ej. CLOTRIMAZOL o FAR-031" />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Producto recomendado en el análisis seleccionado</span>
            <select className={inputClass} value={recommendationSku}
              onChange={e => {
                setRecommendationSku(e.target.value);
                const rec = recommendedProducts.find(p => String(p.product_id) === e.target.value);
                setPlannedUnits(rec ? String(Math.round(Number(rec.understock_units))) : "");
              }}>
              <option value="">Seleccionar medicamento</option>
              {filteredRecommendations.map(p => (
                <option key={String(p.product_id)} value={String(p.product_id)}>
                  {`${p.product_name || p.product_id} · ${p.product_id} · ${p.understock_units} recomendadas`}
                </option>
              ))}
            </select>
          </label>
          {!recommendationLoading && analysisId && recommendedProducts.length === 0 && (
            <p className="text-sm text-amber-700">
              El análisis seleccionado no contiene productos con recomendación positiva de reposición.
              Puedes seleccionar otro análisis o utilizar la opción de regla de stock del catálogo sin cargar un dataset.
            </p>
          )}
          <label className="block space-y-1 text-sm">
            <span>Unidades que se planifica reponer</span>
            <input className={inputClass} type="number" min="1" step="1"
              value={plannedUnits} onChange={e => setPlannedUnits(e.target.value)} />
          </label>
          <button type="submit" className={buttonClass}
            disabled={loading || recommendationLoading || !recommendationSku}>
            Registrar seguimiento pendiente
          </button>
        </form>
      </section>

      <section hidden={view !== "manage"} className="rounded-xl border bg-white p-5 space-y-4">
        <h2 className="font-semibold text-slate-900">
          Seleccionar y gestionar seguimiento
        </h2>

        <p className="text-sm text-slate-600">
          Selecciona un seguimiento y solicita una acción.
          Ningún cambio se guardará sin confirmación.
        </p>

        <form onSubmit={prepareAction} className="space-y-3">
          <div role="group" aria-label="Tipo de seguimiento" className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1">
            {[["active", "Activas", activeFollowups.length], ["history", "Historial", historicalFollowups.length]].map(([key, label, count]) => (
              <button key={key} type="button" aria-pressed={followupTab === key}
                disabled={loading || receiptBusy || reverseBusy || Boolean(confirmation)}
                onClick={() => switchFollowupTab(key)}
                className={`rounded-md px-3 py-2 text-sm font-semibold disabled:opacity-50 ${followupTab === key ? "bg-white text-blue-700 shadow-sm" : "text-slate-600 hover:bg-white/60"}`}>
                {label} ({count})
              </button>
            ))}
          </div>
          <p className="text-sm text-slate-600">{followupTab === "active" ? "Reposiciones pendientes o pospuestas que requieren atención." : "Reposiciones recibidas, descartadas o anuladas. Consulta sus detalles y, si corresponde, anula una recepción errónea."}</p>
          <label className="block space-y-1 text-sm">
            <span>Buscar seguimiento por nombre, SKU o estado</span>
            <input className={inputClass} value={followupSearch} onChange={e => setFollowupSearch(e.target.value)} placeholder="Ej. FAR-031 o pendiente" />
          </label>

          <div className="max-h-64 overflow-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50"><tr><th className="p-2">Medicamento / SKU</th><th className="p-2">Estado</th><th className="p-2">Planificadas</th><th className="p-2">Acción</th></tr></thead>
              <tbody>{filteredFollowups.map(f => <tr key={f.id} className={`border-t ${String(f.id) === String(followupId) ? "bg-blue-50" : ""}`}><td className="p-2">{f.product_name}<span className="block text-xs text-slate-500">{f.product_sku} · {f.created_at ? new Date(f.created_at).toLocaleDateString("es-PE", { timeZone: "America/Lima" }) : ""}</span></td><td className="p-2">{f.status}</td><td className="p-2">{f.planned_units}</td><td className="p-2"><button type="button" disabled={loading || receiptBusy || reverseBusy || Boolean(confirmation)} className="underline text-blue-700 disabled:opacity-50" onClick={() => {setFollowupId(String(f.id)); setSelectedCatalogId(String(f.product_id || "")); setCatalogSearch(f.product_sku || ""); setPreview(null); setActionMessage("");}}>{String(f.id) === String(followupId) ? "Seleccionado" : "Seleccionar"}</button></td></tr>)}</tbody>
            </table>
            {!filteredFollowups.length && <p className="p-3 text-sm text-slate-500">{followupSearch.trim() ? "No hay seguimientos coincidentes." : followupTab === "active" ? "No hay reposiciones activas." : "Todavía no hay reposiciones finalizadas."}</p>}
          </div>

          {selectedFollowupData && <p className="text-sm text-slate-600">Seguimiento seleccionado: <strong>{selectedFollowupData.product_name} · {selectedFollowupData.product_sku} · {selectedFollowupData.status}</strong></p>}
          <div className="flex flex-wrap gap-2 text-xs">
            {selectedFollowupData?.status === "pendiente" && <button type="button" className="rounded-lg border px-3 py-2 hover:bg-slate-50"
              onClick={() => { setActionMessage("Pospón esta reposición porque el proveedor aún no entregó."); setPreview(null); }}>
              Preparar posposición
            </button>}
            {selectedFollowupData?.status === "pospuesto" && <button type="button" className="rounded-lg border px-3 py-2 hover:bg-slate-50"
              onClick={() => { setActionMessage("Reactiva la reposición porque el proveedor confirmó su entrega."); setPreview(null); }}>
              Preparar reactivación
            </button>}
            {canManage && <button type="button" className="rounded-lg border px-3 py-2 hover:bg-slate-50" onClick={() => { setActionMessage("Descarta esta reposición porque ya no se necesita."); setPreview(null); }}>Preparar descarte</button>}
            {selectedFollowupData && !canManage && <p className="text-slate-500">{selectedFollowupData.status === "recibido" ? "Recepción completada. Si fue errónea, revisa la opción de anulación más abajo." : "Seguimiento cerrado: consulta su historial. Para otra reposición, crea un nuevo seguimiento."}</p>}
          </div>
          {canManage && <>
          <textarea
            className={inputClass}
            rows={2}
            maxLength={1000}
            value={actionMessage}
            disabled={!canManage || loading}
            onChange={e => {
              setActionMessage(e.target.value);
              setPreview(null);
            }}
            placeholder="Por ejemplo: Pospon esta reposición porque el proveedor aún no entregó."
          />

          <button
            className={buttonClass}
            disabled={loading || !canManage || !followupId || !actionMessage.trim()}
          >
            {loading ? "Procesando..." : "Preparar acción con Gemini"}
          </button>
          </>}
        </form>

        {canManage && preview && (
          <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
            <h3 className="font-semibold text-slate-900">
              Confirmación requerida
            </h3>
            <p className="text-sm">{preview.message}</p>
            <p className="text-sm">
              Estado actual: <strong>{preview.current_status}</strong>
              {" → "}
              Estado propuesto: <strong>{preview.proposed_status}</strong>
            </p>
            <p className="text-xs text-slate-600">
              Esta acción cambia el estado del seguimiento, no el stock.
            </p>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className={buttonClass}
                disabled={loading}
                onClick={confirmAction}
              >
                Confirmar cambio
              </button>
              <button
                type="button"
                className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
                disabled={loading}
                onClick={() => setPreview(null)}
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </section>

      <section hidden={view !== "manage"} className="rounded-xl border bg-white p-5 space-y-4">
        <h2 className="font-semibold text-slate-900">{followupTab === "history" ? "Detalle histórico y anulación" : "Detalle y recepción"}</h2>
        <p className="text-sm text-slate-600">
          Utiliza el seguimiento seleccionado arriba, de cualquier medicamento. Confirma la recepción
          <strong> solo cuando las unidades hayan llegado realmente</strong>: esta operación actualiza
          el inventario de la empresa y registra un movimiento. Para ensayos de exposición usa un
          producto ficticio creado en el módulo Productos.
        </p>
        {selectedFollowupData ? (
          <div className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm">
            <p><strong>Medicamento:</strong> {selectedFollowupData.product_name}</p>
            <p><strong>SKU:</strong> {selectedFollowupData.product_sku}</p>
            <p><strong>Estado:</strong> {selectedFollowupData.status}</p>
            <p><strong>Planificadas:</strong> {selectedFollowupData.planned_units}</p>
            <p><strong>Recibidas:</strong> {selectedFollowupData.received_units}</p>
            <p><strong>Stock actual del catálogo:</strong> {productStock?.stock ?? "Cargando..."}</p>
          </div>
        ) : (
          <p className="text-sm text-slate-500">Selecciona un seguimiento en la parte superior de Gestionar reposiciones.</p>
        )}
        {selectedFollowupData?.status === "pendiente" &&
         Number(selectedFollowupData.received_units) === 0 && (
          <>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={receiptArmed}
                onChange={e => setReceiptArmed(e.target.checked)} />
              Confirmo que recibí físicamente {selectedFollowupData.planned_units} unidades de
              {" "}{selectedFollowupData.product_name} y autorizo actualizar su stock.
            </label>
            <button type="button" className={buttonClass}
              disabled={!receiptArmed || receiptBusy || loading}
              onClick={receiveFollowup}>
              {receiptBusy ? "Registrando..." : "Confirmar recepción"}
            </button>
          </>
        )}
        {selectedFollowupData?.status === "anulado" && <p className="text-sm text-slate-600">Recepción anulada. Las unidades recibidas originales se conservan como evidencia histórica.</p>}
        {canReverse && selectedFollowupData?.status === "recibido" && (
          <div className="rounded-lg border border-amber-200 p-4 space-y-3">
            <h3 className="font-semibold">Anular recepción errónea</h3>
            <p className="text-sm text-slate-600">Solo si la recepción fue incorrecta y no hubo movimientos posteriores. No elimina el historial.</p>
            <textarea className={inputClass} maxLength={500} value={reverseReason} onChange={e => setReverseReason(e.target.value)} placeholder="Motivo obligatorio de la anulación" />
            <button type="button" className="rounded-lg border border-red-300 text-red-700 px-4 py-2" disabled={reverseBusy || receiptBusy || loading || reverseReason.trim().length < 5} onClick={reverseReceipt}>{reverseBusy ? "Procesando..." : "Anular recepción"}</button>
          </div>
        )}
        {receiptResult && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm space-y-1">
            <p className="font-semibold">Recepción registrada correctamente</p>
            <p>Estado: {receiptResult.status}</p>
            <p>Unidades recibidas: {receiptResult.quantity}</p>
            <p>Stock anterior: {receiptResult.stockBefore ?? "Sin dato previo"}</p>
            <p>Stock actual: {receiptResult.stockAfter}</p>
            <p>Referencia de movimiento esperada: {receiptResult.reference}</p>
          </div>
        )}
      </section>
    </div>
  );
}
