import { useEffect, useState } from "react";
import { api } from "../api";
import type { GmNote, GmNoteKind, GmNoteStatus } from "../api";

interface Props {
  storyId: string;
  storyTitle: string;
  onClose: () => void;
}

const KINDS: Record<GmNoteKind, string> = {
  THREAD: "🧵 Fils ouverts",
  CONSEQUENCE: "⚖️ Conséquences en attente",
  PROMISE: "🤝 Promesses et dettes",
  OBJECT: "🗝️ Objets et lieux marquants",
  SEED: "🌱 Indices semés par le MJ",
};

const ink = { text: "#2c2116", muted: "#6b5a44", border: "rgba(75,35,5,0.22)" };
const button: React.CSSProperties = {
  minHeight: 36, padding: "0.35rem 0.75rem", fontSize: "0.8rem", cursor: "pointer", fontFamily: "inherit",
  background: "transparent", color: ink.text, border: `1px solid ${ink.border}`, borderRadius: 5,
};
const primary: React.CSSProperties = { ...button, background: "#3c1e6a", color: "#fff", borderColor: "#3c1e6a" };
const field: React.CSSProperties = {
  width: "100%", boxSizing: "border-box", padding: "0.5rem 0.6rem", fontSize: "1rem", fontFamily: "inherit",
  background: "#fffaf0", color: ink.text, border: `1px solid ${ink.border}`, borderRadius: 5,
};

/** Carnet secret du Maître du Jeu — réservé au propriétaire de l'histoire. */
export default function GmNotebook({ storyId, storyTitle, onClose }: Props) {
  const [revealed, setRevealed] = useState(false);
  const [notes, setNotes] = useState<GmNote[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const reveal = () => {
    setRevealed(true);
    setError(null);
    api.gm.listNotes(storyId).then(setNotes).catch((err: Error) => setError(err.message));
  };

  const save = async (id: string, data: { label?: string; detail?: string; status?: GmNoteStatus }) => {
    setError(null);
    try {
      const updated = await api.gm.updateNote(id, data);
      setNotes((prev) => prev?.map((n) => (n.id === id ? updated : n)) ?? null);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  };

  const open = notes?.filter((n) => n.status === "OPEN") ?? [];
  const closed = notes?.filter((n) => n.status !== "OPEN") ?? [];

  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 1100, background: "rgba(0,0,0,0.55)" }} />
      <div role="dialog" aria-modal="true" aria-labelledby="gm-notebook-title" style={{
        position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", zIndex: 1101,
        width: "92%", maxWidth: 560, maxHeight: "86vh", overflowY: "auto", boxSizing: "border-box",
        background: "#fcf4d7", color: ink.text, border: `1px solid ${ink.border}`, borderRadius: 12,
        padding: "1.25rem", fontFamily: "Georgia, serif",
      }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem", marginBottom: "0.75rem" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id="gm-notebook-title" style={{ margin: 0, fontSize: "1.15rem" }}>📓 Carnet du Maître du Jeu</h2>
            <p style={{ margin: "0.2rem 0 0", fontSize: "0.85rem", color: ink.muted, overflowWrap: "break-word" }}>{storyTitle}</p>
          </div>
          <button style={button} onClick={onClose} aria-label="Fermer le carnet">✕</button>
        </div>

        {error && <p role="alert" style={{ color: "#8b1a0a", fontSize: "0.88rem" }}>{error}</p>}

        {!revealed ? (
          <>
            <p style={{ lineHeight: 1.6, fontSize: "0.95rem" }}>
              <strong>Attention, spoilers.</strong> Ce carnet contient ce que le Maître du Jeu a retenu et ce qu'il prépare.
              Ouvre-le seulement si tu veux corriger une erreur. Toi seul peux le voir.
            </p>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <button style={primary} onClick={reveal}>Ouvrir le carnet</button>
              <button style={button} onClick={onClose}>Garder la surprise</button>
            </div>
          </>
        ) : notes === null ? (
          !error && <p style={{ color: ink.muted }}>Ouverture du carnet…</p>
        ) : notes.length === 0 ? (
          <p style={{ color: ink.muted, lineHeight: 1.6 }}>
            Le carnet est vide. Le Maître du Jeu le remplit toutes les 5 contributions, pendant que vous jouez.
          </p>
        ) : (
          <>
            {(Object.keys(KINDS) as GmNoteKind[]).map((kind) => {
              const group = open.filter((n) => n.kind === kind);
              return group.length > 0 && (
                <section key={kind} style={{ marginBottom: "1.1rem" }}>
                  <h3 style={{ margin: "0 0 0.4rem", fontSize: "0.92rem" }}>{KINDS[kind]}</h3>
                  {group.map((note) => <NoteRow key={note.id} note={note} onSave={save} />)}
                </section>
              );
            })}
            {closed.length > 0 && (
              <details>
                <summary style={{ cursor: "pointer", fontSize: "0.88rem", color: ink.muted, padding: "0.4rem 0" }}>
                  Notes closes ou écartées ({closed.length})
                </summary>
                {closed.map((note) => <NoteRow key={note.id} note={note} onSave={save} />)}
              </details>
            )}
          </>
        )}
      </div>
    </>
  );
}

interface RowProps {
  note: GmNote;
  onSave: (id: string, data: { label?: string; detail?: string; status?: GmNoteStatus }) => Promise<boolean>;
}

function NoteRow({ note, onSave }: RowProps) {
  const [draft, setDraft] = useState<{ label: string; detail: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (data: Parameters<RowProps["onSave"]>[1]) => {
    setBusy(true);
    if (await onSave(note.id, data)) setDraft(null);
    setBusy(false);
  };

  return (
    <div style={{ borderTop: `1px solid ${ink.border}`, padding: "0.65rem 0" }}>
      {draft ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
          <input style={field} aria-label="Titre de la note" maxLength={80} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
          <textarea style={{ ...field, minHeight: "5rem", resize: "vertical" }} aria-label="Détail de la note" maxLength={400} value={draft.detail} onChange={(e) => setDraft({ ...draft, detail: e.target.value })} />
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            <button style={primary} disabled={busy || !draft.label.trim() || !draft.detail.trim()} onClick={() => run(draft)}>Enregistrer</button>
            <button style={button} onClick={() => setDraft(null)}>Annuler</button>
          </div>
        </div>
      ) : (
        <>
          <strong style={{ fontSize: "0.95rem", overflowWrap: "break-word" }}>{note.label}</strong>
          <p style={{ margin: "0.2rem 0 0.3rem", fontSize: "0.92rem", lineHeight: 1.5, overflowWrap: "break-word" }}>{note.detail}</p>
          <p style={{ margin: "0 0 0.5rem", fontSize: "0.78rem", color: ink.muted }}>
            {[note.scene?.title && `Scène : ${note.scene.title}`, note.editedByOwner && "corrigée par toi",
              note.status === "RESOLVED" && "résolue", note.status === "DISMISSED" && "écartée"].filter(Boolean).join(" · ")}
          </p>
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            {note.status === "OPEN" ? (
              <>
                <button style={button} disabled={busy} onClick={() => setDraft({ label: note.label, detail: note.detail })}>Corriger</button>
                <button style={button} disabled={busy} onClick={() => run({ status: "RESOLVED" })}>Résolue</button>
                <button style={button} disabled={busy} onClick={() => run({ status: "DISMISSED" })}>Écarter</button>
              </>
            ) : (
              <button style={button} disabled={busy} onClick={() => run({ status: "OPEN" })}>Rouvrir</button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
