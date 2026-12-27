import axios from 'axios';

const API_BASE = '/api';
let isBackendAvailable = false;

const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

// Health check — determines if we use live API or mock data
export async function checkBackendHealth() {
  try {
    await api.get('/health');
    isBackendAvailable = true;
    return true;
  } catch {
    isBackendAvailable = false;
    return false;
  }
}

export function isBackendOnline() {
  return isBackendAvailable;
}

// --- Notes ---
export async function fetchNotes() {
  if (!isBackendAvailable) return null; // fallback to mock
  const { data } = await api.get('/notes');
  return data;
}

export async function fetchNote(noteId) {
  if (!isBackendAvailable) return null;
  const { data } = await api.get(`/notes/${noteId}`);
  return data;
}

export async function createNote(noteData) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/notes', noteData);
  return data;
}

export async function updateNote(noteId, noteData) {
  if (!isBackendAvailable) return null;
  const { data } = await api.put(`/notes/${noteId}`, noteData);
  return data;
}

export async function deleteNote(noteId) {
  if (!isBackendAvailable) return null;
  await api.delete(`/notes/${noteId}`);
}

// --- Graph ---
export async function fetchGraph() {
  if (!isBackendAvailable) return null;
  const { data } = await api.get('/graph');
  return data;
}

export async function expandTopic(topicName) {
  if (!isBackendAvailable) return null;
  const { data } = await api.get(`/graph/topic/${encodeURIComponent(topicName)}/expand`);
  return data;
}

export async function createManualNode(nodeData) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/graph/nodes', nodeData);
  return data;
}

export async function updateManualNode(nodeId, updates) {
  if (!isBackendAvailable) return null;
  const { data } = await api.put(`/graph/nodes/${encodeURIComponent(nodeId)}`, updates);
  return data;
}

export async function deleteManualNode(nodeId) {
  if (!isBackendAvailable) return null;
  const { data } = await api.delete(`/graph/nodes/${encodeURIComponent(nodeId)}`);
  return data;
}

export async function createManualEdge(edgeData) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/graph/edges', edgeData);
  return data;
}

export async function updateManualEdge(edgeData) {
  if (!isBackendAvailable) return null;
  const { data } = await api.put('/graph/edges', edgeData);
  return data;
}

export async function deleteManualEdge(edgeData) {
  if (!isBackendAvailable) return null;
  const { data } = await api.delete('/graph/edges', { data: edgeData });
  return data;
}

export async function runGraphCommand(command) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/graph/command', { command });
  return data;
}

export async function reviewNode(nodeId, recalled) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post(`/graph/nodes/${encodeURIComponent(nodeId)}/review`, { recalled });
  return data;
}

export async function exportKnowledgeBase(format = 'markdown') {
  if (!isBackendAvailable) return null;
  const response = await api.get('/graph/export', {
    params: { format },
    responseType: 'blob',
  });
  return response.data;
}

// --- Staging ---
export async function fetchStagingItems() {
  if (!isBackendAvailable) return null;
  const { data } = await api.get('/staging');
  return data;
}

export async function approveStagingItem(itemId, { includeDependencies = false } = {}) {
  if (!isBackendAvailable) return null;
  const { data } = await api.patch(`/staging/${itemId}/approve`, null, {
    params: includeDependencies ? { include_dependencies: true } : undefined,
  });
  return data;
}

export async function updateStagingItem(itemId, updates) {
  if (!isBackendAvailable) return null;
  const { data } = await api.patch(`/staging/${itemId}`, updates);
  return data;
}

export async function dismissStagingItem(itemId) {
  if (!isBackendAvailable) return null;
  const { data } = await api.patch(`/staging/${itemId}/dismiss`);
  return data;
}

export async function restoreStagingNode(nodeId) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post(`/staging/restore-node/${encodeURIComponent(nodeId)}`);
  return data;
}

export async function cleanupOrphanedStagingEdges() {
  if (!isBackendAvailable) return null;
  const { data } = await api.delete('/staging/orphans');
  return data;
}

// --- Consolidation ---
export async function consolidateNote(noteId) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post(`/consolidate/${noteId}`, null, {
    timeout: 90000,
  });
  return data;
}

export async function consolidateAll() {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/consolidate/all', null, {
    timeout: 120000,
  });
  return data;
}

export async function generateKnowledgeFromHeadings(payload) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/knowledge/from-headings', payload, {
    timeout: 90000,
  });
  return data;
}

// --- Queries ---
export async function queryStructural(queryData) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/query/structural', queryData);
  return data;
}

export async function queryNatural(queryText) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/query/natural', { query: queryText });
  return data;
}

export async function querySemantic(queryText) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/query', { query: queryText, mode: 'semantic' });
  return data;
}

// --- Optimization ---
export async function runQuickFix(fixType) {
  if (!isBackendAvailable) return null;
  const { data } = await api.post(`/optimize/quick-fix`, { type: fixType });
  return data;
}

export async function runDeepAnalysis() {
  if (!isBackendAvailable) return null;
  const { data } = await api.post('/optimize/deep-analysis');
  return data;
}

export async function getOptimizationStatus() {
  if (!isBackendAvailable) return null;
  const { data } = await api.get('/optimize/status');
  return data;
}

// --- Image Upload ---
export async function uploadImage(noteId, file) {
  if (!isBackendAvailable) return null;
  const formData = new FormData();
  formData.append('file', file);
  const { data } = await api.post('/notes/upload-image', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

export default api;
