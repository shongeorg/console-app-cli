import { Prisma } from '@prisma/client';

/**
 * @fileoverview Small helpers for Prisma request errors
 * @module utils/prismaErrors
 */

/**
 * Check whether an error is a known Prisma request error with the given code.
 *
 * @param {*} error - Caught error
 * @param {string} code - Prisma error code (for example `P2025`)
 * @returns {boolean} True when the code matches
 */
export function isPrismaCode(error, code) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
  );
}
