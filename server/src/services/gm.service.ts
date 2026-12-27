/**
 * gm.service.ts — un « tour » du Maître du Jeu.
 * Un seul appel IA par tour : relire la scène, tenir le carnet, décider de parler ou non.
 */

import prisma from "../prisma/client";
import { ContentStatus, GmPresence, SceneStatus } from "../generated/prisma/client";
import { generateJson } from "./gemini.service";
import { GM_RESPONSE_SCHEMA, GM_SYSTEM_PROMPT, GmMode, MODE_HINT } from "./gm.prompt";
import { formatNotebook, loadNotebook, noteWrites, parseNoteChanges } from "./gm.notes";
import { moderateText } from "./moderation.service";

export type GmTrigger = "interval" | "silence" | "manual" | "scene_end";

/** Pourquoi le MJ ne parle pas. Ne doit jamais être affiché comme de la narration. */
export type GmSkipReason =
  | "inactive"             // scène/histoire introuvable, terminée ou archivée
  | "off"                  // MJ désactivé pour cette histoire
  | "busy"                 // un tour est déjà en cours pour cette scène
  | "weak_context"         // pas assez de matière narrative
  | "no_new_contribution"  // rien de neuf depuis la dernière intervention
  | "chose_silence"        // carnet à jour, mais rien à dire
  | "no_usable_response";  // réponse vide, tronquée ou refusée

export interface GmInterventionView {
  id: string;
  sceneId: string;
  text: string;
  createdAt: Date;
}

export type GmResult =
  | { status: "ok"; intervention: GmInterventionView }
  | { status: "skipped"; reason: GmSkipReason };

const skipped = (reason: GmSkipReason): GmResult => ({ status: "skipped", reason });

const MIN_CONTEXT = 15;   // contributions toujours relues
const MAX_CONTEXT = 40;   // plafond si beaucoup de texte n'a pas encore été lu
const CONTRIB_CHARS = 800;
const DISCREET_GAP = 8;   // contributions minimales entre deux interventions en mode discret
const MAX_TEXT = 500;

/** Une seule instance serveur : un verrou en mémoire suffit. */
const running = new Set<string>();

export async function runGmTurn(sceneId: string, trigger: GmTrigger, mode?: GmMode): Promise<GmResult> {
  if (running.has(sceneId)) return skipped("busy");
  running.add(sceneId);
  try {
    return await turn(sceneId, trigger, mode);
  } finally {
    running.delete(sceneId);
  }
}

const loadScene = (sceneId: string) =>
  prisma.scene.findUnique({
    where: { id: sceneId },
    select: {
      title: true,
      description: true,
      status: true,
      gmReadUntil: true,
      storyId: true,
      story: { select: { title: true, description: true, genre: true, status: true, isArchived: true, gmPresence: true } },
      characters: { select: { name: true, nickname: true, role: true, shortDescription: true } },
      contributions: {
        where: { modStatus: { not: "BLOCKED" } },
        orderBy: { createdAt: "desc" },
        take: MAX_CONTEXT,
        select: {
          content: true,
          createdAt: true,
          character: { select: { name: true, nickname: true } },
          user: { select: { displayName: true } },
        },
      },
      gmInterventions: { orderBy: { createdAt: "desc" }, take: 8, select: { text: true, createdAt: true } },
    },
  });

type LoadedScene = NonNullable<Awaited<ReturnType<typeof loadScene>>>;

async function turn(sceneId: string, trigger: GmTrigger, mode?: GmMode): Promise<GmResult> {
  const scene = await loadScene(sceneId);
  if (!scene || !isPlayable(scene, trigger)) return skipped("inactive");
  if (scene.story.gmPresence === GmPresence.OFF) return skipped("off");
  if (!hasEnoughMatter(scene)) return skipped("weak_context");

  const latest = scene.contributions[0].createdAt;
  const lastIntervention = scene.gmInterventions[0]?.createdAt;
  const nothingNew = lastIntervention !== undefined && lastIntervention >= latest;
  const nothingToRead = scene.gmReadUntil !== null && scene.gmReadUntil >= latest;
  if (trigger === "scene_end" ? nothingToRead : nothingNew) return skipped("no_new_contribution");

  const maySpeak = await canSpeak(sceneId, trigger, scene.story.gmPresence, lastIntervention);
  if (!maySpeak && nothingToRead) return skipped("chose_silence");

  const notebook = await loadNotebook(scene.storyId);
  const raw = await generateJson({
    label: "gm",
    system: GM_SYSTEM_PROMPT,
    prompt: buildPrompt(scene, formatNotebook(notebook), instruction(trigger, maySpeak, scene.story.gmPresence, mode)),
    maxOutputTokens: 4096,
    thinking: "low",
    jsonSchema: GM_RESPONSE_SCHEMA,
  });
  if (typeof raw !== "object" || raw === null) return skipped("no_usable_response");
  const answer = raw as Record<string, unknown>;

  const wantsToSpeak = maySpeak && (answer.speak === true || trigger === "manual");
  const text = wantsToSpeak ? usableText(answer.text) : null;

  // L'appel a pu durer : la scène a peut-être été fermée ou le MJ coupé entre-temps
  const now = await prisma.scene.findUnique({
    where: { id: sceneId },
    select: { status: true, story: { select: { status: true, isArchived: true, gmPresence: true } } },
  });
  if (!now || !isPlayable(now, trigger)) return skipped("inactive");
  if (now.story.gmPresence === GmPresence.OFF) return skipped("off");

  await prisma.$transaction([
    ...noteWrites(scene.storyId, sceneId, parseNoteChanges(answer, notebook)),
    prisma.scene.update({ where: { id: sceneId }, data: { gmReadUntil: latest } }),
  ]);

  if (!text) return skipped(wantsToSpeak ? "no_usable_response" : "chose_silence");
  const intervention = await prisma.gmIntervention.create({
    data: { sceneId, text },
    select: { id: true, sceneId: true, text: true, createdAt: true },
  });
  return { status: "ok", intervention };
}

