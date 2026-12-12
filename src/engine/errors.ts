/** Every problem reported to the user: syntax errors, unknown names, constraint violations... */
export class SqlError extends Error {
  override name = 'SqlError';
}
