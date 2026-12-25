/**
 * Run identifiers - the single source of truth.
 *
 * This regex previously existed in five places: storage.getRunPath,
 * storage.listRuns, the blob-prefix matcher in storage, validation.validateRunId,
 * and the artifact catch-all route. Changing the id format meant finding all
 * five, and the blob variant embedded the same pattern in a different shape so
 * it could silently drift from the others.
 *
 * The blob prefix is now DERIVED from the same body string, so it cannot.
 */

const RUN_ID_BODY = String.raw`\d{8}_\d{6}|test_[A-Za-z0-9_]{1,32}`;

export const RUN_ID_RE = new RegExp(`^(?:${RUN_ID_BODY})$`);

/** Matches `runs/<id>/` at the start of a blob pathname. */
export const RUN_BLOB_PREFIX_RE = new RegExp(`^runs/(${RUN_ID_BODY})/`);
