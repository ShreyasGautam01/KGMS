const API_BASE = '/api';
let isBackendAvailable = false;

export const apiDetail = (err, fallback) =>
  err?.response?.data?.detail ||
  (err?.response?.status ? `${fallback} (HTTP ${err.response.status})` : err?.message) ||
  fallback;

async function req(method, path, { body, params, timeout = 30000, responseType = 'json', multipart = false } = {}) {
  let url = `${API_BASE}${path}`;
  if (params) {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null)
    ).toString();
    if (qs) url += `?${qs}`;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const headers = multipart ? {} : { 'Content-Type': 'application/json' };
    const res = await fetch(url, {
      method,
      headers,
      signal: ctrl.signal,
      body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
    });
    if (responseType === 'blob') {
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.response = { status: res.status, data: null };
        throw err;
      }
      return await res.blob();
    }
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!res.ok) {
      const err = new Error(data?.detail || `Request failed with status ${res.status}`);
      err.response = { status: res.status, data };
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const get = (path, opts) => (!isBackendAvailable ? Promise.resolve(null) : req('GET', path, opts));
const post = (path, body, opts) => (!isBackendAvailable ? Promise.resolve(null) : req('POST', path, { ...opts, body }));
const put = (path, body, opts) => (!isBackendAvailable ? Promise.resolve(null) : req('PUT', path, { ...opts, body }));
const patch = (path, body, opts) => (!isBackendAvailable ? Promise.resolve(null) : req('PATCH', path, { ...opts, body }));
const del = (path, opts) => (!isBackendAvailable ? Promise.resolve(null) : req('DELETE', path, opts));

export async function checkBackendHealth() {
  try {
    await req('GET', '/health', { timeout: 5000 });
    isBackendAvailable = true;
    return true;
  } catch {
    isBackendAvailable = false;
    return false;
  }
}

export const isBackendOnline = () => isBackendAvailable;

export const fetchNotes = () => get('/notes');
export const createNote = (noteData) => post('/notes', noteData);
export const updateNote = (noteId, noteData) => put(`/notes/${noteId}`, noteData);
export const deleteNote = (noteId) => del(`/notes/${noteId}`);

export const fetchGraph = () => get('/graph');
export const createManualNode = (nodeData) => post('/graph/nodes', nodeData);
export const updateManualNode = (nodeId, updates) => put(`/graph/nodes/${encodeURIComponent(nodeId)}`, updates);
export const deleteManualNode = (nodeId) => del(`/graph/nodes/${encodeURIComponent(nodeId)}`);
export const createManualEdge = (edgeData) => post('/graph/edges', edgeData);
export const updateManualEdge = (edgeData) => put('/graph/edges', edgeData);
export const deleteManualEdge = (edgeData) => del('/graph/edges', { body: edgeData });
export const runGraphCommand = (command) => post('/graph/command', { command });
export const reviewNode = (nodeId, recalled) => post(`/graph/nodes/${encodeURIComponent(nodeId)}/review`, { recalled });
export const exportKnowledgeBase = (format = 'markdown') => get('/graph/export', { params: { format }, responseType: 'blob' });

export const fetchStagingItems = () => get('/staging');
export const approveStagingItem = (itemId, { includeDependencies = false } = {}) =>
  patch(`/staging/${itemId}/approve`, undefined, { params: includeDependencies ? { include_dependencies: true } : undefined });
export const updateStagingItem = (itemId, updates) => patch(`/staging/${itemId}`, updates);
export const dismissStagingItem = (itemId) => patch(`/staging/${itemId}/dismiss`);
export const restoreStagingNode = (nodeId) => post(`/staging/restore-node/${encodeURIComponent(nodeId)}`);
export const cleanupOrphanedStagingEdges = () => del('/staging/orphans');

export const consolidateNote = (noteId) => post(`/consolidate/${noteId}`, undefined, { timeout: 90000 });
export const generateKnowledgeFromHeadings = (payload) => post('/knowledge/from-headings', payload, { timeout: 90000 });

export const queryStructural = (queryData) => post('/query/structural', queryData);
export const queryNatural = (queryText) => post('/query/natural', { query: queryText });
export const querySemantic = (queryText) => post('/query', { query: queryText, mode: 'semantic' });

export const runQuickFix = (fixType) => post('/optimize/quick-fix', { type: fixType });
export const runDeepAnalysis = () => post('/optimize/deep-analysis');
export const getOptimizationStatus = () => get('/optimize/status');

export const uploadImage = (_noteId, file) => {
  if (!isBackendAvailable) return Promise.resolve(null);
  const fd = new FormData();
  fd.append('file', file);
  return req('POST', '/notes/upload-image', { body: fd, multipart: true });
};

export default { req, get: async (path, opts) => ({ data: await req('GET', path, opts) }), checkBackendHealth, isBackendOnline };
