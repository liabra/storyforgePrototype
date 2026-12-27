import express from "express";
import { AddressInfo } from "net";
import { Server } from "http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => {
  const model = () => ({
    findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(),
    create: vi.fn(async ({ data }: any) => ({ id: "x", ...data })),
    update: vi.fn(async ({ data }: any) => ({ id: "x", ...data })),
  });
  return { scene: model(), story: model(), chapter: model(), character: model(), contribution: model(), storyParticipant: model() };
});
vi.mock("../src/prisma/client", () => ({ default: prisma }));
vi.mock("../src/services/world.service", () => ({ extractFragmentsFromStory: vi.fn(async () => {}), getWorldSeed: vi.fn(async () => null) }));

import * as scenes from "../src/controllers/scene.controller";
import * as stories from "../src/controllers/story.controller";
import * as chapters from "../src/controllers/chapter.controller";
import * as characters from "../src/controllers/character.controller";
import * as contributions from "../src/controllers/contribution.controller";
import { errorHandler } from "../src/middleware/errorHandler";

let server: Server;
const send = async (method: string, path: string, body: unknown) =>
  fetch(`http://localhost:${(server.address() as AddressInfo).port}${path}`, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.user = { id: "o", email: "o@exemple.fr" }; next(); });
  app.put("/scenes/:id", scenes.update);
  app.put("/scenes/:id/characters", scenes.updateCharacters);
  app.put("/stories/:id", stories.update);
  app.put("/chapters/:id", chapters.update);
  app.post("/stories/:storyId/characters", characters.create);
  app.post("/scenes/:sceneId/contributions", contributions.create);
  app.use(errorHandler);
  await new Promise<void>((r) => { server = app.listen(0, () => r()); });
});
afterAll(() => { server.close(); });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  prisma.scene.findUnique.mockResolvedValue({
    storyId: "mienne", status: "ACTIVE", mode: "FREE", story: { title: "t", status: "ACTIVE", isArchived: false },
  });
  prisma.chapter.findUnique.mockResolvedValue({ storyId: "mienne" });
  prisma.storyParticipant.findUnique.mockResolvedValue({ role: "OWNER" });
  prisma.character.count.mockResolvedValue(0); // personnage d'une autre histoire
});

describe("les champs non prévus n'atteignent jamais la base", () => {
  it.each([
    ["scène", "PUT", "/scenes/s", { title: "Nouveau", storyId: "autre", chapterId: "autre", contributions: { deleteMany: {} } }, prisma.scene.update],
    ["histoire", "PUT", "/stories/st", { title: "Nouveau", id: "autre", isArchived: true, participants: { deleteMany: {} } }, prisma.story.update],
    ["chapitre", "PUT", "/chapters/c", { title: "Nouveau", storyId: "autre" }, prisma.chapter.update],
  ])("%s", async (_label, method, path, body, query) => {
    expect((await send(method, path, body)).status).toBe(200);
    expect(query.mock.calls[0][0].data).toEqual({ title: "Nouveau" });
  });

  it("personnage : l'histoire et l'auteur viennent du serveur", async () => {
    await send("POST", "/stories/mienne/characters", { name: "Ada", id: "choisi", userId: "autre", scenes: { connect: { id: "autre" } } });
    expect(prisma.character.create.mock.calls[0][0].data).toEqual({ name: "Ada", storyId: "mienne", userId: "o" });
  });
});

it("accepte les réglages envoyés par le client", async () => {
  const body = { visibilityMode: "last", visibleCount: 3, status: "ACTIVE", mode: "FREE" };
  expect((await send("PUT", "/scenes/s", body)).status).toBe(200);
  expect(prisma.scene.update.mock.calls[0][0].data).toEqual({ ...body, currentTurnUserId: null });
});

it.each([
  ["titre vide", { title: " " }],
  ["titre objet", { title: { set: "contourne la modération" } }],
  ["titre null", { title: null }],
  ["statut inconnu", { status: "PIRATE" }],
  ["nombre négatif", { visibleCount: -1 }],
])("répond 400 : %s", async (_label, body) => {
  expect((await send("PUT", "/scenes/s", body)).status).toBe(400);
  expect(prisma.scene.update).not.toHaveBeenCalled();
});

describe("personnages d'une autre histoire", () => {
  it("ne peuvent pas être ajoutés à une scène", async () => {
    expect((await send("PUT", "/scenes/s/characters", { characterIds: ["intrus"] })).status).toBe(400);
    expect(prisma.scene.update).not.toHaveBeenCalled();
  });
  it("ne peuvent pas signer une contribution", async () => {
    expect((await send("POST", "/scenes/s/contributions", { content: "Bonjour", characterId: "intrus" })).status).toBe(400);
    expect(prisma.contribution.create).not.toHaveBeenCalled();
  });
});
