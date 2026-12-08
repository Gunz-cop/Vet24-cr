import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";

export const LAB_HOST = "laboratorio.vet24cr.com";
const issuerPattern = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;

export function createLabAccess(issuer: string, audience: string, fetchKeys?: typeof fetch) {
  if (!issuerPattern.test(issuer) || !/^[a-f0-9]{64}$/.test(audience)) return null;
  const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer), { timeoutDuration: 3000, [customFetch]: fetchKeys });
  return async (token: string) => {
    const { payload } = await jwtVerify(token, keys, {
      issuer, audience, algorithms: ["RS256"], requiredClaims: ["exp", "iat", "sub"],
    });
    return typeof payload.sub === "string" && payload.sub.length > 0;
  };
}

export async function labRequestAllowed(
  request: Request,
  mode: string | undefined,
  verify?: ((token: string) => Promise<boolean>) | null,
): Promise<boolean> {
  const url = new URL(request.url);
  if (mode === "local") return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (mode !== "access" || url.origin !== `https://${LAB_HOST}` || !verify) return false;
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || token.length > 8192) return false;
  try {
    return await verify(token);
  } catch {
    return false;
  }
}
