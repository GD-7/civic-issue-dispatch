const API_BASE_URL = 'http://localhost:5000/api';

// Helper to prevent hanging network requests from leaving UI spinners stuck
const fetchWithTimeout = async (url, options = {}, timeoutMs = 8000) => {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return res;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Request timed out. Make sure the backend server and MongoDB are connected.');
    }
    if (err instanceof TypeError) {
      throw new Error('Cannot reach Fixpoint server (http://localhost:5000). Ensure backend is running.');
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }
};

// Helper to get stored auth token
export const getToken = () => localStorage.getItem('fixpoint_token');

// Helper to get stored user profile
export const getUser = () => {
  const user = localStorage.getItem('fixpoint_user');
  try {
    return user ? JSON.parse(user) : null;
  } catch {
    return null;
  }
};

// Save session
export const setSession = (token, user) => {
  localStorage.setItem('fixpoint_token', token);
  localStorage.setItem('fixpoint_user', JSON.stringify(user));
};

// Clear session
export const clearSession = () => {
  localStorage.removeItem('fixpoint_token');
  localStorage.removeItem('fixpoint_user');
};

// Cache to prevent repetitive geocoding requests
const geocodeCache = new Map();

// Reverse Geocoding helper (OpenStreetMap Nominatim)
export const fetchAddressFromCoords = async (lat, lng) => {
  if (!lat || !lng) return '';
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (geocodeCache.has(cacheKey)) {
    return geocodeCache.get(cacheKey);
  }

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      {
        headers: {
          'Accept-Language': 'en',
        },
      }
    );
    if (!res.ok) throw new Error('Geocoding request failed');
    const data = await res.json();
    
    // Construct a concise, clean human-readable address
    const a = data.address || {};
    const street = a.road || a.pedestrian || a.suburb || a.neighbourhood || '';
    const landmark = a.amenity || a.building || a.shop || '';
    const city = a.city || a.town || a.village || a.county || 'Guwahati';
    const state = a.state ? `, ${a.state}` : '';
    
    let formatted = '';
    if (landmark && street) {
      formatted = `${landmark}, ${street}, ${city}`;
    } else if (street) {
      formatted = `${street}, ${city}${state}`;
    } else if (data.display_name) {
      // Split display name to take first 3 segments
      formatted = data.display_name.split(',').slice(0, 3).join(', ').trim();
    } else {
      formatted = `Near ${city} (${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E)`;
    }

    geocodeCache.set(cacheKey, formatted);
    return formatted;
  } catch (err) {
    console.warn('Reverse geocoding fallback:', err.message);
    const fallback = `Coordinates: ${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`;
    geocodeCache.set(cacheKey, fallback);
    return fallback;
  }
};

// --- AUTH API ---
export const loginUser = async (email, password) => {
  const res = await fetchWithTimeout(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Login failed');
  setSession(data.token, data.user);
  return data;
};

export const registerUser = async (name, email, password, role = 'citizen') => {
  const res = await fetchWithTimeout(`${API_BASE_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password, role }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Registration failed');
  setSession(data.token, data.user);
  return data;
};

// --- IMAGE UPLOAD API (Cloudinary) ---
export const uploadImageToCloud = async (file) => {
  const token = getToken();
  if (!token) throw new Error('Please login to upload photos');

  const formData = new FormData();
  formData.append('image', file, file.name || 'evidence.jpg');

  const res = await fetchWithTimeout(
    `${API_BASE_URL}/upload`,
    {
      method: 'POST',
      headers: {
        'x-auth-token': token,
      },
      body: formData,
    },
    25000
  );

  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Image upload failed');
  return data.url; // Returns the secure Cloudinary image URL
};

// --- ISSUES API ---
export const fetchIssues = async () => {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/issues`, {}, 15000);
      const data = await res.json();
      if (res.status === 503 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      if (!res.ok) throw new Error(data.message || 'Failed to fetch issues');
      return data;
    } catch (err) {
      lastError = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
    }
  }
  throw lastError || new Error('Failed to fetch issues');
};

export const analyzeIssueDescription = async ({ description, category, urgency, lat, lng, imageHash = '' }) => {
  const res = await fetchWithTimeout(`${API_BASE_URL}/issues/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ description, category, urgency, lat, lng, imageHash }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to analyze description');
  return data;
};

// --- CLIP ZERO-SHOT COMPUTER VISION PHOTO ANALYSIS ---
export const analyzePhotoWithClip = async (imageBlob, imageHash = '') => {
  const formData = new FormData();
  formData.append('image', imageBlob, 'evidence.jpg');
  if (imageHash) formData.append('imageHash', imageHash);

  const res = await fetchWithTimeout(
    `${API_BASE_URL}/issues/analyze-photo`,
    {
      method: 'POST',
      body: formData,
    },
    25000
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'CLIP image verification failed');
  return data;
};

export const semanticSearchIssues = async (query) => {
  const res = await fetchWithTimeout(`${API_BASE_URL}/issues/search?q=${encodeURIComponent(query || '')}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Semantic search failed');
  return data;
};

export const submitIssue = async (issueData) => {
  const token = getToken();
  if (!token) throw new Error('You must be logged in to report an issue');

  const res = await fetchWithTimeout(`${API_BASE_URL}/issues`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-auth-token': token,
    },
    body: JSON.stringify(issueData),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to submit issue');
  return data;
};

export const updateIssueStatus = async (issueId, status) => {
  const token = getToken();
  if (!token) throw new Error('Please login to update issue status');

  const res = await fetchWithTimeout(`${API_BASE_URL}/issues/${issueId}/status`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'x-auth-token': token,
    },
    body: JSON.stringify({ status }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to update status');
  return data;
};

export const deleteIssue = async (issueId) => {
  const token = getToken();
  if (!token) throw new Error('Please login to delete a complaint');

  const res = await fetchWithTimeout(`${API_BASE_URL}/issues/${issueId}`, {
    method: 'DELETE',
    headers: {
      'x-auth-token': token,
    },
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Failed to delete complaint');
  return data;
};
