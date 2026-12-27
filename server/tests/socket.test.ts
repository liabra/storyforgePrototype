import { createServer } from "http";
import { AddressInfo } from "net";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { io as connect, Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  story: { findUnique: vi.fn() },
  scene: { findUnique: vi.fn() },
  storyParticipant: { findUnique: vi.fn() },
}));
vi.mock("../src/prisma/client", () => ({ default: prisma }));

import { registerSocketHandlers } from "../src/socketHandlers";

const SECRET = "secret-de-test";
let io: Server;
let clients: Socket[];

async function client(userId?: string, secret = SECRET): Promise<Socket> {
  const { port } = io.httpServer.address() as AddressInfo;
  const token = userId && jwt.sign({ userId }, secret);
  const socket = connect(`http://localhost:${port}`, { auth: { token }, transports: ["websocket"], forceNew: true });
  clients.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.on("connect", resolve);
    socket.on("connect_error", reject);
  });
  return socket;
}
const next = <T>(s: Socket, event: string) => new Promise<T>((r) => s.once(event, r));
const settle = () => new Promise((r) => setTimeout(r, 80));

beforeEach(async () => {
  vi.stubEnv("JWT_SECRET", SECRET);
  vi.spyOn(console, "log").mockImplementation(() => {});
  clients = [];
  prisma.user.findUnique.mockImplementation(async ({ where }: any) => ({
    displayName: `Nom-${where.id}`, pseudonym: null, color: null,
  }));
  prisma.scene.findUnique.mockResolvedValue({ storyId: "st", openingLine: null, contributions: [] });
  prisma.story.findUnique.mockResolvedValue({ visibility: "PRIVATE" });
  // alice et bob participent, mallory non
  prisma.storyParticipant.findUnique.mockImplementation(async ({ where }: any) =>
    ["alice", "bob"].includes(where.storyId_userId.userId) ? { id: "p" } : null);

  const http = createServer();
  io = new Server(http);
  registerSocketHandlers(io);
  await new Promise<void>((r) => http.listen(0, r));
});
afterEach(async () => {
  clients.forEach((c) => c.disconnect());
  await io.close();
});

describe("identité Socket.IO", () => {
  it.each([
    ["anonyme", undefined, SECRET],
    ["avec un jeton falsifié", "alice", "mauvais-secret"],
    ["connecté sous un autre compte", "mallory", SECRET],
  ])("un client %s ne reçoit pas les notifications d'alice", async (_label, userId, secret) => {
    const attacker = await client(userId, secret);
    const received = vi.fn();
    attacker.on("notification:new", received);
    attacker.emit("presence:identify", { userId: "alice", username: "Alice" });
    await settle();
    io.to("user:alice").emit("notification:new", { message: "privé" });
    await settle();
    expect(received).not.toHaveBeenCalled();
  });

  it("alice reçoit bien ses propres notifications", async () => {
    const alice = await client("alice");
    alice.emit("presence:identify", {});
    await settle();
    const notification = next(alice, "notification:new");
    io.to("user:alice").emit("notification:new", { message: "privé" });
    expect(await notification).toEqual({ message: "privé" });
  });
});

describe("accès aux scènes", () => {
  it("refuse une scène privée à un non-participant", async () => {
    const mallory = await client("mallory");
    const denied = next(mallory, "access:denied");
    mallory.emit("scene:join", { sceneId: "sc" });
    expect(await denied).toEqual({ scope: "scene", sceneId: "sc" });
  });

  it("diffuse la frappe et la présence avec l'identité du serveur, pas celle du client", async () => {
    const [alice, bob] = [await client("alice"), await client("bob")];
    for (const s of [alice, bob]) {
      s.emit("presence:identify", { userId: "autre", username: "Usurpé" });
      s.emit("scene:join", { sceneId: "sc" });
    }
    await settle();

    const typing = next(bob, "typing:start");
    alice.emit("typing:start", { sceneId: "sc", userId: "bob", username: "Usurpé" });
    expect(await typing).toEqual({ sceneId: "sc", userId: "alice", username: "Nom-alice" });

    const presence = next<any>(bob, "scene:presence:update");
    alice.emit("presence:scene:join", { sceneId: "sc", storyId: "autre-histoire" });
    expect((await presence).users).toEqual([{ userId: "alice", username: "Nom-alice", color: null }]);
  });

  it("ignore la frappe et la présence d'un non-participant", async () => {
    const [alice, mallory] = [await client("alice"), await client("mallory")];
    alice.emit("scene:join", { sceneId: "sc" });
    mallory.emit("presence:identify", {});
    await settle();
    const received = vi.fn();
    alice.on("typing:start", received);
    alice.on("scene:presence:update", received);
    mallory.emit("typing:start", { sceneId: "sc" });
    mallory.emit("presence:scene:join", { sceneId: "sc" });
    await settle();
    expect(received).not.toHaveBeenCalled();
  });

  it("résiste aux messages malformés", async () => {
    const alice = await client("alice");
    for (const e of ["story:join", "scene:join", "scene:leave", "typing:start", "presence:scene:join", "presence:scene:leave"]) {
      alice.emit(e);
      alice.emit(e, null);
      alice.emit(e, { sceneId: { $ne: 1 } });
    }
    await settle();
    expect(alice.connected).toBe(true);
  });
});
