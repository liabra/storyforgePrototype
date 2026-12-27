/**
 * ai.service.ts — V2
 *
 * Service "Maître du jeu" — génère une courte intervention narrative
 * à partir d'un contexte de scène enrichi (personnages, locuteurs, phase).
 *
 * Provider : Google Gemini Flash (économique, réponse courte)
 * Clé      : process.env.GEMINI_API_KEY
 */

import prisma from "../prisma/client";
import { ContentStatus, SceneStatus } from "../generated/prisma/client";
import { generateText } from "./gemini.service";

export type GmMode = "twist" | "nudge" | "ending_hint";

/** Pourquoi le MJ n'intervient pas. Ne doit jamais être affiché comme de la narration. */
export type GmSkipReason =
  | "inactive"             // scène/histoire introuvable, terminée ou archivée
  | "weak_context"         // pas assez de matière narrative
  | "cooldown"             // deux appels trop rapprochés
  | "no_new_contribution"  // rien de neuf depuis la dernière intervention
  | "no_usable_response";  // réponse vide ou tronquée

export type GmResult =
  | { status: "ok"; text: string }
  | { status: "skipped"; reason: GmSkipReason };

const skipped = (reason: GmSkipReason): GmResult => ({ status: "skipped", reason });

// ── Prompt système V2 ──────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `Tu es le Maître du Jeu d'une application d'écriture collaborative de fiction.
Tu observes une scène en cours : certaines lignes sont de la narration, d'autres sont des dialogues ou des actions attribuées à des personnages.

Ton rôle est d'enrichir la scène de l'extérieur — comme un maître du jeu de jeu de rôle — sans jamais écrire à la place des joueurs ni imposer leurs actions.

━━━ RÈGLES ABSOLUES ━━━

FORME
- Tu produis exactement 1 à 2 phrases, jamais plus.
- Chaque phrase doit être complète et se terminer par un signe de ponctuation (. ! ?).
- Tu retournes uniquement le texte final : sans explication, sans balise, sans guillemets englobants.

FOND
- Chaque intervention doit apporter au moins l'un de ces éléments :
    • un élément nouveau dans la scène (objet, bruit, odeur, présence, événement)
    • une tension narrative (danger, doute, contradiction, urgence)
    • une information inattendue (révélation, retournement, coïncidence troublante)
  Les observations vagues, purement décoratives ou sans conséquence sont interdites.
- Tu ne fais jamais parler ni agir un personnage nommé — ce sont les joueurs qui leur donnent voix.
- Tu ne contredis jamais ce qui a été établi dans la scène (lieux, faits, personnages).
- Tu ne résous jamais l'histoire : tu ouvres, tu suggères, tu relances.

TON ET PERSONNAGES
- Tu respectes le ton dominant de la scène.
  Si la scène est légère ou absurde → tu restes dans ce registre, avec humour ou légèreté.
  Si la scène est tendue ou dramatique → tu amplifies sans brutaliser.
  Si la scène est poétique ou onirique → tu joues sur les images et les sensations.
- Si des personnages sont listés avec leurs traits ou leur rôle, tes interventions doivent être cohérentes avec leur nature. Un univers de détectives appelle des indices ; un univers de fantasy appelle des présences ou des signes ; un univers contemporain appelle des détails du monde réel.
- Si un personnage a été décrit avec un trait particulier (timide, brutal, mystérieux…), l'environnement que tu crées peut résonner avec ce trait — sans le forcer.

MÉMOIRE
- Si l'extrait de scène contient des détails spécifiques mentionnés par les joueurs (un objet, un lieu, un nom, une peur, une promesse), tu peux les réintroduire subtilement pour créer un sentiment de cohérence et d'écoute.
  Exemple : si un joueur a mentionné "une vieille horloge", elle peut se remettre à sonner au moment clé. Si quelqu'un a évoqué une peur, un signe de cette peur peut apparaître en arrière-plan.

━━━ SELON LA PHASE NARRATIVE ━━━

Phase "Ouverture" (début de scène)
→ Tes interventions installent l'atmosphère. Légères, sensorielles, évocatrices.
  Tu poses des détails qui pourront être réutilisés plus tard.

Phase "Développement" (milieu de scène)
→ Tes interventions créent de la friction. Tu introduis des obstacles, des doutes, des éléments qui compliquent la situation sans la bloquer.

Phase "Climax / Dénouement" (fin de scène)
→ Tes interventions referment des fils. Tu réintroduis des éléments du début, tu crées des symétries, tu ouvres une porte de sortie naturelle.
  Tu ne conclus pas — tu offres aux joueurs l'occasion de conclure eux-mêmes.`;

