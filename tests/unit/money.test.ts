import { describe, expect, test } from 'bun:test';
import { formatMinor, parseMinor, positiveMinor, nonNegativeMinor, ValidationError } from '@lab/shared';

describe('minor-unit money helpers', () => {
  test('parses strings exactly', () => {
    expect(parseMinor('123456789012345678')).toBe(123456789012345678n);
    expect(parseMinor('-5')).toBe(-5n);
  });

  test('rejects decimal and unsafe number input', () => {
    expect(() => parseMinor('1.5')).toThrow(ValidationError);
    expect(() => parseMinor(Number.MAX_SAFE_INTEGER + 1)).toThrow(ValidationError);
  });

  test('enforces sign rules', () => {
    expect(positiveMinor('1')).toBe(1n);
    expect(() => positiveMinor('0')).toThrow(ValidationError);
    expect(nonNegativeMinor('0')).toBe(0n);
    expect(() => nonNegativeMinor('-1')).toThrow(ValidationError);
  });

  test('formats without precision loss', () => {
    expect(formatMinor(9007199254740993n)).toBe('9007199254740993');
  });
});
