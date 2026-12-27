import { GmInterventionView, GmTrigger, runGmTurn } from "./gm.service";

const SILENCE_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes
const CONTRIB_INTERVAL = 5; // le MJ relit la scène toutes les 5 contributions

type EmitIntervention = (intervention: GmInterventionView) => void;

/** Minuteur de silence en cours, par scène. */
const silenceTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Un tour sans intervention reste silencieux. */
async function play(sceneId: string, trigger: GmTrigger, emit: EmitIntervention): Promise<void> {
  const result = await runGmTurn(sceneId, trigger);
  if (result.status === "ok") emit(result.intervention);
}

/**
 * Appelé à chaque nouvelle contribution dans une scène.
 * Gère les deux déclencheurs : compteur de contributions et silence.
 */
export async function onNewContribution(
  sceneId: string,
  contribCount: number,
  emit: EmitIntervention
): Promise<void> {
  // Déclencheur 2 — silence. Armé AVANT tout await : sinon deux contributions
  // rapprochées pourraient laisser un minuteur orphelin.
  const previous = silenceTimers.get(sceneId);
  if (previous) clearTimeout(previous);

  silenceTimers.set(
    sceneId,
    setTimeout(() => {
      silenceTimers.delete(sceneId);
      play(sceneId, "silence", emit).catch((err) =>
        console.error("[GM] échec du déclencheur de silence:", err)
      );
    }, SILENCE_THRESHOLD_MS)
  );

  // Déclencheur 1 — compteur de contributions
  if (contribCount % CONTRIB_INTERVAL === 0) await play(sceneId, "interval", emit);
}

/** Nettoie l'état d'une scène terminée ou supprimée. */
export function cleanupScene(sceneId: string): void {
  const timer = silenceTimers.get(sceneId);
  if (timer) clearTimeout(timer);
  silenceTimers.delete(sceneId);
}

export function cleanupScenes(sceneIds: string[]): void {
  sceneIds.forEach(cleanupScene);
}
