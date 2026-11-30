let developmentSecret;

export function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET is required");
  return developmentSecret ??= crypto.randomUUID() + crypto.randomUUID();
}
