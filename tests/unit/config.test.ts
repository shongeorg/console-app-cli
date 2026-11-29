import { describe, expect, test } from 'bun:test';
import { assertLocalUrl, dockerTarget, isLocalUrl } from '@lab/config';

describe('local target validation', () => {
  test('allows only local development hosts', () => {
    expect(isLocalUrl('http://127.0.0.1:3000')).toBe(true);
    expect(isLocalUrl('http://localhost:3000')).toBe(true);
    expect(isLocalUrl('http://host.docker.internal:3000')).toBe(true);
    expect(isLocalUrl('https://api.example.com')).toBe(false);
    expect(isLocalUrl('postgres://127.0.0.1:5432')).toBe(false);
  });

  test('maps host loopback to the docker host gateway', () => {
    expect(dockerTarget('http://127.0.0.1:3000/')).toBe('http://host.docker.internal:3000');
    expect(dockerTarget('http://localhost:3000')).toBe('http://host.docker.internal:3000');
  });

  test('rejects arbitrary targets with a clear error', () => {
    expect(() => assertLocalUrl('http://production.example.com')).toThrow(/local development URL/);
  });
});
