import { PrismaClient } from "@prisma/client";

/**
 * @fileoverview PrismaClient singleton with proper cleanup.
 * Ensures only one instance is created and provides graceful shutdown.
 * @module lib/prisma
 */

/** @type {PrismaClient|null} */
let prismaInstance = null;

/** @type {Promise<void>|null} */
let disconnectPromise = null;

/**
 * Get or create PrismaClient instance
 * @returns {PrismaClient} Singleton PrismaClient instance
 */
export function getPrisma() {
  if (!prismaInstance) {
    prismaInstance = new PrismaClient({
      log: ['error', 'warn'],
    });
  }
  return prismaInstance;
}

/**
 * Gracefully shutdown Prisma connection
 * @returns {Promise<void>}
 */
export function disconnectPrisma() {
  if (disconnectPromise) return disconnectPromise;
  if (!prismaInstance) return Promise.resolve();

  const instance = prismaInstance;
  disconnectPromise = (async () => {
    try {
      await instance.$disconnect();
    } finally {
      if (prismaInstance === instance) prismaInstance = null;
      disconnectPromise = null;
    }
  })();

  return disconnectPromise;
}

/**
 * Connect to database (lazy connection)
 * @returns {Promise<void>}
 */
export async function connectPrisma() {
  const prisma = getPrisma();
  await prisma.$connect();
}
