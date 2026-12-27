import { Router } from "express";
import { listNotes, removeIntervention, updateNote } from "../controllers/gm.controller";
import { requireAuth, requireNotBanned } from "../middleware/auth";

const router = Router();

router.get("/stories/:storyId/gm-notes", requireAuth, listNotes);
router.patch("/gm-notes/:id", requireAuth, requireNotBanned, updateNote);
router.delete("/gm-interventions/:id", requireAuth, requireNotBanned, removeIntervention);

export default router;
