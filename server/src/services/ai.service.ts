/** ai.service.ts — phrase d'ouverture d'une scène. Le Maître du Jeu vit dans gm.service.ts. */

import { generateText } from "./gemini.service";

export async function generateOpeningLine(
  storyTitle: string,
  storyDescription: string | null,
  genre?: string
): Promise<string> {
  const prompt = `Tu es le narrateur d'un jeu de fiction collaborative.
Histoire : "${storyTitle}"${storyDescription ? `\nContexte : ${storyDescription}` : ""}${genre ? `\nGenre : ${genre}` : ""}

Écris UNE SEULE phrase d'accroche mystérieuse et évocatrice pour lancer cette histoire.
Cette phrase doit :
- Plonger immédiatement les joueurs dans une atmosphère
- Suggérer quelque chose sans tout dévoiler
- Donner envie d'écrire la suite
- Faire entre 10 et 25 mots
- Se terminer par un signe de ponctuation (. ! ? …)

Réponds UNIQUEMENT avec cette phrase, sans guillemets, sans explication.`;

  try {
    const text = await generateText({ label: "opening", prompt });
    return text && text.length > 5 ? text : "";
  } catch (err) {
    console.error("[ai.service] échec de la phrase d'ouverture:", err);
    return "";
  }
}
