// Single place that talks to the backend API.
//
// Every server response is either { data: ... } on success or
// { error: { message } } on failure. This module unwraps that shape,
// attaches the JWT when we have one, and throws an ApiError with a
// readable message + HTTP status so pages can react (e.g. 409 seat
// taken, 410 hold expired, 401 login required).

const BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000';

export const TOKEN_KEY = 'cinebook_token';
export const USER_KEY = 'cinebook_user';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';

  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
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
    throw new ApiError(message, response.status);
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
  cancelBooking: (bookingId) =>
    request(`/api/bookings/${bookingId}/cancel`, { method: 'POST' }),
};
