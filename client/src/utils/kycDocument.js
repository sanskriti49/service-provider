
import api from '../api/axiosInstance';

/** Fetch through the authenticated endpoint; the object URL is local to this browser. Revoke it when done. */
export async function loadKycDocument(providerId, side, signal) {
  const response = await api.get(`/api/providers/v1/${encodeURIComponent(providerId)}/kyc/documents/${side}`, { responseType: 'blob', signal });
  const type = String(response.headers['content-type'] || '').split(';')[0];
  const extensions = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  return { url: URL.createObjectURL(response.data), type, name: `verification-${side}.${extensions[type] || 'bin'}` };
}

export async function downloadKycDocument(providerId, side) {
  const { url, name } = await loadKycDocument(providerId, side);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
