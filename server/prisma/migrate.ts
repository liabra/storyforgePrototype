/**
 * Applique les migrations en attente. Ne réinitialise JAMAIS la base.
 *
 * Premier passage sur une base créée avec `db push` : les tables existent mais
 * Prisma n'a pas d'historique. On déclare alors 0_init comme déjà appliquée.
 */
import "dotenv/config";
import { execFileSync } from "child_process";
import { Client } from "pg";

export type PrismaRunner = (args: string[]) => void;

export async function migrate(databaseUrl: string | undefined, runPrisma: PrismaRunner): Promise<void> {
  if (!databaseUrl) throw new Error("DATABASE_URL manquante");

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  let needsBaseline: boolean;
  try {
    const { rows } = await client.query(
      `SELECT to_regclass('public."Story"') IS NOT NULL AS has_tables,
              to_regclass('public."_prisma_migrations"') IS NOT NULL AS has_history`
    );
    needsBaseline = rows[0].has_tables && !rows[0].has_history;
  } finally {
    await client.end();
  }

  if (needsBaseline) {
    console.log("[migrate] base existante sans historique : 0_init déclarée comme appliquée");
    runPrisma(["migrate", "resolve", "--applied", "0_init"]);
  }
  runPrisma(["migrate", "deploy"]);
}

if (require.main === module) {
  migrate(process.env.DATABASE_URL, (args) => execFileSync("npx", ["prisma", ...args], { stdio: "inherit" })).catch(
    (err) => {
      console.error("[migrate] échec :", err instanceof Error ? err.message : err);
      process.exit(1);
    }
  );
}
