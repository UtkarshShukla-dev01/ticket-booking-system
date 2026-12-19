import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { formatDateTime, formatPrice } from '../utils/format.js';

export default function ShowsPage() {
  const { movieId } = useParams();
  const [movie, setMovie] = useState(null);
  const [shows, setShows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    // There is no GET /api/movies/:id, so find the movie in the list.
    Promise.all([api.getMovies(), api.getShows(movieId)])
      .then(([movies, movieShows]) => {
        setMovie(movies.find((m) => m.id === Number(movieId)) || null);
        setShows(movieShows);
      })
      .catch((err) => setError(err.message));
  }, [movieId]);

  return (
    <main className="page">
      <p>
        <Link to="/">← All movies</Link>
      </p>
      <h1>{movie ? movie.title : 'Showtimes'}</h1>
      {movie && (
        <p className="muted">
          {movie.genre} · {movie.language} · {movie.durationMinutes} min
        </p>
      )}

      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {!shows && !error && <p className="muted">Loading showtimes…</p>}
      {shows && shows.length === 0 && (
        <p className="muted">No upcoming shows for this movie.</p>
      )}

      <div className="show-list">
        {shows?.map((show) => (
          <article className="show-card" key={show.id}>
            <div>
              <p className="show-time">{formatDateTime(show.startsAt)}</p>
              <p className="muted">
                {show.screen.name} · from {formatPrice(show.basePriceCents)}
              </p>
            </div>
            <Link
              to={`/shows/${show.id}/seats`}
              className="btn btn-primary"
              aria-label={`Select seats for ${formatDateTime(show.startsAt)} show`}
            >
              Select seats
            </Link>
          </article>
        ))}
      </div>
    </main>
  );
}
