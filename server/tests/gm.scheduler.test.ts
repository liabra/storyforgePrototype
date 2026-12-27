import { afterEach, beforeEach, expect, it, vi } from "vitest";

const runGmTurn = vi.hoisted(() => vi.fn());
vi.mock("../src/services/gm.service", () => ({ runGmTurn }));

import { cleanupScene, onNewContribution } from "../src/services/gm.scheduler";

const TWO_MINUTES = 2 * 60 * 1000;
const intervention = { id: "i", sceneId: "s", text: "Une cloche sonne.", createdAt: new Date() };
const emit = vi.fn();
const contribute = async (from: number, to: number) => {
  for (let n = from; n <= to; n++) await onNewContribution("s", n, emit);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  runGmTurn.mockReset().mockResolvedValue({ status: "ok", intervention });
});
afterEach(() => { cleanupScene("s"); vi.useRealTimers(); });

it("relit la scène toutes les 5 contributions, sans limite de longueur", async () => {
  await contribute(1, 40);
  expect(runGmTurn).toHaveBeenCalledTimes(8);
  expect(emit).toHaveBeenLastCalledWith(intervention);
});
it("relance une seule fois après 2 minutes de silence", async () => {
  await contribute(1, 3);
  await vi.advanceTimersByTimeAsync(3 * TWO_MINUTES);
  expect(runGmTurn.mock.calls).toEqual([["s", "silence"]]);
});
it("n'émet rien quand le MJ se tait", async () => {
  runGmTurn.mockResolvedValue({ status: "skipped", reason: "chose_silence" });
  await contribute(1, 5);
  expect(emit).not.toHaveBeenCalled();
});
it("survit à une panne pendant la relance", async () => {
  runGmTurn.mockRejectedValue(new Error("503"));
  await contribute(1, 1);
  await vi.advanceTimersByTimeAsync(TWO_MINUTES);
  expect(console.error).toHaveBeenCalled();
});
it("cleanupScene annule la relance", async () => {
  await contribute(1, 1);
  cleanupScene("s");
  await vi.advanceTimersByTimeAsync(TWO_MINUTES);
  expect(runGmTurn).not.toHaveBeenCalled();
});
