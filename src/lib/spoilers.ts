/**
 * The reader's "show the whole book" choices, per book, kept while the app is open. The timeline and the
 * character profiles hide what comes after the reader's place until they ask; the revision pack follows
 * the same choices, so it never shows what the screen hides.
 */
export const wholeTimeline = new Set<string>();
export const wholePeople = new Set<string>();
