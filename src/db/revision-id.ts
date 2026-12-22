import { monotonicFactory } from 'ulid';

/**
 * ⛔ The id of a revision, and each is greater than the one before.
 *
 * "How far behind is the Chinese" and "is this still the version I was shown" both ask which
 * revision came later, by id. Two plain ULIDs made in the same millisecond sort at RANDOM: a
 * test failed once in dozens of runs, and that was why.
 */
export const revisionId = monotonicFactory();
