'use strict';

/**
 * Auth API tests with an in-memory stub user repository.
 * The stub mimics the real repository's contract, including
 * throwing a 23505-coded error on duplicate email like PostgreSQL.
 * bcryptRounds is lowered to 4 here so tests stay fast; production
 * uses 12.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const { createApp } = require('../src/app');
const { requireRole } = require('../src/middleware/auth');

const TEST_SECRET = 'test-secret-that-is-at-least-32-characters-long';

function createStubUserRepository() {
  const usersByEmail = new Map();
  let nextId = 1;
  return {
    async createUser({ name, email, passwordHash }) {
      if (usersByEmail.has(email)) {
        const err = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        throw err;
      }
      const user = { id: nextId++, name, email, role: 'customer', passwordHash };
      usersByEmail.set(email, user);
      const { passwordHash: _hash, ...publicUser } = user;
      return publicUser;
    },
    async findAuthRecordByEmail(email) {
      return usersByEmail.get(email) || null;
    },
    async findPublicUserById(id) {
      for (const user of usersByEmail.values()) {
        if (user.id === id) {
          const { passwordHash: _hash, ...publicUser } = user;
          return publicUser;
        }
      }
      return null;
    },
  };
}

const stubCatalogRepository = {
  async listMovies() { return []; },
  async listUpcomingShows() { return []; },
  async getShowById() { return null; },
  async getShowSeats() { return null; },
};

let server;
let baseUrl;
let registeredToken;

before(async () => {
  const app = createApp({
    repository: stubCatalogRepository,
    userRepository: createStubUserRepository(),
    jwtSecret: TEST_SECRET,
    bcryptRounds: 4,
  });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function postJson(path, body, headers = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function getJson(path, headers = {}) {
  const res = await fetch(`${baseUrl}${path}`, { headers });
  return { status: res.status, body: await res.json() };
}

test('POST /api/auth/register creates a user and returns a token, never the password', async () => {
  const { status, body } = await postJson('/api/auth/register', {
    name: '  Utkarsh Shukla ',
    email: ' Utkarsh@Example.com ',
    password: 'secret-password',
  });
  assert.equal(status, 201);
  assert.equal(body.data.user.name, 'Utkarsh Shukla');
  assert.equal(body.data.user.email, 'utkarsh@example.com'); // normalized
  assert.equal(body.data.user.role, 'customer');
  assert.equal(body.data.user.password, undefined);
  assert.equal(body.data.user.passwordHash, undefined);
  assert.equal(typeof body.data.token, 'string');
  registeredToken = body.data.token;
});

test('POST /api/auth/register rejects invalid input with 400', async () => {
  const cases = [
    { name: 'A', email: 'a@example.com', password: 'secret-password' },
    { name: 'Valid Name', email: 'not-an-email', password: 'secret-password' },
    { name: 'Valid Name', email: 'a@example.com', password: 'short' },
    {},
  ];
  for (const body of cases) {
    const res = await postJson('/api/auth/register', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof res.body.error.message, 'string');
  }
});

test('POST /api/auth/register with a duplicate email returns 409', async () => {
  const { status, body } = await postJson('/api/auth/register', {
    name: 'Someone Else',
    email: 'utkarsh@example.com',
    password: 'another-password',
  });
  assert.equal(status, 409);
  assert.match(body.error.message, /already exists/);
});

test('POST /api/auth/login succeeds with correct credentials', async () => {
  const { status, body } = await postJson('/api/auth/login', {
    email: 'UTKARSH@example.com',
    password: 'secret-password',
  });
  assert.equal(status, 200);
  assert.equal(body.data.user.email, 'utkarsh@example.com');
  assert.equal(typeof body.data.token, 'string');
});

test('POST /api/auth/login gives the same generic 401 for wrong password and unknown email', async () => {
  const wrongPassword = await postJson('/api/auth/login', {
    email: 'utkarsh@example.com',
    password: 'wrong-password',
  });
  const unknownEmail = await postJson('/api/auth/login', {
    email: 'nobody@example.com',
    password: 'secret-password',
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  assert.equal(wrongPassword.body.error.message, 'Invalid email or password');
  assert.equal(unknownEmail.body.error.message, wrongPassword.body.error.message);
});

test('GET /api/auth/me returns the current user with a valid token', async () => {
  const { status, body } = await getJson('/api/auth/me', {
    authorization: `Bearer ${registeredToken}`,
  });
  assert.equal(status, 200);
  assert.equal(body.data.user.email, 'utkarsh@example.com');
  assert.equal(body.data.user.passwordHash, undefined);
});

test('GET /api/auth/me without a token returns 401', async () => {
  const { status } = await getJson('/api/auth/me');
  assert.equal(status, 401);
});

test('GET /api/auth/me with a tampered token returns 401', async () => {
  const tampered = registeredToken.slice(0, -2) +
    (registeredToken.endsWith('aa') ? 'bb' : 'aa');
  const { status } = await getJson('/api/auth/me', {
    authorization: `Bearer ${tampered}`,
  });
  assert.equal(status, 401);
});

test('GET /api/auth/me with an expired token returns 401', async () => {
  const expired = jwt.sign({ role: 'customer' }, TEST_SECRET, {
    subject: '1',
    expiresIn: -10, // already expired
  });
  const { status } = await getJson('/api/auth/me', {
    authorization: `Bearer ${expired}`,
  });
  assert.equal(status, 401);
});

test('requireRole blocks non-admin users with 403 and allows admins', async () => {
  const guard = requireRole('admin');

  const customerError = await new Promise((resolve) => {
    guard({ user: { id: 1, role: 'customer' } }, {}, resolve);
  });
  assert.equal(customerError.status, 403);

  const adminError = await new Promise((resolve) => {
    guard({ user: { id: 2, role: 'admin' } }, {}, resolve);
  });
  assert.equal(adminError, undefined); // next() with no error
});
