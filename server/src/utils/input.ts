/**
 * Lecture stricte du body HTTP : seuls les champs déclarés passent vers Prisma.
 * Ne jamais transmettre req.body directement : un client pourrait y ajouter
 * storyId, userId, isArchived… (mass assignment).
 */

type Validator<T> = (value: unknown) => value is T;
type Schema = Record<string, Validator<unknown>>;
type Output<S extends Schema> = { [K in keyof S]?: S[K] extends Validator<infer T> ? T : never };

export const text: Validator<string | null> = (v): v is string | null => v === null || typeof v === "string";

export const requiredText: Validator<string> = (v): v is string => typeof v === "string" && v.trim().length > 0;

/** Texte non vide, limité en longueur. */
export const shortText =
  (max: number): Validator<string> =>
  (v): v is string => requiredText(v) && v.length <= max;

export const integer =
  (min: number, max: number): Validator<number> =>
  (v): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

export const oneOf =
  <const T extends string>(...values: T[]): Validator<T> =>
  (v): v is T => (values as unknown[]).includes(v);

/** Ignore les champs inconnus ; lève une erreur 400 si un champ connu est invalide. */
export function pickFields<S extends Schema>(body: unknown, schema: S): Output<S> {
  const source = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [field, isValid] of Object.entries(schema)) {
    if (source[field] === undefined) continue;
    if (!isValid(source[field])) {
      throw Object.assign(new Error(`Champ invalide : ${field}`), { status: 400 });
    }
    result[field] = source[field];
  }
  return result as Output<S>;
}
