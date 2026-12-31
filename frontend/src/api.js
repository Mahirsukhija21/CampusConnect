const base = (import.meta.env.VITE_API_BASE_URL || 'https://campusconnect-r6pe.onrender.com').replace(/\/$/, '');
export async function api(path, options = {}) {
  const response = await fetch(base + path, {...options, headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
  const text = await response.text(); let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = {error:text}; }
  if (!response.ok) throw new Error(data?.error || 'Request failed (' + response.status + ')');
  return data;
}
export const isOpen = (event) => ['open','active'].includes(String(event?.status || '').toLowerCase());
export const countOf = (event) => Number(event?.registration_count ?? 0);
export const seatsLeft = (event) => event?.capacity == null ? Infinity : Math.max(0, Number(event.capacity) - countOf(event));