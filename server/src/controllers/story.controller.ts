import { Request, Response } from "express";
import * as storyService from "../services/story.service";
import * as participantService from "../services/participant.service";
import { ContentStatus, GmPresence, ParticipantRole, StoryVisibility } from "../generated/prisma/client";
import { getIO } from "../socket";
import { moderateText, MOD_REFUSED } from "../services/moderation.service";
import { oneOf, pickFields, requiredText, text } from "../utils/input";
import { extractFragmentsFromStory } from "../services/world.service";
import { getSceneIdsByStory } from "../services/scene.service";
import { cleanupScenes } from "../services/gm.scheduler";

/** Seuls champs d'une histoire modifiables par son propriétaire (l'archivage a sa propre route). */
const STORY_UPDATE_FIELDS = {
  title: requiredText,
  description: text,
  genre: text,
  status: oneOf(...Object.values(ContentStatus)),
  visibility: oneOf(...Object.values(StoryVisibility)),
  gmPresence: oneOf(...Object.values(GmPresence)),
};

const getSingleParam = (value: string | string[] | undefined): string => {
  if (!value) throw new Error("Missing route parameter");
  return Array.isArray(value) ? value[0] : value;
};

export const getPublic = async (_req: Request, res: Response) => {
  const stories = await storyService.getPublicStories();
  return res.json(stories);
};

export const getAll = async (req: Request, res: Response) => {
  if (req.user) {
    const stories = await storyService.getUserStories(req.user.id);
    return res.json(stories);
  }
  const stories = await storyService.getAllStories();
  return res.json(stories);
};

export const getById = async (req: Request, res: Response) => {
  const storyId = getSingleParam(req.params.id);
  const story = await storyService.getStoryById(storyId);
  if (!story) return res.status(404).json({ error: "Story not found" });
  if (story.visibility === StoryVisibility.PRIVATE) {
    if (!req.user) return res.status(403).json({ error: "Cette histoire est privée" });
    const role = await participantService.getUserRole(storyId, req.user.id);
    if (!role) return res.status(403).json({ error: "Cette histoire est privée" });
  }
  return res.json(story);
};

export const create = async (req: Request, res: Response) => {
  const { title, description, genre } = req.body;
  if (!title) return res.status(400).json({ error: "title is required" });
  if (!req.user) return res.status(401).json({ error: "Authentification requise" });
  if (!moderateText(title, "story.title").isAllowed)
    return res.status(400).json({ error: MOD_REFUSED });
  if (description && !moderateText(description, "story.description").isAllowed)
    return res.status(400).json({ error: MOD_REFUSED });
  const story = await storyService.createStory({ title, description, genre }, req.user.id);
  return res.status(201).json(story);
};

export const update = async (req: Request, res: Response) => {
  const storyId = getSingleParam(req.params.id);

  const role = await participantService.getUserRole(storyId, req.user!.id);
  if (role !== ParticipantRole.OWNER) {
    return res.status(403).json({ error: "Seul le propriétaire peut modifier cette histoire" });
  }
  if (req.body.status && !Object.values(ContentStatus).includes(req.body.status)) {
    return res.status(400).json({ error: "Statut invalide. Utilisez ACTIVE ou DONE." });
  }
  if (req.body.visibility && !Object.values(StoryVisibility).includes(req.body.visibility)) {
    return res.status(400).json({ error: "Visibilité invalide. Utilisez PRIVATE ou PUBLIC." });
  }
  if (req.body.title && !moderateText(req.body.title, "story.title").isAllowed)
    return res.status(400).json({ error: MOD_REFUSED });
  if (req.body.description && !moderateText(req.body.description, "story.description").isAllowed)
    return res.status(400).json({ error: MOD_REFUSED });

  const story = await storyService.updateStory(storyId, pickFields(req.body, STORY_UPDATE_FIELDS));
  const io = getIO();

  if (req.body.status !== undefined) {
    io?.to(`story:${storyId}`).emit("story:statusUpdate", {
      storyId,
      status: story.status,
      storyTitle: story.title,
      triggeredBy: req.user?.id,
    });

    // Quand une histoire se termine → extraction World Memory en arrière-plan
    if (req.body.status === "DONE") {
      cleanupScenes(await getSceneIdsByStory(storyId));

      extractFragmentsFromStory(storyId).catch((err) =>
        console.error("[world] Erreur extraction post-histoire :", err)
      );

      // Illustration finale en arrière-plan (le service catch déjà ses erreurs)
      storyService.generateStoryIllustration(storyId)
        .then((url) => {
          if (url) io?.to(`story:${storyId}`).emit("story:finalIllustration", { storyId, url });
        })
        .catch((err) => console.error("[story] Erreur illustration finale :", err));
    }
  }

  if (req.body.visibility !== undefined) {
    io?.to(`story:${storyId}`).emit("story:visibilityUpdate", {
      storyId,
      visibility: story.visibility,
    });
  }

  return res.json(story);
};

export const remove = async (req: Request, res: Response) => {
  const storyId = getSingleParam(req.params.id);

  const role = await participantService.getUserRole(storyId, req.user!.id);
  if (role !== ParticipantRole.OWNER) {
    return res.status(403).json({ error: "Seul le propriétaire peut supprimer cette histoire" });
  }

  const sceneIds = await getSceneIdsByStory(storyId); // avant la suppression en cascade
  await storyService.deleteStory(storyId);
  cleanupScenes(sceneIds);
  return res.status(204).send();
};

// POST /api/stories/:id/generate-illustration — (re)génère l'illustration finale
export const generateIllustration = async (req: Request, res: Response) => {
  const storyId = getSingleParam(req.params.id);

  const role = await participantService.getUserRole(storyId, req.user!.id);
  if (role !== ParticipantRole.OWNER) {
    return res.status(403).json({ error: "Seul le propriétaire peut générer l'illustration" });
  }

  const url = await storyService.generateStoryIllustration(storyId);
  if (!url) {
    return res.status(502).json({ error: "La génération de l'illustration a échoué, réessaie." });
  }

  getIO()?.to(`story:${storyId}`).emit("story:finalIllustration", { storyId, url });
  return res.json({ finalIllustration: url });
};

// GET /api/stories/archived — histoires archivées du propriétaire connecté
export const getArchived = async (req: Request, res: Response) => {
  const stories = await storyService.getArchivedStories(req.user!.id);
  return res.json(stories);
};

// PATCH /api/stories/:id/archive
export const archive = async (req: Request, res: Response) => {
  const storyId = getSingleParam(req.params.id);

  const role = await participantService.getUserRole(storyId, req.user!.id);
  if (role !== ParticipantRole.OWNER) {
    return res.status(403).json({ error: "Seul le propriétaire peut archiver cette histoire" });
  }

  const story = await storyService.archiveStory(storyId);
  cleanupScenes(await getSceneIdsByStory(storyId));
  return res.json(story);
};

// PATCH /api/stories/:id/unarchive
export const unarchive = async (req: Request, res: Response) => {
  const storyId = getSingleParam(req.params.id);

  const role = await participantService.getUserRole(storyId, req.user!.id);
  if (role !== ParticipantRole.OWNER) {
    return res.status(403).json({ error: "Seul le propriétaire peut restaurer cette histoire" });
  }

  const story = await storyService.unarchiveStory(storyId);
  return res.json(story);
};