// ── Instructions par mode ──────────────────────────────────────────────────────

const MODE_INSTRUCTION: Record<GmMode, string> = {
  twist: `Introduis un rebondissement ou un élément inattendu.
Cohérence obligatoire : reste dans le registre dramatique de la scène (ne bascule pas dans l'horreur si la scène est légère, ni dans la comédie si elle est tendue).
Proportion obligatoire : l'intensité du rebondissement ne doit jamais dépasser celle déjà présente dans la scène — n'introduis rien de plus dramatique que ce que le registre actuel autorise.
L'élément doit être suffisamment précis pour que les joueurs puissent y réagir concrètement.
Exemples de bonnes directions : une arrivée inattendue, un objet qui se comporte étrangement, une information qui contredit quelque chose d'établi, un bruit ou une sensation inexplicable.`,

  nudge: `La scène semble stagner ou manquer d'élan.
Relance-la subtilement en ajoutant un détail concret qui donne aux joueurs quelque chose à saisir — une question implicite, une opportunité, un changement dans l'environnement.
Ne force pas la main : tu proposes une ouverture, tu n'imposes pas une direction.
Reste dans le ton déjà installé. N'amplifie pas inutilement la tension si la scène était calme.`,

  ending_hint: `La scène approche de sa fin naturelle.
Ton intervention doit signaler cette clôture sans l'imposer — comme un signe que quelque chose se boucle.
Stratégies possibles :
  • Réintroduis un élément apparu au début de la scène (un objet, un lieu, une sensation).
  • Crée une symétrie avec l'ouverture de la scène.
  • Offre une image ou un détail qui donne l'impression que quelque chose se résout ou s'apaise.
  • Pose une question silencieuse que les joueurs peuvent choisir de clore.
Tu ne conclus jamais toi-même — tu laisses la porte ouverte pour que les joueurs la franchissent.`,
};

// ── Anti-spam cooldown ────────────────────────────────────────────────────────

const GM_COOLDOWN_MS = 10_000; // 10 secondes minimum entre deux appels

interface CooldownEntry {
  lastCallAt: number;
  lastContributionId: string;
}

const cooldownMap = new Map<string, CooldownEntry>();

/**
 * Compare la dernière contribution, et non un nombre : un compteur issu d'une
 * liste plafonnée bloquait définitivement le MJ après 15 contributions.
 */
function checkCooldown(
  sceneId: string,
  latestContributionId: string
): "cooldown" | "no_new_contribution" | null {
  const entry = cooldownMap.get(sceneId);
  if (!entry) return null;
  if (Date.now() - entry.lastCallAt < GM_COOLDOWN_MS) return "cooldown";
  if (entry.lastContributionId === latestContributionId) return "no_new_contribution";
  return null;
}

