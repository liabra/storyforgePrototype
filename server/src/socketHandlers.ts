import { Server, Socket } from "socket.io";
import jwt from "jsonwebtoken";
import * as presence from "./presence";
import prisma from "./prisma/client";
import { getStoryIdByScene } from "./services/participant.service";
import { checkStoryReadAccess } from "./services/story.service";

/** Identité établie par le serveur. Absente = visiteur anonyme. */
interface SocketIdentity {
  userId: string;
  username: string;
  color: string | null;
}

/**
 * Décode le JWT s'il est fourni, sans jamais bloquer la connexion
 * (token absent ou invalide = anonyme). Le nom affiché vient de la base,
 * jamais du client.
 */
async function resolveIdentity(token: unknown): Promise<SocketIdentity | null> {
  const secret = process.env.JWT_SECRET;
  if (typeof token !== "string" || !secret) return null;

  let userId: string;
  try {
    userId = (jwt.verify(token, secret) as { userId: string }).userId;
  } catch {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { displayName: true, pseudonym: true, color: true },
  });
  if (!user) return null;
  return { userId, username: user.displayName ?? user.pseudonym ?? "Joueur", color: user.color };
}

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0;

const canRead = async (storyId: string, userId?: string): Promise<boolean> =>
  (await checkStoryReadAccess(storyId, userId)) === "ok";

export function registerSocketHandlers(io: Server): void {
  io.use(async (socket, next) => {
    try {
      const identity = await resolveIdentity(socket.handshake.auth?.token);
      if (identity) socket.data.identity = identity;
      next();
    } catch (err) {
      console.error("[socket] échec d'identification:", err);
      next(new Error("Identification impossible"));
    }
  });

  io.on("connection", (socket) => onConnection(io, socket));
}

function onConnection(io: Server, socket: Socket): void {
  const identity = socket.data.identity as SocketIdentity | undefined;
  console.log(`[socket] connected: ${socket.id}`);

  /** Diffuse la présence d'une scène à la scène et aux cartes de l'histoire. */
  const broadcastScenePresence = (sceneId: string, storyId = presence.getStoryIdForScene(sceneId)) => {
    const payload = { sceneId, users: presence.getScenePresence(sceneId) };
    io.to(`scene:${sceneId}`).emit("scene:presence:update", payload);
    if (storyId) io.to(`story:${storyId}`).emit("scene:presence:update", payload);
  };

  // ── Room story (structure narrative en live + présence snapshot)
  socket.on("story:join", async (payload?: { storyId?: unknown }) => {
    const storyId = payload?.storyId;
    if (!isId(storyId)) return;
    try {
      if (!(await canRead(storyId, identity?.userId))) {
        socket.emit("access:denied", { scope: "story", storyId });
        return;
      }
      socket.join(`story:${storyId}`);
      socket.emit("story:presence:snapshot", {
        storyId,
        snapshot: presence.getStoryPresenceSnapshot(storyId),
      });
    } catch (err) {
      console.error("[socket] story:join — échec de vérification d'accès:", err);
    }
  });

  socket.on("story:leave", (payload?: { storyId?: unknown }) => {
    if (isId(payload?.storyId)) socket.leave(`story:${payload.storyId}`);
  });

  // ── Rooms scènes
  socket.on("scene:join", async (payload?: { sceneId?: unknown }) => {
    const sceneId = payload?.sceneId;
    if (!isId(sceneId)) return;
    try {
      // Autorisation AVANT de rejoindre et AVANT tout envoi de contenu
      const storyId = await getStoryIdByScene(sceneId);
      if (!storyId || !(await canRead(storyId, identity?.userId))) {
        socket.emit("access:denied", { scope: "scene", sceneId });
        return;
      }
      socket.join(`scene:${sceneId}`);

      // Envoyer la graine d'ouverture si la scène est vide et en a une
      const sceneData = await prisma.scene.findUnique({
        where: { id: sceneId },
        select: { openingLine: true, contributions: { take: 1, select: { id: true } } },
      });
      if (sceneData?.openingLine && sceneData.contributions.length === 0) {
        socket.emit("gm_intervention", { text: sceneData.openingLine });
      }
    } catch (err) {
      console.error("[socket] scene:join — échec:", err);
    }
  });

  socket.on("scene:leave", (payload?: { sceneId?: unknown }) => {
    if (isId(payload?.sceneId)) socket.leave(`scene:${payload.sceneId}`);
  });

  // ── Rooms battle
  socket.on("battle:join", (payload?: { battleId?: unknown }) => {
    if (isId(payload?.battleId)) socket.join(`battle:${payload.battleId}`);
  });

  socket.on("battle:leave", (payload?: { battleId?: unknown }) => {
    if (isId(payload?.battleId)) socket.leave(`battle:${payload.battleId}`);
  });

  // ── Typing : réservé aux joueurs connectés, dans une scène déjà autorisée
  // (être dans la room prouve que scene:join a vérifié l'accès)
  for (const event of ["typing:start", "typing:stop"] as const) {
    socket.on(event, (payload?: { sceneId?: unknown }) => {
      const sceneId = payload?.sceneId;
      if (!identity || !isId(sceneId) || !socket.rooms.has(`scene:${sceneId}`)) return;
      socket.to(`scene:${sceneId}`).emit(event, {
        sceneId,
        userId: identity.userId,
        username: identity.username,
      });
    });
  }

  // ── Présence globale : l'identité déclarée par le client est ignorée
  socket.on("presence:identify", () => {
    if (!identity) return;
    presence.identify(socket.id, identity.userId, identity.username, identity.color);
    // Room personnelle : reçoit notifications et invitations privées
    socket.join(`user:${identity.userId}`);
    io.emit("presence:update", { count: presence.getOnlineCount() });
  });

  // ── Présence par scène
  // wantedScenes évite un « fantôme » si le joueur quitte pendant la vérification d'accès
  const wantedScenes = new Set<string>();

  socket.on("presence:scene:join", async (payload?: { sceneId?: unknown }) => {
    const sceneId = payload?.sceneId;
    if (!identity || !isId(sceneId)) return;
    wantedScenes.add(sceneId);
    try {
      const storyId = await getStoryIdByScene(sceneId);
      if (!storyId || !(await canRead(storyId, identity.userId))) return;
      if (!wantedScenes.has(sceneId) || !socket.connected) return;
      presence.joinScene(socket.id, sceneId, storyId);
      broadcastScenePresence(sceneId, storyId);
    } catch (err) {
      console.error("[socket] presence:scene:join — échec:", err);
    }
  });

  socket.on("presence:scene:leave", (payload?: { sceneId?: unknown }) => {
    const sceneId = payload?.sceneId;
    if (!identity || !isId(sceneId)) return;
    wantedScenes.delete(sceneId);
    presence.leaveScene(socket.id, sceneId);
    broadcastScenePresence(sceneId);
  });

  // ── Déconnexion
  socket.on("disconnect", (reason) => {
    console.log(`[socket] disconnected: ${socket.id} (${reason})`);
    const { sceneIds } = presence.disconnect(socket.id);
    io.emit("presence:update", { count: presence.getOnlineCount() });
    sceneIds.forEach((sceneId) => broadcastScenePresence(sceneId));
  });
}
