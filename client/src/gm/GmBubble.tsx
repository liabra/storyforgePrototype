interface Props {
  text: string;
  /** Présent uniquement si l'utilisateur peut retirer l'intervention. */
  onDelete?: () => void;
}

/** Intervention du Maître du Jeu, au fil de la scène. */
export default function GmBubble({ text, onDelete }: Props) {
  return (
    <div style={{
      margin: "0.75rem 0", padding: "0.85rem 1rem", borderRadius: 7,
      background: "rgba(40,20,5,0.78)", border: "1px solid rgba(192,160,96,0.45)", borderLeft: "3px solid #c0a060",
      display: "flex", alignItems: "flex-start", gap: "0.65rem",
    }}>
      <span aria-hidden style={{ fontSize: "1.1rem", flexShrink: 0, lineHeight: 1.4 }}>🎭</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.08em", color: "#d8bb7c", textTransform: "uppercase", marginBottom: "0.3rem" }}>
          Maître du jeu
        </div>
        <p style={{ margin: 0, fontStyle: "italic", color: "rgba(255,240,200,0.95)", fontSize: "0.92rem", lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "break-word" }}>
          {text}
        </p>
      </div>
      {onDelete && (
        <button
          onClick={onDelete}
          title="Retirer cette intervention"
          aria-label="Retirer cette intervention"
          style={{ background: "none", border: "none", cursor: "pointer", color: "rgba(216,187,124,0.8)", fontSize: "0.85rem", padding: "0.3rem 0.4rem", lineHeight: 1 }}
        >
          ✕
        </button>
      )}
    </div>
  );
}
