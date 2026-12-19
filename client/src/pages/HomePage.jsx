import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';

export default function HomePage() {
  const [movies, setMovies] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .getMovies()
      .then(setMovies)
      .catch((err) => setError(err.message));
  }, []);

  return (
    <main className="page">
      <section className="hero">
        <h1>Now showing</h1>
        <p className="muted">
          Pick a movie, choose your seats, and confirm in minutes.
        </p>
      </section>

      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {!movies && !error && <p className="muted">Loading movies…</p>}
      {movies && movies.length === 0 && (
        <p className="muted">No movies are showing right now. Check back soon.</p>
      )}

      <div className="movie-grid">
        {movies?.map((movie) => (
          <article className="movie-card" key={movie.id}>
            {/* No poster images in the seed data — a styled initial
                keeps the card clean without external assets. */}
            <div className="movie-poster" aria-hidden="true">
              {movie.title.charAt(0)}
            </div>
            <h2>{movie.title}</h2>
            <p className="muted movie-meta">
              {movie.genre} · {movie.language} · {movie.durationMinutes} min
            </p>
            <p className="movie-desc">{movie.description}</p>
            <Link
              to={`/movies/${movie.id}/shows`}
              className="btn btn-primary"
              aria-label={`View showtimes for ${movie.title}`}
            >
              View showtimes
            </Link>
          </article>
        ))}
      </div>
    </main>
  );
}
