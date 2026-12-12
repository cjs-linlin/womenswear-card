export const homeIds = ['hero', 'business', 'categories', 'featured', 'factory', 'cooperation'];
export const homeLabels = ['品牌门面', '主营业务', '生产品类', '主打款式', '工厂实力', '合作须知'];
export const clone = value => JSON.parse(JSON.stringify(value));
export const newKey = () => crypto.randomUUID().replaceAll('-', '_');
export function element(tag, attributes = {}, text) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'className') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  }
  if (text != null) node.textContent = text;
  return node;
}

// Every ambiguous write retains its exact key/version/body. Retrying an uncertain
// response first finishes that write, then accepts any newer edit.
export class AdminContentSession {
  constructor(id, request) { this.id = id; this.request = request; this.pending = null; }
  path(suffix = '') { return `/api/admin/merchants/${encodeURIComponent(this.id)}/content${suffix}`; }
  async load() { this.data = await this.request(this.path()); return this.data; }
  async loadSettings() { this.data = await this.request(this.path('/settings')); return this.data; }
  async write(resource, payload, { key = newKey(), clientItemId } = {}) {
    const flush = async body => {
      try {
        const receipt = await this.request(this.path(), { method: 'PUT', body });
        this.data.dataVersion = receipt.dataVersion; this.pending = null; return receipt;
      } catch (error) {
        if (error.status >= 400 && error.status < 500) this.pending = null;
        throw error;
      }
    };
    if (this.pending) {
      const previous = this.pending;
      const receipt = await flush(previous);
      if (previous.resource === resource && JSON.stringify(previous.payload) === JSON.stringify(payload)) return receipt;
    }
    this.pending = { requestKey: key, expectedDataVersion: this.data.dataVersion, resource, payload: clone(payload), ...(clientItemId ? { clientItemId } : {}) };
    return flush(this.pending);
  }
  async upload(file, { kind = 'image' } = {}) {
    const form = new FormData(); form.append('kind', kind); form.append('file', file);
    const result = await this.request(this.path('/media'), { method: 'POST', body: form });
    await this.load(); return result;
  }
  mediaUrl(id, poster = false) { return this.path(`/media/${encodeURIComponent(id)}${poster ? '/poster' : ''}`); }
}
