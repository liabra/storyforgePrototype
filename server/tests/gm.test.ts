import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  scene: { findUnique: vi.fn() },
  contribution: { count: vi.fn() },
}));
const generateText = vi.hoisted(() => vi.fn());
vi.mock("../src/prisma/client", () => ({ default: prisma }));
vi.mock("../src/services/gemini.service", () => ({ generateText }));

import { cleanupScene, onNewContribution } from "../src/services/gm.scheduler";
import { generateGmSuggestion } from "../src/services/ai.service";

const SCENE = "scene-1";
const TWO_MINUTES = 2 * 60 * 1000;
const LINE = "Une cloche sonne au loin.";

let total: number;
let sceneOverrides: Record<string, unknown>;
const emit = vi.fn();

/** Simule l'écriture d'une contribution, une minute après la précédente. */
async function contribute() {
  vi.advanceTimersByTime(60_000);
  total++;
  await onNewContribution(SCENE, total, emit);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  total = 0;
  sceneOverrides = {};
  generateText.mockReset().mockResolvedValue(LINE);
  prisma.contribution.count.mockImplementation(async () => total);
  // Comme la vraie requête : 15 dernières contributions au maximum
  prisma.scene.findUnique.mockImplementation(async () => ({
    title: "Le phare",
    description: null,
    status: "ACTIVE",
    story: { title: "Marées", description: null, status: "ACTIVE", isArchived: false },
    characters: [],
    contributions: Array.from({ length: Math.min(total, 15) }, (_, i) => ({
      id: `c${total - i}`, content: "Elle avance.", character: null, user: null,
    })),
    ...sceneOverrides,
  }));
});

afterEach(() => {
  cleanupScene(SCENE);
  vi.useRealTimers();
});

describe("Maître du Jeu", () => {
  it("intervient toutes les 5 contributions, y compris à la 20e et à la 40e", async () => {
    for (let i = 0; i < 40; i++) await contribute();
    expect(emit).toHaveBeenCalledTimes(8);
    expect(emit).toHaveBeenLastCalledWith(SCENE, LINE);
  });

  it("relance après 2 minutes de silence", async () => {
    await contribute();
    await contribute();
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("reste muet si rien de neuf depuis sa dernière intervention", async () => {
    for (let i = 0; i < 5; i++) await contribute();
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("reste muet, sans message technique, si la matière manque", async () => {
    await contribute();
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(emit).not.toHaveBeenCalled();
    expect(generateText).not.toHaveBeenCalled();
  });

  it.each([["vide", null], ["trop courte", "Oui."]])("reste muet si la réponse est %s", async (_l, value) => {
    generateText.mockResolvedValue(value);
    for (let i = 0; i < 5; i++) await contribute();
    expect(emit).not.toHaveBeenCalled();
  });

  it("survit à une panne de Gemini pendant la relance", async () => {
    generateText.mockRejectedValue(new Error("503"));
    await contribute();
    await contribute();
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(emit).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it.each([
    ["scène terminée", { status: "DONE" }],
    ["histoire terminée", { story: { title: "", description: null, status: "DONE", isArchived: false } }],
    ["histoire archivée", { story: { title: "", description: null, status: "ACTIVE", isArchived: true } }],
  ])("n'intervient pas : %s", async (_label, overrides) => {
    total = 5;
    sceneOverrides = overrides;
    expect(await generateGmSuggestion(SCENE, "nudge")).toEqual({ status: "skipped", reason: "inactive" });
  });

  it("n'échoue pas si la scène a été supprimée", async () => {
    prisma.scene.findUnique.mockResolvedValue(null);
    expect(await generateGmSuggestion(SCENE, "nudge")).toEqual({ status: "skipped", reason: "inactive" });
  });

  it("cleanupScene annule la relance prévue", async () => {
    await contribute();
    await contribute();
    cleanupScene(SCENE);
    await vi.advanceTimersByTimeAsync(TWO_MINUTES);
    expect(emit).not.toHaveBeenCalled();
  });
});
