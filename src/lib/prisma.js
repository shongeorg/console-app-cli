import { PrismaClient } from "@prisma/client";

/**
 * @fileoverview PrismaClient singleton with proper cleanup.
 * Ensures only one instance is created and provides graceful shutdown.
 * @module lib/prisma
 */

/** @type {PrismaClient|null} */
let prismaInstance = null;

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
export async function disconnectPrisma() {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
}

/**
 * Connect to database (lazy connection)
 * @returns {Promise<void>}
 */
export async function connectPrisma() {
  const prisma = getPrisma();
  await prisma.$connect();
}

/**
 * List of process events that trigger cleanup
 * @type {string[]}
 */
const cleanupHandlers = ['exit', 'SIGINT', 'SIGTERM', 'uncaughtException'];

// Handle process exit events for cleanup
cleanupHandlers.forEach((event) => {
  process.on(event, async () => {
    await disconnectPrisma();
  });
});
