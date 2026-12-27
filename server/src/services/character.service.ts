import prisma from "../prisma/client";
import { publicUserSelect } from "./publicUser";

export type CharacterData = {
  name?: string | null;
  nickname?: string | null;
  role?: string | null;
  shortDescription?: string | null;
  appearance?: string | null;
  outfit?: string | null;
  accessories?: string | null;
  personality?: string | null;
  traits?: string | null;
  faction?: string | null;
  visualNotes?: string | null;
};

/** Include commun : scènes + auteur. */
const characterInclude = {
  scenes: {
    select: { id: true, title: true, order: true, status: true } as const,
    orderBy: { order: "asc" } as const,
  },
  user: publicUserSelect,
};

export const getCharactersByStory = (storyId: string) =>
  prisma.character.findMany({
    where: { storyId },
    orderBy: { createdAt: "asc" },
    include: characterInclude,
  });

export const createCharacter = (storyId: string, userId: string, data: CharacterData) =>
  prisma.character.create({
    data: { ...data, storyId, userId },
    include: characterInclude,
  });

export const updateCharacter = (id: string, data: CharacterData) => {
  // Destructurer explicitement pour éviter que des champs parasites (user, scenes, id…)
  // issus du body HTTP ne soient transmis à Prisma et provoquent une erreur.
  const {
    name, nickname, role, shortDescription,
    appearance, outfit, accessories, personality,
    traits, faction, visualNotes,
  } = data;
  return prisma.character.update({
    where: { id },
    data: { name, nickname, role, shortDescription, appearance, outfit, accessories, personality, traits, faction, visualNotes },
    include: characterInclude,
  });
};

/** Vrai si tous les personnages appartiennent à cette histoire. */
export const allCharactersInStory = async (characterIds: string[], storyId: string): Promise<boolean> => {
  const unique = [...new Set(characterIds)];
  if (unique.length === 0) return true;
  return (await prisma.character.count({ where: { id: { in: unique }, storyId } })) === unique.length;
};

export const deleteCharacter = (id: string) =>
  prisma.character.delete({ where: { id } });

export const getStoryIdByCharacter = async (characterId: string): Promise<string | null> => {
  const char = await prisma.character.findUnique({
    where: { id: characterId },
    select: { storyId: true },
  });
  return char?.storyId ?? null;
};

export const getCharacterMeta = async (characterId: string): Promise<{ storyId: string; userId: string | null } | null> => {
  const char = await prisma.character.findUnique({
    where: { id: characterId },
    select: { storyId: true, userId: true },
  });
  return char ?? null;
};
