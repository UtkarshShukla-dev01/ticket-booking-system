// Single place that talks to the backend API.
//
// Every server response is either { data: ... } on success or
// { error: { message } } on failure. This module unwraps that shape,
// attaches the JWT when we have one, and throws an ApiError with a
// readable message + HTTP status so pages can react (e.g. 409 seat
// taken, 410 hold expired, 401 login required).

// Normalize the configured API base URL so a trailing slash in
// VITE_API_BASE_URL (easy to add when copying from a dashboard) does
// not produce double-slash paths like "//api/movies", which the API
// rejects as an unknown route.
export function normalizeBaseUrl(value) {
  const trimmed = (value || '').trim();
  return (trimmed || 'http://localhost:4000').replace(/\/+$/, '');
}

// Join base + path with exactly one slash, whatever either side has.
export function buildApiUrl(baseUrl, path) {
  const base = normalizeBaseUrl(baseUrl);
  const suffix = `/${String(path || '').replace(/^\/+/, '')}`;
  return `${base}${suffix}`;
}

const BASE_URL = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL);

export const TOKEN_KEY = 'cinebook_token';
export const USER_KEY = 'cinebook_user';

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';

  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(buildApiUrl(BASE_URL, path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(
      'Could not reach the server. Is the API running on ' + BASE_URL + '?',
      0
    );
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON response (should not happen with our API).
  }

  if (!response.ok) {
    const message =
      payload?.error?.message || `Request failed (${response.status})`;
    throw new ApiError(message, response.status, payload?.error?.code);
  }

  return payload.data;
}

export const api = {
  // Catalogue (public)
  getMovies: () => request('/api/movies'),
  getShows: (movieId) =>
    request(movieId ? `/api/shows?movieId=${movieId}` : '/api/shows'),
  getShow: (showId) => request(`/api/shows/${showId}`),
  getSeatMap: (showId) => request(`/api/shows/${showId}/seats`),

  // Auth
  register: (name, email, password) =>
    request('/api/auth/register', {
      method: 'POST',
      body: { name, email, password },
    }),
  login: (email, password) =>
    request('/api/auth/login', { method: 'POST', body: { email, password } }),
  me: () => request('/api/auth/me'),

  // Bookings (protected — token attached automatically)
  createBooking: (showId, seatIds) =>
    request('/api/bookings', { method: 'POST', body: { showId, seatIds } }),
  getBookings: () => request('/api/bookings'),
  getBooking: (bookingId) => request(`/api/bookings/${bookingId}`),
  confirmBooking: (bookingId) =>
    request(`/api/bookings/${bookingId}/confirm`, { method: 'POST' }),

  // Payments (Phase 5). The server decides the provider: Razorpay
  // when its keys are configured, otherwise the mock gateway.
  // The amount always comes from the booking on the server.
  createPaymentOrder: (bookingId) =>
    request(`/api/bookings/${bookingId}/payment/order`, { method: 'POST' }),
  payMock: (bookingId, payment) =>
    request(`/api/bookings/${bookingId}/payment/mock/pay`, {
      method: 'POST',
      body: payment,
    }),
  verifyPayment: (bookingId, razorpayResponse) =>
    request(`/api/bookings/${bookingId}/payment/verify`, {
      method: 'POST',
      body: razorpayResponse,
    }),
  cancelBooking: (bookingId) =>
    request(`/api/bookings/${bookingId}/cancel`, { method: 'POST' }),
};
