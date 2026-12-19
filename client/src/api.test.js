import { describe, expect, it } from 'vitest';
import { buildApiUrl, normalizeBaseUrl } from './api.js';

describe('normalizeBaseUrl', () => {
  it('keeps a base URL without a trailing slash unchanged', () => {
    expect(normalizeBaseUrl('https://api.example.com')).toBe(
      'https://api.example.com'
    );
  });

  it('strips one or more trailing slashes', () => {
    expect(normalizeBaseUrl('https://api.example.com/')).toBe(
      'https://api.example.com'
    );
    expect(normalizeBaseUrl('https://api.example.com///')).toBe(
      'https://api.example.com'
    );
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeBaseUrl('  https://api.example.com/  ')).toBe(
      'https://api.example.com'
    );
  });

  it('falls back to localhost when unset or blank', () => {
    expect(normalizeBaseUrl(undefined)).toBe('http://localhost:4000');
    expect(normalizeBaseUrl('')).toBe('http://localhost:4000');
    expect(normalizeBaseUrl('   ')).toBe('http://localhost:4000');
  });
});

describe('buildApiUrl', () => {
  it('joins base and path with exactly one slash', () => {
    expect(buildApiUrl('https://api.example.com', '/api/movies')).toBe(
      'https://api.example.com/api/movies'
    );
    // Regression: trailing slash in VITE_API_BASE_URL used to produce
    // "//api/movies", which the API answered with "Route not found".
    expect(buildApiUrl('https://api.example.com/', '/api/movies')).toBe(
      'https://api.example.com/api/movies'
    );
    expect(buildApiUrl('https://api.example.com/', 'api/movies')).toBe(
      'https://api.example.com/api/movies'
    );
    expect(buildApiUrl('https://api.example.com', '//api/movies')).toBe(
      'https://api.example.com/api/movies'
    );
  });

  it('keeps query strings intact', () => {
    expect(buildApiUrl('https://api.example.com/', '/api/shows?movieId=2')).toBe(
      'https://api.example.com/api/shows?movieId=2'
    );
  });
});
