import { clearGmState, generateGmSuggestion, selectGmMode, GmMode } from "./ai.service";

const SILENCE_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes
const CONTRIB_INTERVAL = 5; // toutes les 5 contributions

type EmitGmMessage = (sceneId: string, text: string) => void;

/** Minuteur de silence en cours, par scène. */
const silenceTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Un déclenchement automatique sans texte exploitable reste silencieux. */
async function intervene(sceneId: string, mode: GmMode, emit: EmitGmMessage): Promise<void> {
  const result = await generateGmSuggestion(sceneId, mode);
  if (result.status === "ok") emit(sceneId, result.text);
}

/**
 * Appelé à chaque nouvelle contribution dans une scène.
 * Gère les deux déclencheurs : compteur de contributions et silence.
 */
export async function onNewContribution(
  sceneId: string,
  contribCount: number,
  emitGmMessage: EmitGmMessage
): Promise<void> {
  // Déclencheur 2 — silence. Armé AVANT tout await : sinon deux contributions
  // rapprochées pourraient laisser un minuteur orphelin.
  const previous = silenceTimers.get(sceneId);
  if (previous) clearTimeout(previous);

  silenceTimers.set(
    sceneId,
    setTimeout(() => {
      silenceTimers.delete(sceneId);
      intervene(sceneId, "nudge", emitGmMessage).catch((err) =>
        console.error("[GM] échec du déclencheur de silence:", err)
      );
    }, SILENCE_THRESHOLD_MS)
  );

  // Déclencheur 1 — compteur de contributions
  if (contribCount % CONTRIB_INTERVAL === 0) {
    await intervene(sceneId, selectGmMode(contribCount), emitGmMessage);
  }
}

/** Nettoie l'état d'une scène terminée ou supprimée. */
export function cleanupScene(sceneId: string): void {
  const timer = silenceTimers.get(sceneId);
  if (timer) clearTimeout(timer);
  silenceTimers.delete(sceneId);
  clearGmState(sceneId);
}

export function cleanupScenes(sceneIds: string[]): void {
  sceneIds.forEach(cleanupScene);
}
