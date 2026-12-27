import "dotenv/config";
import http from "http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { Server } from "socket.io";
import apiRoutes from "./routes/index";
import { initIO } from "./socket";
import { registerSocketHandlers } from "./socketHandlers";
import { errorHandler } from "./middleware/errorHandler";

// ── Origines autorisées
// En production : variable ALLOWED_ORIGINS="https://foo.railway.app,https://autre.domaine.com"
// En dev        : localhost:5173 par défaut
const ALLOWED_ORIGINS: string[] = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
  : ["http://localhost:5173"];

const corsOptions = {
  origin: ALLOWED_ORIGINS,
  credentials: true,
};

const app = express();

// Derrière le proxy Railway : nécessaire pour que le rate limiter
// clé sur l'IP réelle du client et non celle du proxy
app.set("trust proxy", 1);

app.use(helmet());
app.use(cors(corsOptions));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", message: "StoryForge API running" });
});

app.use("/api", apiRoutes);

// Middleware d'erreur global — doit être monté après toutes les routes
app.use(errorHandler);

// ── HTTP server (requis pour socket.io)
const httpServer = http.createServer(app);

// ── Socket.IO
const io = new Server(httpServer, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ["GET", "POST"],
    credentials: true,
  },
});

initIO(io);

registerSocketHandlers(io);

const PORT = process.env.PORT || 4000;

httpServer.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Allowed origins: ${ALLOWED_ORIGINS.join(", ")}`);
});
