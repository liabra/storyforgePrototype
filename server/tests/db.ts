/** Vrai Postgres en mémoire, construit avec les migrations du projet. */
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "../src/generated/prisma/client";

const MIGRATIONS = join(__dirname, "../prisma/migrations");

export async function createTestDb(): Promise<PrismaClient> {
  const db = new PGlite();
  const dirs = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const dir of dirs) await db.exec(readFileSync(join(MIGRATIONS, dir, "migration.sql"), "utf8"));
  return new PrismaClient({ adapter: new PrismaPGlite(db) });
}
