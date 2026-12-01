import axios from "axios";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "/api/v1";

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { "Content-Type": "application/json" },
});

api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("access_token");
    if (token) config.headers["Authorization"] = `Bearer ${token}`;
    return config;
  },
  (error) => Promise.reject(error),
);

api.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err.response?.status;
    const detail = err.response?.data?.detail;
    const unauthenticated =
      status === 401 ||
      (status === 403 && String(detail || "").toLowerCase().includes("not authenticated"));

    if (unauthenticated) {
      localStorage.clear();
      window.location.href = "/login";
    }
    return Promise.reject(err);
  },
);

export default api;

export const authService = {
  login: (d) => api.post("/auth/login", d),
  me: () => api.get("/auth/me"),
  forgotPassword: (email) => api.post("/auth/forgot-password", { email }),
  resetPassword: (d) => api.post("/auth/reset-password", d),
  changePassword: (d) => api.post("/auth/change-password", d),

  generateMyRecoveryCode: () =>
    api.post("/auth/my-recovery-code"),

  generateRecoveryQR: (userId) =>
    api.get(`/auth/recovery-qr/${userId}`),

  generateSelfServiceRecoveryQR: (data) =>
    api.post("/auth/recovery-qr", data, {
      responseType: "blob",
    }),
};

export const dashboardService = {
  kpis: () => api.get("/dashboard/kpis"),
  alerts: () => api.get("/dashboard/alerts"),
};

export const productsService = {
  list: (p) => api.get("/products/", { params: p }),
  get: (id) => api.get(`/products/${id}`),
  create: (d) => api.post("/products/", d),
  update: (id, d) => api.put(`/products/${id}`, d),
  delete: (id) => api.delete(`/products/${id}`),
  movements: (id, page = 1) => api.get(`/products/${id}/movements`, { params: { page, size: 25 } }),
  adjustStock: (id, d) => api.post(`/products/${id}/adjust-stock`, d),
  importFile: (formData) =>
    api.post("/products/import", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    }),
};

export const salesService = {
  list: (p) => api.get("/sales/", { params: p }),
  create: (d) => api.post("/sales/", d),
  cancel: (id) => api.patch(`/sales/${id}/cancel`),
};

export const customersService = {
  list: (p) => api.get("/customers/", { params: p }),
  create: (d) => api.post("/customers/", d),
  update: (id, d) => api.put(`/customers/${id}`, d),
  delete: (id) => api.delete(`/customers/${id}`),
};

export const categoriesService = {
  list: () => api.get("/categories/"),
  create: (d) => api.post("/categories/", d),
  delete: (id) => api.delete(`/categories/${id}`),
};

export const usersService = {
  list: () => api.get("/users/"),
  create: (d) => api.post("/users/", d),
  update: (id, d) => api.put(`/users/${id}`, d),
  delete: (id) => api.delete(`/users/${id}`),
};

export const companiesService = {
  list: (p) => api.get("/companies/", { params: p }),
  create: (d) => api.post("/companies/", d),
  update: (id, d) => api.put(`/companies/${id}`, d),
  delete: (id) => api.delete(`/companies/${id}`),
  resetData: (id, taxId) => api.post(`/companies/${id}/reset-data`, null, { params: { confirm_tax_id: taxId } }),
  permanentDelete: (id, taxId) => api.delete(`/companies/${id}/permanent`, { params: { confirm_tax_id: taxId } }),
};

export const ingestService = {
  all: (formData) =>
    api.post("/ingest/all", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    }),
};

export const mlService = {
  uploadDataset: (formData) =>
    api.post("/ml/datasets/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    }),
  listDatasets: () => api.get("/ml/datasets"),
  deleteDataset: (id) => api.delete(`/ml/datasets/${id}`),
  previewDataset: (id, rows) =>
    api.get(`/ml/datasets/${id}/preview`, { params: { rows } }),
  createJob: (d) => api.post("/ml/training-jobs", d),
  listJobs: () => api.get("/ml/training-jobs"),
  getJob: (id) => api.get(`/ml/training-jobs/${id}`),
  predictions: (p) => api.get("/ml/predictions", { params: p }),
  restock: () => api.get("/ml/restock-recommendations"),
  acknowledgeRestock: (id) =>
    api.patch(`/ml/restock-recommendations/${id}/acknowledge`),
  // ── Análisis de sobre-stock (microservicio XGBoost) ──
  analyzeStock: (formData) =>
    api.post("/ml/analyze-stock", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    }),
    listAnalyses: () => api.get("/ml/analyses"),
  getAnalysis: (id) => api.get(`/ml/analyses/${id}`),
  deleteAnalysis: (id) => api.delete(`/ml/analyses/${id}`),
  mlHealth: () => api.get("/ml/health-ml"),
};
export const agentService = {
  chat: (data) => api.post("/agent/chat", data),
  action: (data) => api.post("/agent/action", data),

  evaluate: (analysisId) =>
    api.post("/agent/evaluate", { analysis_id: analysisId }),

  evaluateLanguage: (analysisId, options = {}) =>
    api.post("/agent/evaluate-language", {
      analysis_id: analysisId,
      case_id: options.caseId ?? null,
      list_only: options.listOnly ?? false,
      run_id: options.runId ?? null,
    }, {
      signal: options.signal,
      timeout: 90000
    }),
};


export const multiAgentService = {
  chat: (data) =>
    api.post("/multi-agent/chat", data),

  previewAction: (data) =>
    api.post("/multi-agent/chat", {
      message: data.message,
      agent: "preparar_accion",
      followup_id: data.followup_id,
    }),

  confirmAction: (data) =>
    api.post("/replenishments/action-confirm", data),

  listFollowups: () =>
    api.get("/replenishments/"),

  createFollowup: (data) =>
    api.post("/replenishments/", data),

  receiveFollowup: (id, data) =>
    api.post(`/replenishments/${id}/receive`, data),

  reverseReceipt: (id, data) =>
    api.post(`/replenishments/${id}/reverse-receipt`, data),

  recommendProduct: (id) =>
    api.get(`/replenishments/product-recommendation/${id}`),

  createFromStockRule: (data) =>
    api.post("/replenishments/from-stock-rule", data),
};
