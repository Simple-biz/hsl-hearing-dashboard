/**
 * SQL that puts one comment (a JSON object string, in the bind parameter
 * `param`) at the top of `mr_rfc.comments`, newest first, inside the UPDATE
 * itself, so a comment saved at the same moment is never lost. A plain-text
 * comment from an old import is kept as a note under the new one. A null
 * parameter leaves the comments as they are.
 * Used by the comment window, the edit form and the RFC import. With
 * `skipIfStored` (the import), a comment whose text is already in the
 * thread is not added again, so re-importing a sheet adds nothing. [HSLD-13-ST73]
 */
export function rfcPrependCommentSql(param: string, skipIfStored = false): string {
  const stored = skipIfStored
    ? `
    WHEN comments LIKE '[{%' AND EXISTS (
      SELECT 1 FROM json_array_elements(comments::json) e
       WHERE e->>'content' = (${param}::json->>'content')) THEN comments`
    : "";
  return `CASE
    WHEN ${param}::text IS NULL THEN comments${stored}
    WHEN comments IS NULL OR comments = '' OR comments = '[]' THEN ('[' || ${param} || ']')
    WHEN comments LIKE '[{%' THEN ('[' || ${param} || ',' || substring(comments from 2))
    ELSE ('[' || ${param} || ',' || json_build_object('author', 'Import', 'date', NULL, 'content', comments)::text || ']')
  END`;
}
