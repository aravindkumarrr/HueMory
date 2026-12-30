export const moods = ['Calm', 'Cozy', 'Fresh', 'Energetic', 'Playful', 'Elegant', 'Nostalgic', 'Moody',
  'Jealous', 'Petty', 'Smug', 'Numb', 'Lonely', 'Lazy', 'Proud'];
export const observations = ['Colors', 'Light', 'Texture', 'Layout'];

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = 'GET', data, signal, paginated = false, quiet = false, headers } = {}) {
  const isImage = data instanceof Blob;
  const response = await fetch('/api' + path, {
    method,
    signal,
    headers: {
      ...(method === 'GET' ? {} : { 'X-HueMory-Request': '1' }),
      ...(data ? { 'Content-Type': isImage ? 'application/octet-stream' : 'application/json' } : {}),
      ...headers,
    },
    body: data ? (isImage ? data : JSON.stringify(data)) : undefined,
  });
  if (!response.ok) {
    if (response.status === 423 && !quiet) window.dispatchEvent(new Event('huemory:journal-locked'));
    if (response.status === 401 && !quiet && path !== '/login') window.dispatchEvent(new Event('huemory:session-expired'));
    const error = await response.json().catch(() => ({}));
    const detail = typeof error.detail === 'string' ? error.detail : error.detail?.[0]?.msg;
    throw new ApiError(detail || 'The request could not be completed. Try again.', response.status);
  }
  if (response.status === 204) return;
  if (response.headers.get('content-type')?.startsWith('image/')) return response.blob();
  const value = await response.json();
  return paginated ? { items: value, next: response.headers.get('X-Next-Offset') } : value;
}

export function encodeImage(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('The cropped photo could not be read.'));
    reader.readAsDataURL(blob);
  });
}

export function cropImage(image, box) {
  const x = Math.floor(image.naturalWidth * box.left / 100);
  const y = Math.floor(image.naturalHeight * box.top / 100);
  const width = Math.max(1, Math.round(image.naturalWidth * box.right / 100) - x);
  const height = Math.max(1, Math.round(image.naturalHeight * box.bottom / 100) - y);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.drawImage(image, x, y, width, height, 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('The photo could not be cropped.')), 'image/png',
  ));
}
