import { dbTransaction } from "@/lib/db";

type Query = (
  text: string,
  params?: unknown[],
) => Promise<{ rows: Record<string, unknown>[] }>;

/**
 * Runs `claim` (a check-then-insert) inside one transaction that holds a lock
 * on `key`, so two cron runs at the same moment (Vercel can deliver a cron
 * twice) cannot both claim the same work. The lock ends with the transaction,
 * so keep `claim` to quick queries: never send email inside it. [HSLD-13-ST74]
 */
export async function withCronLock<T>(key: string, claim: (q: Query) => Promise<T>): Promise<T> {
  return (await dbTransaction<unknown>(0, "system", async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
    return claim((text, params) => client.query(text, params) as ReturnType<Query>);
  })) as T;
}
