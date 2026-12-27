/**
 * gemini.service.ts — point d'entrée unique vers l'API Gemini.
 *
 * - maxOutputTokens inclut les tokens de raisonnement : on limite donc le niveau
 *   de raisonnement plutôt que de fixer un plafond trop bas.
 * - temperature / topP / topK sont ignorés par gemini-3.6-flash : ne pas les ajouter.
 */

import { GoogleGenAI, ThinkingLevel } from "@google/genai";

const MODEL = "gemini-3.6-flash";
const TIMEOUT_MS = 30_000;

export interface GenerateTextOptions {
  /** Préfixe de log, ex. "gm" */
  label: string;
  prompt: string;
  system?: string;
  maxOutputTokens?: number;
  thinking?: "minimal" | "low";
  /** Force une réponse JSON conforme à ce schéma. */
  jsonSchema?: Record<string, unknown>;
}

let client: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY manquante dans l'environnement");
  client ??= new GoogleGenAI({ apiKey, httpOptions: { timeout: TIMEOUT_MS } });
  return client;
}

/**
 * Retourne le texte généré, ou null si la réponse est vide ou incomplète
 * (MAX_TOKENS, SAFETY…). Lève une exception si l'API est en erreur.
 */
export async function generateText(opts: GenerateTextOptions): Promise<string | null> {
  const response = await getClient().models.generateContent({
    model: MODEL,
    contents: opts.prompt,
    config: {
      systemInstruction: opts.system,
      maxOutputTokens: opts.maxOutputTokens ?? 1024,
      ...(opts.jsonSchema && {
        responseMimeType: "application/json",
        responseJsonSchema: opts.jsonSchema,
      }),
      thinkingConfig: {
        thinkingLevel: opts.thinking === "low" ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
      },
    },
  });

  const finishReason = response.candidates?.[0]?.finishReason ?? "INCONNU";
  const text = response.text?.trim() ?? "";

  if (finishReason !== "STOP" || !text) {
    // Jamais le contenu dans les logs : il peut venir d'une histoire privée
    console.warn(
      `[gemini:${opts.label}] réponse inutilisable — finishReason=${finishReason}, longueur=${text.length}`
    );
    return null;
  }
  return text;
}

/** Comme generateText, mais retourne l'objet JSON (non validé), ou null s'il est illisible. */
export async function generateJson(
  opts: GenerateTextOptions & { jsonSchema: Record<string, unknown> }
): Promise<unknown> {
  const raw = await generateText(opts);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    console.warn(`[gemini:${opts.label}] JSON illisible — longueur=${raw.length}`);
    return null;
  }
}
