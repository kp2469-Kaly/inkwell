class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? `Request failed (${status})`);
    this.status = status;
    this.body = body;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

async function request(path, { method = 'GET', body, form, signal } = {}) {
  const headers = body === undefined ? {} : { 'Content-Type': 'application/json' };
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      signal,
      credentials: 'same-origin',
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, { error: 'Cannot reach the server. Check your connection.' });
  }

  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) onUnauthorized();
    throw new ApiError(res.status, data);
  }
  return data;
}

const doc = (id) => `/documents/${encodeURIComponent(id)}`;

export const api = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),
  users: () => request('/users'),
  listDocuments: () => request('/documents'),
  createDocument: (data = {}) => request('/documents', { method: 'POST', body: data }),
  getDocument: (id, signal) => request(doc(id), { signal }),
  updateDocument: (id, data) => request(doc(id), { method: 'PATCH', body: data }),
  deleteDocument: (id) => request(doc(id), { method: 'DELETE' }),
  listTrash: () => request('/documents/trash'),
  restoreDocument: (id) => request(`${doc(id)}/restore`, { method: 'POST' }),
  deleteForever: (id) => request(`${doc(id)}/permanent`, { method: 'DELETE' }),
  importFile: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('/documents/import', { method: 'POST', form });
  },
  share: (id, email, role) => request(`${doc(id)}/shares`, { method: 'PUT', body: { email, role } }),
  unshare: (id, userId) => request(`${doc(id)}/shares/${userId}`, { method: 'DELETE' }),
  versions: (id) => request(`${doc(id)}/versions`),
  version: (id, versionId) => request(`${doc(id)}/versions/${versionId}`),
  restore: (id, versionId, version) => request(`${doc(id)}/versions/${versionId}/restore`, { method: 'POST', body: { version } }),
  eventsUrl: (id) => `/api${doc(id)}/events`,
};
