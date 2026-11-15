import { timingSafeEqual } from "node:crypto";

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;

  const parts = header.split(" ");
  if (parts.length !== 2) return null;

  const [scheme, token] = parts;
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) return null;

  return token;
}

export function apiKeyMatches(provided: string, expected: string | undefined): boolean {
  if (!expected || !provided) return false;

  const actual = Buffer.from(provided);
  const wanted = Buffer.from(expected);
  if (actual.length !== wanted.length) return false;

  return timingSafeEqual(actual, wanted);
}