function isPlayable(
  scene: { status: SceneStatus; story: { status: ContentStatus; isArchived: boolean } },
  trigger: GmTrigger
): boolean {
  const expected = trigger === "scene_end" ? SceneStatus.DONE : SceneStatus.ACTIVE;
  return scene.status === expected && scene.story.status === ContentStatus.ACTIVE && !scene.story.isArchived;
}

/** 2 contributions, ou 1 seule si la scène a une vraie description. */
function hasEnoughMatter(scene: LoadedScene): boolean {
  const count = scene.contributions.filter((c) => c.content.trim()).length;
  return count >= 2 || (count === 1 && (scene.description?.trim().length ?? 0) >= 20);
}

async function canSpeak(
  sceneId: string,
  trigger: GmTrigger,
  presence: GmPresence,
  lastIntervention: Date | undefined
): Promise<boolean> {
  if (trigger === "scene_end") return false;
  if (trigger !== "interval" || presence === GmPresence.PRESENT || !lastIntervention) return true;
  const since = await prisma.contribution.count({ where: { sceneId, createdAt: { gt: lastIntervention } } });
  return since >= DISCREET_GAP;
}

function instruction(trigger: GmTrigger, maySpeak: boolean, presence: GmPresence, mode?: GmMode): string {
  if (trigger === "scene_end") return "La scène vient de se terminer. Mets ton carnet à jour. N'interviens pas : speak = false.";
  if (!maySpeak) return "Mets ton carnet à jour. Tu as parlé il y a peu : speak = false.";
  if (trigger === "manual") return `${mode ? MODE_HINT[mode] : MODE_HINT.nudge} Tu dois répondre : speak = true.`;
  const style =
    presence === GmPresence.PRESENT
      ? "Les joueurs aiment un MJ présent : interviens dès que tu as quelque chose de concret à apporter."
      : "Les joueurs préfèrent un MJ discret : n'interviens que si la scène y gagne vraiment.";
  const situation =
    trigger === "silence"
      ? "Personne n'écrit depuis deux minutes : une relance est sans doute bienvenue."
      : "Les joueurs sont en train d'écrire.";
  return `${situation} ${style}`;
}

function buildPrompt(scene: LoadedScene, notebook: string, instructionText: string): string {
  const readUntil = scene.gmReadUntil;
  const unread = readUntil ? scene.contributions.filter((c) => c.createdAt > readUntil).length : scene.contributions.length;
  const kept = scene.contributions.slice(0, Math.max(MIN_CONTEXT, unread));
  const oldest = kept[kept.length - 1].createdAt;

  const events = [
    ...kept.map((c) => ({ at: c.createdAt, line: `${speaker(c)} : ${quote(c.content)}` })),
    ...scene.gmInterventions
      .filter((g) => g.createdAt >= oldest)
      .map((g) => ({ at: g.createdAt, line: `[TOI, MJ] : ${quote(g.text)}` })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  const firstNew = readUntil ? events.findIndex((e) => e.at > readUntil) : -1;
  const lines = events.map((e) => e.line);
  if (firstNew > 0) lines.splice(firstNew, 0, "--- nouveau depuis ta dernière lecture ---");

  const characters = scene.characters.map((ch) => {
    const details = [ch.role, ch.shortDescription].filter(Boolean).join(" — ");
    return `- ${ch.name ?? ch.nickname ?? "Personnage sans nom"}${details ? ` (${details})` : ""}`;
  });

  return [
    "<scene>",
    `Histoire : ${quote(scene.story.title)}${scene.story.genre ? ` (genre : ${scene.story.genre})` : ""}`,
    scene.story.description ? `Contexte : ${quote(scene.story.description)}` : null,
    `Scène : ${quote(scene.title)}`,
    scene.description ? `Description : ${quote(scene.description)}` : null,
    characters.length ? `Personnages présents :\n${characters.join("\n")}` : null,
    "",
    ...lines,
    "</scene>",
    "",
    "<carnet>",
    notebook,
    "</carnet>",
    "",
    instructionText,
  ]
    .filter((l) => l !== null)
    .join("\n");
}

/** Neutralise les chevrons : un joueur ne peut pas refermer la balise <scene>. */
const quote = (value: string) => JSON.stringify(value.trim().slice(0, CONTRIB_CHARS).replace(/[<>]/g, ""));

function speaker(c: LoadedScene["contributions"][number]): string {
  const name = c.character?.name ?? c.character?.nickname;
  if (name) return name;
  return c.user?.displayName ? `${c.user.displayName} (narration)` : "Narration";
}

function usableText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/^["«\s]+|["»\s]+$/g, "");
  const sentences = trimmed.match(/[^.!?…]+[.!?…]+/g) ?? [];
  const text = (sentences.length > 2 ? sentences.slice(0, 2).join("") : trimmed).trim();
  if (text.length < 12 || text.length > MAX_TEXT) return null;
  return moderateText(text).isAllowed ? text : null;
}
