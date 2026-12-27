/**
 * Champs d'un utilisateur visibles par les autres joueurs.
 * Ne JAMAIS y ajouter email : ces données partent vers des lecteurs anonymes.
 */
export const publicUserSelect = {
  select: { id: true, displayName: true, pseudonym: true, color: true },
} as const;
