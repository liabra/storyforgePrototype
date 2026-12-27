/** Carnet du Maître du Jeu : lecture, et application des changements proposés par l'IA. */

import prisma from "../prisma/client";
import { GmNoteKind, GmNoteStatus, Prisma } from "../generated/prisma/client";
import { moderateText } from "./moderation.service";
import { NOTE_KINDS } from "./gm.prompt";

/** Notes ouvertes montrées au MJ : borne le coût de chaque appel. */
const MAX_OPEN_NOTES = 40;
const MAX_NEW_NOTES = 4;
export const LABEL_MAX = 80;
export const DETAIL_MAX = 400;

export interface NotebookNote {
  id: string;
  kind: GmNoteKind;
  label: string;
  detail: string;
  editedByOwner: boolean;
}

/** open : référencées N1, N2… dans le prompt, pour que l'IA ne manipule aucun identifiant réel. */
export interface Notebook {
  open: NotebookNote[];
  /** Libellés résolus ou écartés, à ne pas recréer. */
  closedLabels: string[];
}

export interface NoteChanges {
  create: { kind: GmNoteKind; label: string; detail: string }[];
  update: { id: string; detail: string }[];
  resolve: string[];
}

export async function loadNotebook(storyId: string): Promise<Notebook> {
  const [open, closed] = await Promise.all([
    prisma.gmNote.findMany({
      where: { storyId, status: GmNoteStatus.OPEN },
      orderBy: { updatedAt: "desc" },
      take: MAX_OPEN_NOTES,
      select: { id: true, kind: true, label: true, detail: true, editedByOwner: true },
    }),
    prisma.gmNote.findMany({
      where: { storyId, status: { not: GmNoteStatus.OPEN } },
      orderBy: { updatedAt: "desc" },
      take: 30,
      select: { label: true },
    }),
  ]);
  return { open, closedLabels: closed.map((n) => n.label) };
}

export function formatNotebook({ open, closedLabels }: Notebook): string {
  const lines = open.map(
    (n, i) => `N${i + 1} [${n.kind}] ${n.label} — ${n.detail}${n.editedByOwner ? " (fixé par le propriétaire)" : ""}`
  );
  return [
    lines.length ? lines.join("\n") : "(vide)",
    closedLabels.length ? `Closes ou écartées, à ne pas recréer : ${closedLabels.join(" ; ")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

const clean = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

const key = (label: string) =>
  label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** La réponse de l'IA n'est jamais fiable : tout est borné, filtré et rapproché du carnet réel. */
export function parseNoteChanges(raw: Record<string, unknown>, notebook: Notebook): NoteChanges {
  const byRef = new Map(notebook.open.map((n, i) => [`N${i + 1}`, n]));
  const byLabel = new Map(notebook.open.map((n) => [key(n.label), n]));
  const closed = new Set(notebook.closedLabels.map(key));

  const resolve = new Set<string>();
  for (const ref of list(raw.resolved)) {
    const note = typeof ref === "string" ? byRef.get(ref.trim()) : undefined;
    if (note) resolve.add(note.id);
  }

  const update = new Map<string, string>();
  const proposeUpdate = (note: NotebookNote | undefined, detail: string) => {
    if (note && detail && !note.editedByOwner && !resolve.has(note.id) && detail !== note.detail) {
      update.set(note.id, detail);
    }
  };
  for (const item of list(raw.updates) as Record<string, unknown>[]) {
    const detail = clean(item?.detail, DETAIL_MAX);
    if (moderateText(detail).isAllowed) proposeUpdate(byRef.get(clean(item?.ref, 5)), detail);
  }

  const create: NoteChanges["create"] = [];
  const seen = new Set<string>();
  for (const item of list(raw.notes).slice(0, MAX_NEW_NOTES) as Record<string, unknown>[]) {
    const kind = item?.kind as GmNoteKind;
    const label = clean(item?.label, LABEL_MAX);
    const detail = clean(item?.detail, DETAIL_MAX);
    const k = key(label);
    if (!NOTE_KINDS.includes(kind) || !k || !detail || closed.has(k) || seen.has(k)) continue;
    if (!moderateText(`${label} ${detail}`).isAllowed) continue;
    seen.add(k);
    const existing = byLabel.get(k);
    if (existing) proposeUpdate(existing, detail);
    else create.push({ kind, label, detail });
  }

  return { create, update: [...update].map(([id, detail]) => ({ id, detail })), resolve: [...resolve] };
}

/** Écritures à inclure dans la transaction du tour. Les notes modifiées entre-temps par le propriétaire priment. */
export function noteWrites(
  storyId: string,
  sceneId: string,
  changes: NoteChanges
): Prisma.PrismaPromise<unknown>[] {
  const writes: Prisma.PrismaPromise<unknown>[] = changes.update.map(({ id, detail }) =>
    prisma.gmNote.updateMany({ where: { id, status: GmNoteStatus.OPEN, editedByOwner: false }, data: { detail } })
  );
  if (changes.create.length) {
    writes.push(prisma.gmNote.createMany({ data: changes.create.map((n) => ({ ...n, storyId, sceneId })) }));
  }
  if (changes.resolve.length) {
    writes.push(
      prisma.gmNote.updateMany({
        where: { id: { in: changes.resolve }, status: GmNoteStatus.OPEN },
        data: { status: GmNoteStatus.RESOLVED },
      })
    );
  }
  return writes;
}

// ── Gestion par le propriétaire ───────────────────────────────────────────────

const OWNER_VIEW = {
  id: true, kind: true, label: true, detail: true, status: true, editedByOwner: true, updatedAt: true,
  scene: { select: { title: true } },
} as const;

export const listNotes = (storyId: string) =>
  prisma.gmNote.findMany({ where: { storyId }, orderBy: { updatedAt: "desc" }, take: 300, select: OWNER_VIEW });

export const getNoteStoryId = async (id: string): Promise<string | null> =>
  (await prisma.gmNote.findUnique({ where: { id }, select: { storyId: true } }))?.storyId ?? null;

export const updateNote = (id: string, data: { label?: string; detail?: string; status?: GmNoteStatus }) =>
  prisma.gmNote.update({
    where: { id },
    // Un simple changement de statut ne fige pas le texte
    data: { ...data, ...(data.label !== undefined || data.detail !== undefined ? { editedByOwner: true } : {}) },
    select: OWNER_VIEW,
  });
