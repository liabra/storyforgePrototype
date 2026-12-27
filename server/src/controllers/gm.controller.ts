import { Request, Response } from "express";
import prisma from "../prisma/client";
import { GmNoteStatus, ParticipantRole } from "../generated/prisma/client";
import * as notes from "../services/gm.notes";
import { getUserRole } from "../services/participant.service";
import { moderateText, MOD_REFUSED } from "../services/moderation.service";
import { getIO } from "../socket";
import { oneOf, pickFields, shortText } from "../utils/input";

const param = (value: string | string[]): string => (Array.isArray(value) ? value[0] : value);

const NOTE_FIELDS = {
  label: shortText(notes.LABEL_MAX),
  detail: shortText(notes.DETAIL_MAX),
  status: oneOf(...Object.values(GmNoteStatus)),
};

/** Le carnet contient des spoilers : propriétaire uniquement, jamais diffusé par socket. */
async function assertOwner(storyId: string | null, req: Request, res: Response): Promise<boolean> {
  const role = storyId && (await getUserRole(storyId, req.user!.id));
  if (role === ParticipantRole.OWNER) return true;
  // Même réponse si l'élément n'existe pas : ne révèle rien aux autres
  res.status(403).json({ error: "Seul le propriétaire de l'histoire peut faire cette action" });
  return false;
}

// GET /stories/:storyId/gm-notes
export const listNotes = async (req: Request, res: Response) => {
  const storyId = param(req.params.storyId);
  if (!(await assertOwner(storyId, req, res))) return;
  return res.json(await notes.listNotes(storyId));
};

// PATCH /gm-notes/:id
export const updateNote = async (req: Request, res: Response) => {
  const id = param(req.params.id);
  if (!(await assertOwner(await notes.getNoteStoryId(id), req, res))) return;
  const data = pickFields(req.body, NOTE_FIELDS);
  if (Object.keys(data).length === 0) return res.status(400).json({ error: "Aucun champ à modifier" });
  if (!moderateText(`${data.label ?? ""} ${data.detail ?? ""}`, "gmNote").isAllowed) {
    return res.status(400).json({ error: MOD_REFUSED });
  }
  return res.json(await notes.updateNote(id, data));
};

// DELETE /gm-interventions/:id
export const removeIntervention = async (req: Request, res: Response) => {
  const id = param(req.params.id);
  const intervention = await prisma.gmIntervention.findUnique({
    where: { id },
    select: { sceneId: true, scene: { select: { storyId: true } } },
  });
  if (!(await assertOwner(intervention?.scene.storyId ?? null, req, res))) return;
  await prisma.gmIntervention.delete({ where: { id } });
  getIO()?.to(`scene:${intervention!.sceneId}`).emit("gm_intervention:delete", { id });
  return res.status(204).send();
};
