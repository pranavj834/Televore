import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

// In development, Next.js hot reloading re-runs this module on every change.
// Stashing the client on globalThis lets us reuse one instance instead of
// opening a new connection pool each time.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient() {
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    // Without these limits, a page would wait forever for a stuck database.
    connectionTimeoutMillis: 5_000,
    // Opening a connection can take a second. The usual 10 seconds are over as soon as
    // someone stops to read, and then the next page would have to wait for new ones.
    idleTimeoutMillis: 10 * 60_000,
    statement_timeout: 8_000, // PostgreSQL stops the query
    query_timeout: 9_000, // we stop waiting, if PostgreSQL doesn't answer at all
  });
  return new PrismaClient({
    adapter,
    // How long a transaction waits for a free connection. The usual 2 seconds
    // is too short when many people sign in at once.
    transactionOptions: { maxWait: 5_000 },
  });
}

const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export default prisma;
