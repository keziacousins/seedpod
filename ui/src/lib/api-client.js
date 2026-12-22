// Empty base = same-origin relative /api/* (production, served by FastAPI).
// Dev sets VITE_API_URL=http://localhost:8000 in .env for the cross-origin dev server.
export const API_BASE_URL = import.meta.env.VITE_API_URL || '';

const TOKEN = 'auth_token';
// Set while the last key was refused, so that the login can say so: here or in another tab, and after a reload.
const REJECTED = 'auth_rejected';

class ApiClient {
  constructor() {
    this.rejectedListeners = new Set();
  }

  setToken(token) {
    localStorage.removeItem(REJECTED);
    if (token) {
      localStorage.setItem(TOKEN, token);
    } else {
      localStorage.removeItem(TOKEN);
    }
  }

  // Read every time: another tab may have logged in or out.
  getToken() {
    return localStorage.getItem(TOKEN);
  }

  wasRejected() {
    return localStorage.getItem(REJECTED) !== null;
  }

  onRejected(listener) {
    this.rejectedListeners.add(listener);
    return () => this.rejectedListeners.delete(listener);
  }

  /** The server refused `token`. Nothing happens if it is not the current one, so a late answer ends nothing. */
  reject(token) {
    if (!token || token !== this.getToken()) return;
    localStorage.setItem(REJECTED, '1'); // first: another tab reads it when the key goes
    localStorage.removeItem(TOKEN);
    for (const listener of this.rejectedListeners) listener();
  }

  async request(endpoint, options = {}) {
    const response = await this.open(endpoint, options);
    // Handle empty responses
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  /** The answer with its body unread, for one that does not end at once. It fails as `request` does. */
  async open(endpoint, options = {}) {
    const token = this.getToken();

    const headers = {
      'Content-Type': 'application/json',
      ...options.headers,
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      headers,
    });

    if (response.status === 401) {
      this.reject(token);
      throw Object.assign(new Error('Authentication failed. Please log in again.'), { status: 401 });
    }

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      // A 422 from request validation sends `detail` as a list of {loc, msg}.
      const detail = Array.isArray(error.detail)
        ? error.detail.map((d) => `${(d.loc || []).slice(1).join('.')}: ${d.msg}`).join('; ')
        : error.detail;
      // The text is for people. A page that treats a 403 or a 404 in its own way reads `status`.
      throw Object.assign(new Error(detail || `HTTP ${response.status}`), { status: response.status });
    }
    return response;
  }

  async get(endpoint) {
    return this.request(endpoint, { method: 'GET' });
  }

  async post(endpoint, data) {
    return this.request(endpoint, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async put(endpoint, data) {
    return this.request(endpoint, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async patch(endpoint, data) {
    return this.request(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async delete(endpoint) {
    return this.request(endpoint, { method: 'DELETE' });
  }
}

export const apiClient = new ApiClient();
