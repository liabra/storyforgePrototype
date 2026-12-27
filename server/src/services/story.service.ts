import prisma from "../prisma/client";
import { ContentStatus, GmPresence, ParticipantRole, StoryVisibility } from "../generated/prisma/client";
import { generateImage } from "./image.service";

export const getUserStories = (userId: string) =>
  prisma.story.findMany({
    where: { participants: { some: { userId } }, isArchived: false },
    orderBy: { createdAt: "desc" },
  });

export const getArchivedStories = (userId: string) =>
  prisma.story.findMany({
    where: { participants: { some: { userId, role: ParticipantRole.OWNER } }, isArchived: true },
    orderBy: { updatedAt: "desc" },
  });

export const getAllStories = () =>
  prisma.story.findMany({ where: { isArchived: false }, orderBy: { createdAt: "desc" } });

export const getStoryById = (id: string) =>
  prisma.story.findUnique({
    where: { id },
    include: { characters: true },
  });

export const createStory = async (data: { title: string; description?: string; genre?: string }, ownerId: string) => {
  const story = await prisma.story.create({ data });
  await prisma.storyParticipant.create({
    data: { storyId: story.id, userId: ownerId, role: ParticipantRole.OWNER },
  });
  return story;
};

export const updateStory = (
  id: string,
  data: { title?: string; description?: string | null; genre?: string | null; status?: ContentStatus; visibility?: StoryVisibility; gmPresence?: GmPresence }
) => prisma.story.update({ where: { id }, data });

export const archiveStory = (id: string) =>
  prisma.story.update({ where: { id }, data: { isArchived: true } });

export const unarchiveStory = (id: string) =>
  prisma.story.update({ where: { id }, data: { isArchived: false } });

export const getPublicStories = () =>
  prisma.story.findMany({
    where: { visibility: StoryVisibility.PUBLIC, isArchived: false },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      title: true,
      description: true,
      visibility: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { scenes: true, participants: true } },
    },
  });

export const deleteStory = (id: string) =>
  prisma.story.delete({ where: { id } });

// Retourne status + isArchived + genre en un seul appel (utilisé par les gardes d'écriture)
export const getStoryMeta = async (storyId: string): Promise<{ status: ContentStatus; isArchived: boolean; title: string; description: string | null; genre: string | null } | null> => {
  const story = await prisma.story.findUnique({ where: { id: storyId }, select: { status: true, isArchived: true, title: true, description: true, genre: true } });
  return story ?? null;
};

export const getStoryStatus = async (storyId: string): Promise<ContentStatus | null> => {
  const story = await prisma.story.findUnique({ where: { id: storyId }, select: { status: true } });
  return story?.status ?? null;
};

export const getStoryTitle = async (storyId: string): Promise<string | null> => {
  const story = await prisma.story.findUnique({ where: { id: storyId }, select: { title: true } });
  return story?.title ?? null;
};

/**
 * Génère l'illustration finale d'une histoire terminée et la stocke dans
 * Story.finalIllustration. Fire-and-forget : logue et retourne null en cas
 * d'erreur, ne propage jamais.
 */
export const generateStoryIllustration = async (storyId: string): Promise<string | null> => {
  try {
    const story = await prisma.story.findUnique({
      where: { id: storyId },
      select: {
        title: true,
        genre: true,
        characters: { select: { name: true, nickname: true } },
        scenes: {
          orderBy: { order: "asc" },
          select: { title: true },
        },
      },
    });
    if (!story) return null;

    const characterNames = story.characters
      .map((c) => c.name || c.nickname)
      .filter((n): n is string => !!n);

    // Échantillon de contenu : titres de scènes + dernières contributions
    const recentContributions = await prisma.contribution.findMany({
      where: { scene: { storyId }, modStatus: { not: "BLOCKED" } },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { content: true },
    });

    const content = [
      story.genre ? `Genre : ${story.genre}` : "",
      story.scenes.length ? `Scènes : ${story.scenes.map((s) => s.title).join(", ")}` : "",
      ...recentContributions.map((c) => c.content).reverse(),
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 2000);

    const url = await generateImage({
      sceneTitle: story.title,
      storyTitle: story.title,
      content: content || null,
      characterNames,
    });

    await prisma.story.update({
      where: { id: storyId },
      data: { finalIllustration: url },
    });

    return url;
  } catch (err) {
    console.error("[story] Échec de génération de l'illustration finale :", err);
    return null;
  }
};

/**
 * Vérifie qu'un utilisateur peut lire une histoire.
 * - PUBLIC → toujours autorisé
 * - PRIVATE → requiert un userId valide et une participation active
 */
export const checkStoryReadAccess = async (
  storyId: string,
  userId: string | undefined
): Promise<"ok" | "not_found" | "forbidden"> => {
  const story = await prisma.story.findUnique({
    where: { id: storyId },
    select: { visibility: true },
  });
  if (!story) return "not_found";
  if (story.visibility === StoryVisibility.PRIVATE) {
    if (!userId) return "forbidden";
    const participant = await prisma.storyParticipant.findUnique({
      where: { storyId_userId: { storyId, userId } },
      select: { id: true },
    });
    if (!participant) return "forbidden";
  }
  return "ok";
};
