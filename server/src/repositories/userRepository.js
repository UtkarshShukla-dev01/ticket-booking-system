'use strict';

/**
 * All SQL for users lives here (same pattern as catalogRepository).
 * Parameterized queries only ($1, $2, ...) — never string-concatenated.
 *
 * Two shapes leave this layer:
 *  - public user: { id, name, email, role } — safe to send to clients
 *  - auth record: public fields + passwordHash — internal only,
 *    used to verify a login password, never sent in a response.
 */

function mapPublicUser(row) {
  return {
    id: Number(row.id),
    name: row.name,
    email: row.email,
    role: row.role,
  };
}

function createUserRepository(pool) {
  return {
    /**
     * Insert a new customer. The email column is UNIQUE, so registering
     * the same email twice makes PostgreSQL raise error code 23505
     * (unique_violation) — the route turns that into a 409. Checking
     * in the database (not just "SELECT then INSERT" in app code) is
     * what makes this safe when two registrations race.
     */
    async createUser({ name, email, passwordHash }) {
      const { rows } = await pool.query(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ($1, $2, $3, 'customer')
         RETURNING id, name, email, role`,
        [name, email, passwordHash]
      );
      return mapPublicUser(rows[0]);
    },

    /** Internal: includes passwordHash for login verification. */
    async findAuthRecordByEmail(email) {
      const { rows } = await pool.query(
        `SELECT id, name, email, role, password_hash
           FROM users
          WHERE email = $1`,
        [email]
      );
      if (!rows.length) return null;
      return { ...mapPublicUser(rows[0]), passwordHash: rows[0].password_hash };
    },

    async findPublicUserById(id) {
      const { rows } = await pool.query(
        `SELECT id, name, email, role FROM users WHERE id = $1`,
        [id]
      );
      return rows.length ? mapPublicUser(rows[0]) : null;
    },
  };
}

module.exports = { createUserRepository, mapPublicUser };
