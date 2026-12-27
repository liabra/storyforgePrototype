import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  contribution: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  character: { findMany: vi.fn() },
  scene: { findUniqueOrThrow: vi.fn() },
  story: { findUnique: vi.fn() },
  storyParticipant: { findMany: vi.fn(), findUnique: vi.fn() },
}));
vi.mock("../src/prisma/client", () => ({ default: prisma }));

import * as contributions from "../src/services/contribution.service";
import { getCharactersByStory } from "../src/services/character.service";
import { getSceneWithContributions } from "../src/services/scene.service";
import { list } from "../src/controllers/participant.controller";

describe("les emails ne sortent pas des requêtes lisibles publiquement", () => {
  it.each([
    ["contributions", () => contributions.getContributionsByScene("s"), prisma.contribution.findMany],
    ["création (diffusée par socket)", () => contributions.createContribution("s", { content: "x" }), prisma.contribution.create],
    ["modification (diffusée par socket)", () => contributions.updateContribution("c", "x"), prisma.contribution.update],
    ["personnages", () => getCharactersByStory("st"), prisma.character.findMany],
    ["scène complète", () => getSceneWithContributions("s"), prisma.scene.findUniqueOrThrow],
  ])("%s", (_label, run, query) => {
    run();
    expect(query).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(query.mock.calls[0])).not.toContain("email");
  });
});

describe("liste des participants", () => {
  const run = async (userId: string) => {
    const res: any = { status: vi.fn(() => res), json: vi.fn() };
    await list({ params: { storyId: "st" }, user: { id: userId } } as any, res);
    return res;
  };
  beforeEach(() => {
    prisma.story.findUnique.mockResolvedValue({ visibility: "PRIVATE" });
    prisma.storyParticipant.findMany.mockResolvedValue([{ role: "OWNER", user: { id: "o", email: "o@exemple.fr" } }]);
    prisma.storyParticipant.findUnique.mockImplementation(async ({ where }: any) =>
      ({ o: { id: "1", role: "OWNER" }, e: { id: "2", role: "EDITOR" } } as any)[where.storyId_userId.userId] ?? null);
  });

  it("refuse un non-participant d'une histoire privée", async () => {
    const res = await run("intrus");
    expect(res.status).toHaveBeenCalledWith(403);
    expect(prisma.storyParticipant.findMany).not.toHaveBeenCalled();
  });
  it("retourne 404 si l'histoire n'existe pas", async () => {
    prisma.story.findUnique.mockResolvedValue(null);
    expect((await run("o")).status).toHaveBeenCalledWith(404);
  });
  it("masque les emails pour un éditeur", async () => {
    expect((await run("e")).json.mock.calls[0][0][0].user.email).toBeNull();
  });
  it("montre les emails au propriétaire", async () => {
    expect((await run("o")).json.mock.calls[0][0][0].user.email).toBe("o@exemple.fr");
  });
});