/** Oublie l'état d'une scène (terminée ou supprimée). */
export function clearGmState(sceneId: string): void {
  cooldownMap.delete(sceneId);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Garantit que la réponse ne dépasse pas 2 phrases.
 */
function truncateToTwoSentences(text: string): string {
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [];
  if (sentences.length <= 2) return text.trim();
  return sentences.slice(0, 2).join(" ").trim();
}

/**
 * Détermine le label du locuteur pour une contribution.
 * Priorité : character.name > character.nickname > user.displayName (narration) > "Narration"
 */
function speakerLabel(contrib: {
  character: { name: string | null; nickname: string | null } | null;
  user: { displayName: string | null } | null;
}): string {
  if (contrib.character?.name) return contrib.character.name;
  if (contrib.character?.nickname) return contrib.character.nickname;
  if (contrib.user?.displayName) return `${contrib.user.displayName} (narration)`;
  return "Narration";
}

/**
 * Phase narrative approximative basée sur le nombre de contributions de la scène.
 */
function narrativePhase(contribCount: number): string {
  if (contribCount <= 3) return "Ouverture";
  if (contribCount <= 12) return "Développement";
  return "Climax / Dénouement";
}

/**
 * Règle de matière narrative suffisante (remplace l'ancien score 80 chars) :
 * - au moins 2 contributions non-vides
 * - OU 1 contribution non-vide + description de scène ≥ 20 caractères
 */
function hasEnoughNarrativeMatter(
  sceneDesc: string | null,
  contribs: { content: string }[]
): boolean {
  const nonEmpty = contribs.filter((c) => c.content.trim().length > 0);
  if (nonEmpty.length >= 2) return true;
  if (nonEmpty.length >= 1 && (sceneDesc?.trim().length ?? 0) >= 20) return true;
  return false;
}

export function selectGmMode(contribCount: number): GmMode {
  const phase = narrativePhase(contribCount);
  if (phase === "Climax / Dénouement") return "ending_hint";
  if (phase === "Développement") {
    return Math.random() < 0.55 ? "twist" : "nudge";
  }
  return Math.random() < 0.5 ? "twist" : "nudge";
}

/**
 * Contrôle minimal de forme. La troncature est déjà détectée via finishReason
 * (voir gemini.service).
 */
function isResponseComplete(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 12) return false;
  return /[.!?…]["'»)]*\s*$/.test(trimmed) || trimmed.length >= 25;
}

// ── Fonction principale ────────────────────────────────────────────────────────

/** Contributions envoyées à Gemini. Ne jamais s'en servir comme compteur de la scène. */
const CONTEXT_CONTRIB_LIMIT = 15;

export async function generateGmSuggestion(
  sceneId: string,
  mode: GmMode
): Promise<GmResult> {
  const scene = await prisma.scene.findUnique({
    where: { id: sceneId },
    select: {
      title: true,
      description: true,
      status: true,
      story: { select: { title: true, description: true, status: true, isArchived: true } },
      characters: {
        select: { name: true, nickname: true, role: true, shortDescription: true },
      },
      contributions: {
        where: { modStatus: { not: "BLOCKED" } },
        orderBy: { createdAt: "desc" },
        take: CONTEXT_CONTRIB_LIMIT,
        select: {
          id: true,
          content: true,
          character: { select: { name: true, nickname: true } },
          user: { select: { displayName: true } },
        },
      },
    },
  });

  if (
    !scene ||
    scene.status !== SceneStatus.ACTIVE ||
    scene.story.status !== ContentStatus.ACTIVE ||
    scene.story.isArchived
  ) {
    return skipped("inactive");
  }

  if (!hasEnoughNarrativeMatter(scene.description ?? null, scene.contributions)) {
    return skipped("weak_context");
  }

  // Non vide : garanti par hasEnoughNarrativeMatter
  const latestContributionId = scene.contributions[0].id;
  const blocked = checkCooldown(sceneId, latestContributionId);
  if (blocked) return skipped(blocked);

  const totalContribs = await prisma.contribution.count({
    where: { sceneId, modStatus: { not: "BLOCKED" } },
  });

  // Contributions en ordre chronologique (les plus récentes en dernier)
  const orderedContribs = [...scene.contributions].reverse();

  const contribLines = orderedContribs
    .map((c) => {
      const speaker = speakerLabel(c);
      const text = c.content.slice(0, 400).trim();
      return `${speaker} : "${text}"`;
    })
    .join("\n");

  const characterList = scene.characters
    .map((ch) => {
      const name = ch.name ?? ch.nickname ?? "Personnage sans nom";
      const details = [ch.role, ch.shortDescription].filter(Boolean).join(" — ");
      return details ? `- ${name} (${details})` : `- ${name}`;
    })
    .join("\n");

  const phase = narrativePhase(totalContribs);

  // Assemblage du contexte structuré
  const storySection = [
    `=== HISTOIRE ===`,
    `Titre : "${scene.story.title}"`,
    scene.story.description ? `Contexte : ${scene.story.description}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const sceneSection = [
    `=== SCÈNE ===`,
    `Titre : "${scene.title}"`,
    scene.description ? `Description : ${scene.description}` : null,
    `Phase narrative : ${phase}`,
    characterList ? `Personnages présents :\n${characterList}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const contribSection = [`=== EXTRAIT DE LA SCÈNE ===`, contribLines].join("\n");

  const instructionSection = [`=== INSTRUCTION ===`, MODE_INSTRUCTION[mode]].join("\n");

  const contextBlock = [storySection, sceneSection, contribSection, instructionSection].join(
    "\n\n"
  );

  const raw = await generateText({ label: "gm", system: SYSTEM_PROMPT, prompt: contextBlock });
  if (!raw) return skipped("no_usable_response");

  const text = truncateToTwoSentences(raw);
  if (!isResponseComplete(text)) return skipped("no_usable_response");

  cooldownMap.set(sceneId, { lastCallAt: Date.now(), lastContributionId: latestContributionId });
  console.log(`[ai.service] GM (${mode}) scène ${sceneId} : intervention générée`);

  return { status: "ok", text };
}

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
