-- CreateEnum
CREATE TYPE "GmPresence" AS ENUM ('OFF', 'DISCREET', 'PRESENT');

-- CreateEnum
CREATE TYPE "GmNoteKind" AS ENUM ('THREAD', 'OBJECT', 'PROMISE', 'CONSEQUENCE', 'SEED');

-- CreateEnum
CREATE TYPE "GmNoteStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- AlterTable
ALTER TABLE "Story" ADD COLUMN     "gmPresence" "GmPresence" NOT NULL DEFAULT 'DISCREET';

-- AlterTable
ALTER TABLE "Scene" ADD COLUMN     "gmReadUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "GmIntervention" (
    "id" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GmIntervention_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GmNote" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "sceneId" TEXT,
    "kind" "GmNoteKind" NOT NULL,
    "label" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "status" "GmNoteStatus" NOT NULL DEFAULT 'OPEN',
    "editedByOwner" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GmNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GmIntervention_sceneId_createdAt_idx" ON "GmIntervention"("sceneId", "createdAt");

-- CreateIndex
CREATE INDEX "GmNote_storyId_status_updatedAt_idx" ON "GmNote"("storyId", "status", "updatedAt");

-- AddForeignKey
ALTER TABLE "GmIntervention" ADD CONSTRAINT "GmIntervention_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GmNote" ADD CONSTRAINT "GmNote_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GmNote" ADD CONSTRAINT "GmNote_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE SET NULL ON UPDATE CASCADE;
