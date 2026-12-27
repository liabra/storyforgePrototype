import { Router } from "express";
import authRoutes from "./auth.routes";
import userRoutes from "./user.routes";
import storyRoutes from "./story.routes";
import characterRoutes from "./character.routes";
import chapterRoutes from "./chapter.routes";
import sceneRoutes from "./scene.routes";
import contributionRoutes from "./contribution.routes";
import participantRoutes from "./participant.routes";
import joinRequestRoutes from "./joinRequest.routes";
import activityRoutes from "./activity.routes";
import battleRoutes from "./battle.routes";
import reportRoutes from "./report.routes";
import adminRoutes from "./admin.routes";
import notificationRoutes from "./notification.routes";
import aiRoutes from "./ai.routes";
import worldRoutes from "./world.routes";
import gmRoutes from "./gm.routes";

const BATTLE_ENABLED = false; // [BATTLE] masqué temporairement — repasser BATTLE_ENABLED à true pour réactiver

const router = Router();

router.use(authRoutes);
router.use(userRoutes);
router.use(storyRoutes);
router.use(characterRoutes);
router.use(chapterRoutes);
router.use(sceneRoutes);
router.use(contributionRoutes);
router.use(participantRoutes);
router.use(joinRequestRoutes);
router.use(activityRoutes);
// [SECURITY] devRoutes (POST /dev/seed) n'est plus monté : le handler commençait par
// prisma.story.deleteMany({}) sans aucune authentification — destruction totale à distance.
// [BATTLE] masqué temporairement — repasser BATTLE_ENABLED à true pour réactiver
if (BATTLE_ENABLED) router.use(battleRoutes);
router.use(reportRoutes);
router.use(adminRoutes);
router.use(notificationRoutes);
router.use(aiRoutes);
router.use(worldRoutes);
router.use(gmRoutes);

export default router;
