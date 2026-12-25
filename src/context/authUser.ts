/**
 * @fileoverview Tells which user a Convex Auth token belongs to.
 *
 * @module authUser
 */

/** The token's subject is `<user id>|<session id>`. */
export function userIdFromToken(token: string): string {
  const claims = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return (JSON.parse(atob(claims)) as { sub: string }).sub.split('|')[0];
}
