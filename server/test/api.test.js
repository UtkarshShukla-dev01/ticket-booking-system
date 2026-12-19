'use strict';

/**
 * API tests with a stubbed repository: no live database needed.
 * The stub returns fixed data shaped exactly like the real
 * repository's output, so these tests cover routing, validation,
 * response shapes and error handling.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { createApp } = require('../src/app');

const sampleShow = {
  id: 1,
  startsAt: '2026-12-21T10:00:00.000Z',
  basePriceCents: 25000,
  movie: { id: 1, title: 'The Last Metro', durationMinutes: 118 },
  screen: { id: 1, name: 'Screen 1' },
};

const stubRepository = {
  async listMovies() {
    return [
      { id: 1, title: 'The Last Metro', durationMinutes: 118 },
      { id: 2, title: 'Monsoon Letters', durationMinutes: 132 },
    ];
  },
  async listUpcomingShows({ movieId, limit }) {
    stubRepository.lastShowsQuery = { movieId, limit };
    return [sampleShow];
  },
  async getShowById(showId) {
    return showId === 1 ? sampleShow : null;
  },
  async getShowSeats(showId) {
    if (showId !== 1) return null;
    return [
      { id: 41, row: 'E', number: 4, type: 'standard', status: 'available' },
      { id: 42, row: 'E', number: 5, type: 'standard', status: 'booked' },
      { id: 43, row: 'E', number: 6, type: 'standard', status: 'booked' },
    ];
  },
};

let server;
let baseUrl;

before(async () => {
  const app = createApp({ repository: stubRepository });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function getJson(path) {
  const res = await fetch(`${baseUrl}${path}`);
  return { status: res.status, body: await res.json() };
}

test('GET /health returns ok', async () => {
  const { status, body } = await getJson('/health');
  assert.equal(status, 200);
  assert.deepEqual(body, { data: { status: 'ok' } });
});

test('GET /api/movies returns the movie list with a count', async () => {
  const { status, body } = await getJson('/api/movies');
  assert.equal(status, 200);
  assert.equal(body.meta.count, 2);
  assert.equal(body.data[0].title, 'The Last Metro');
});

test('GET /api/shows passes validated movieId and limit to the repository', async () => {
  const { status, body } = await getJson('/api/shows?movieId=1&limit=10');
  assert.equal(status, 200);
  assert.equal(body.data[0].movie.title, 'The Last Metro');
  assert.deepEqual(stubRepository.lastShowsQuery, { movieId: 1, limit: 10 });
});

test('GET /api/shows rejects a non-numeric movieId with 400', async () => {
  const { status, body } = await getJson('/api/shows?movieId=abc');
  assert.equal(status, 400);
  assert.match(body.error.message, /movieId must be a positive integer/);
});

test('GET /api/shows caps an oversized limit at 100', async () => {
  await getJson('/api/shows?limit=5000');
  assert.equal(stubRepository.lastShowsQuery.limit, 100);
});

test('GET /api/shows/:id returns one show', async () => {
  const { status, body } = await getJson('/api/shows/1');
  assert.equal(status, 200);
  assert.equal(body.data.screen.name, 'Screen 1');
});

test('GET /api/shows/:id returns 404 for a missing show', async () => {
  const { status, body } = await getJson('/api/shows/999');
  assert.equal(status, 404);
  assert.match(body.error.message, /Show 999 not found/);
});

test('GET /api/shows/:id rejects an invalid id with 400', async () => {
  const { status } = await getJson('/api/shows/0');
  assert.equal(status, 400);
});

test('GET /api/shows/:id/seats returns the seat map with a summary', async () => {
  const { status, body } = await getJson('/api/shows/1/seats');
  assert.equal(status, 200);
  assert.equal(body.data.showId, 1);
  assert.deepEqual(body.data.summary, { total: 3, available: 1, booked: 2 });
});

test('GET /api/shows/:id/seats returns 404 for a missing show', async () => {
  const { status } = await getJson('/api/shows/999/seats');
  assert.equal(status, 404);
});

test('unknown routes return a JSON 404', async () => {
  const { status, body } = await getJson('/api/nope');
  assert.equal(status, 404);
  assert.match(body.error.message, /Route not found/);
});

test('repository failures become a generic 500 without leaking internals', async () => {
  const failingApp = createApp({
    repository: {
      async listMovies() {
        throw new Error('connection to database failed: password=hunter2');
      },
    },
  });
  const failingServer = await new Promise((resolve) => {
    const s = failingApp.listen(0, () => resolve(s));
  });
  try {
    const res = await fetch(
      `http://127.0.0.1:${failingServer.address().port}/api/movies`
    );
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.equal(body.error.message, 'Internal server error');
    assert.doesNotMatch(JSON.stringify(body), /hunter2/);
  } finally {
    await new Promise((resolve) => failingServer.close(resolve));
  }
});
