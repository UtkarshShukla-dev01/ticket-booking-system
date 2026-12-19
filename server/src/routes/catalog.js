'use strict';

const express = require('express');
const { HttpError } = require('../utils/httpError');
const { parsePositiveInteger, parseLimit } = require('../utils/validation');
const { summarizeSeats } = require('../utils/seats');
const { asyncHandler } = require('../middleware/errorHandler');

/**
 * Public catalogue routes (Phase 1, read-only):
 *   GET /api/movies
 *   GET /api/shows?movieId=&limit=
 *   GET /api/shows/:id
 *   GET /api/shows/:id/seats
 *
 * The repository is injected so tests can pass a stub and run
 * without a live database.
 */
function createCatalogRouter(repository) {
  const router = express.Router();

  router.get(
    '/movies',
    asyncHandler(async (req, res) => {
      const movies = await repository.listMovies();
      res.json({ data: movies, meta: { count: movies.length } });
    })
  );

  router.get(
    '/shows',
    asyncHandler(async (req, res) => {
      const movieId =
        req.query.movieId === undefined
          ? null
          : parsePositiveInteger(req.query.movieId, 'movieId');
      const limit = parseLimit(req.query.limit);

      const shows = await repository.listUpcomingShows({ movieId, limit });
      res.json({ data: shows, meta: { count: shows.length } });
    })
  );

  router.get(
    '/shows/:id',
    asyncHandler(async (req, res) => {
      const showId = parsePositiveInteger(req.params.id, 'id');
      const show = await repository.getShowById(showId);
      if (!show) throw new HttpError(404, `Show ${showId} not found`);
      res.json({ data: show });
    })
  );

  router.get(
    '/shows/:id/seats',
    asyncHandler(async (req, res) => {
      const showId = parsePositiveInteger(req.params.id, 'id');
      const seats = await repository.getShowSeats(showId);
      if (!seats) throw new HttpError(404, `Show ${showId} not found`);
      res.json({
        data: { showId, seats, summary: summarizeSeats(seats) },
      });
    })
  );

  return router;
}

module.exports = { createCatalogRouter };
