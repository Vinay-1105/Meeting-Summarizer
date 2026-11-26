const rawApiUrl = import.meta.env?.VITE_API_URL;
export const API_BASE_URL = (rawApiUrl !== undefined ? rawApiUrl : 'http://localhost:5000').replace(/\/+$/, '');

export const API_ENDPOINTS = {
  upload: `${API_BASE_URL}/api/upload`,
  transcribe: `${API_BASE_URL}/api/transcribe`,
  summarize: `${API_BASE_URL}/api/summarize`,
  meetings: `${API_BASE_URL}/api/meetings`,
  meetingsList: ({ page = 1, per_page } = {}) => {
    const query = new URLSearchParams();
    if (page && Number(page) > 1) {
      query.set('page', String(page));
    }
    if (per_page) {
      query.set('per_page', String(per_page));
    }
    const qs = query.toString();
    return qs ? `${API_BASE_URL}/api/meetings?${qs}` : `${API_BASE_URL}/api/meetings`;
  },
  meetingById: (id) => `${API_BASE_URL}/api/meetings/${id}`,
  meetingAudio: (id) => `${API_BASE_URL}/api/meetings/${id}/audio`,
  meetingActionItems: (meetingId) => `${API_BASE_URL}/api/meetings/${meetingId}/action-items`,
  actionItemById: (meetingId, itemId) => `${API_BASE_URL}/api/meetings/${meetingId}/action-items/${itemId}`,
  exportPdf: (id, summaryType = 'executive') =>
    `${API_BASE_URL}/api/meetings/${id}/export/pdf?summary_type=${encodeURIComponent(summaryType)}`,
  exportDocx: (id, summaryType = 'executive') =>
    `${API_BASE_URL}/api/meetings/${id}/export/docx?summary_type=${encodeURIComponent(summaryType)}`,
  exportCsv: (id) => `${API_BASE_URL}/api/meetings/${id}/export/csv`,
  followUpEmail: (id) => `${API_BASE_URL}/api/meetings/${id}/follow-up-email`,
  analytics: `${API_BASE_URL}/api/analytics`,
  globalActionItems: (params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '' && value !== 'all') {
        query.set(key, String(value));
      }
    });
    const qs = query.toString();
    return qs ? `${API_BASE_URL}/api/action-items?${qs}` : `${API_BASE_URL}/api/action-items`;
  },
};
