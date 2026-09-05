import { describe, expect, it } from 'vitest';
import { postgresConfig, toTimestamp, fromTimestamp } from '../web/server/src/db/postgres.js';

describe('PostgreSQL configuration boundary', () => {
  const base = { DATABASE_URL: 'postgresql://test:secret@127.0.0.1:55432/account_manager_test' };
  it('uses conservative pooling and verified TLS by default', () => {
    expect(postgresConfig(base)).toMatchObject({ max: 5, ssl: { rejectUnauthorized: true } });
  });
  it('permits explicit local non-TLS', () => {
    expect(postgresConfig({ ...base, DATABASE_SSL: 'false' }).ssl).toBe(false);
  });
  it('rejects non-TLS production', () => {
    expect(() => postgresConfig({ ...base, NODE_ENV: 'production', DATABASE_SSL: 'false' })).toThrow('verified TLS');
  });
  it('rejects URL TLS overrides', () => {
    expect(() => postgresConfig({ DATABASE_URL: base.DATABASE_URL + '?sslmode=no-verify' })).toThrow('URL parameters');
  });
  it.each(['0', '21', '1.5', 'NaN'])('rejects invalid pool size %s', value => {
    expect(() => postgresConfig({ ...base, DATABASE_POOL_MAX: value })).toThrow('DATABASE_POOL_MAX');
  });
  it.each(['', 'platform.db', 'https://example.com'])('rejects invalid URL without leaking it', value => {
    expect(() => postgresConfig({ DATABASE_URL: value })).toThrow(/DATABASE_URL/);
  });
  it('preserves epoch zero, milliseconds and null', () => {
    for (const value of [null, 0, 1788541234567]) expect(fromTimestamp(toTimestamp(value))).toBe(value);
  });
  it('rejects invalid timestamp values', () => {
    expect(() => toTimestamp(NaN)).toThrow('Invalid timestamp');
    expect(() => fromTimestamp(new Date(NaN))).toThrow('Invalid database timestamp');
  });
});
