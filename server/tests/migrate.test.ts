import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("pg", () => ({ Client: class { connect = vi.fn(); end = vi.fn(); query = query; } }));

import { migrate } from "../prisma/migrate";

const DEPLOY = ["migrate", "deploy"];
const BASELINE = ["migrate", "resolve", "--applied", "0_init"];

describe("migrate", () => {
  beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); });

  it.each([
    ["base existante sans historique", true, false, [BASELINE, DEPLOY]],
    ["base déjà suivie", true, true, [DEPLOY]],
    ["base vide", false, false, [DEPLOY]],
  ])("%s", async (_label, has_tables, has_history, expected) => {
    query.mockResolvedValue({ rows: [{ has_tables, has_history }] });
    const run = vi.fn();
    await migrate("postgres://test", run);
    expect(run.mock.calls.map(([args]) => args)).toEqual(expected);
  });

  it("s'arrête si la référence échoue, sans déployer", async () => {
    query.mockResolvedValue({ rows: [{ has_tables: true, has_history: false }] });
    const run = vi.fn(() => { throw new Error("échec"); });
    await expect(migrate("postgres://test", run)).rejects.toThrow("échec");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("refuse de tourner sans DATABASE_URL", async () => {
    await expect(migrate(undefined, vi.fn())).rejects.toThrow("DATABASE_URL");
  });
});
