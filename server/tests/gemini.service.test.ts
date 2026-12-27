import { beforeEach, describe, expect, it, vi } from "vitest";

const generateContent = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class { models = { generateContent }; },
  ThinkingLevel: { MINIMAL: "MINIMAL", LOW: "LOW" },
}));

import { generateJson, generateText } from "../src/services/gemini.service";

const reply = (text: string | undefined, finishReason = "STOP") => ({ text, candidates: [{ finishReason }] });
const call = () => generateText({ label: "test", prompt: "p" });

describe("generateText", () => {
  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "cle-de-test");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("retourne le texte nettoyé", async () => {
    generateContent.mockResolvedValue(reply("  Une porte claque.  "));
    expect(await call()).toBe("Une porte claque.");
  });

  it("limite le raisonnement et n'envoie pas de paramètre d'échantillonnage", async () => {
    generateContent.mockResolvedValue(reply("ok"));
    await call();
    const { config } = generateContent.mock.calls[0][0];
    expect(config.thinkingConfig.thinkingLevel).toBe("MINIMAL");
    expect(config.maxOutputTokens).toBeGreaterThanOrEqual(1024);
    expect(config).not.toHaveProperty("temperature");
  });

  it.each([
    ["tronquée", reply("Une porte", "MAX_TOKENS")],
    ["bloquée", reply(undefined, "SAFETY")],
    ["vide", reply("   ")],
    ["sans candidat", { text: undefined }],
  ])("retourne null si la réponse est %s", async (_label, response) => {
    generateContent.mockResolvedValue(response);
    expect(await call()).toBeNull();
  });

  it("ne journalise jamais le contenu", async () => {
    generateContent.mockResolvedValue(reply("secret narratif", "MAX_TOKENS"));
    await call();
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("secret narratif");
  });

  it("propage une panne de l'API", async () => {
    generateContent.mockRejectedValue(new Error("503"));
    await expect(call()).rejects.toThrow("503");
  });

  it("échoue clairement sans clé d'API", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    await expect(call()).rejects.toThrow("GEMINI_API_KEY");
  });
});

describe("generateJson", () => {
  const callJson = () => generateJson({ label: "t", prompt: "p", jsonSchema: { type: "object" } });
  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "cle-de-test");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("demande du JSON et le décode", async () => {
    generateContent.mockResolvedValue(reply('{"speak":true}'));
    expect(await callJson()).toEqual({ speak: true });
    expect(generateContent.mock.calls[0][0].config.responseMimeType).toBe("application/json");
  });
  it.each([["illisible", reply("{oups")], ["tronqué", reply('{"a":1}', "MAX_TOKENS")]])("retourne null si %s", async (_l, r) => {
    generateContent.mockResolvedValue(r);
    expect(await callJson()).toBeNull();
  });
});
