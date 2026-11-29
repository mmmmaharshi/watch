import { json } from "./http";

// The edge answers 429 past this.
export const MAX_TRACKED_IPS = 10_000;

export function createRateLimiter(
  windowMs: number,
  maxAttempts: number,
  now: () => number = Date.now,
) {
  // GCRA: one number per address, O(1) per check, no sweep.
  const tat = new Map<string, number>();
  const emissionInterval = windowMs / maxAttempts;

  return function isLimited(ip: string): boolean {
    const at = now();
    let arrival = tat.get(ip);
    if (arrival !== undefined && arrival < at) {
      tat.delete(ip);
      arrival = undefined;
    }
    const theoretical = Math.max(at, arrival ?? at) + emissionInterval;
    if (theoretical - at > windowMs) {
      return true;
    }
    if (arrival === undefined && tat.size >= MAX_TRACKED_IPS) {
      const oldest = tat.keys().next().value;
      if (oldest !== undefined) {
        tat.delete(oldest);
      }
    }
    tat.set(ip, theoretical);
    return false;
  };
}

export const isLimited = createRateLimiter(15 * 60 * 1000, 100);

export function clientIp(req: Request): string {
  // Cloudflare sets cf-connecting-ip at the edge, so a caller cannot forge it.
  const direct = req.headers.get("cf-connecting-ip")?.trim();
  if (direct) {
    return direct;
  }
  // Behind another proxy, the last forwarded entry is the one that proxy
  // appended. Earlier entries are caller-supplied and untrusted.
  const forwarded = req.headers.get("x-forwarded-for")?.split(",");
  const last = forwarded?.at(-1)?.trim();
  return last || "unknown";
}

export const limitResponse = (
  req: Request,
  limited: (ip: string) => boolean = isLimited,
): Response | null => (limited(clientIp(req)) ? json({ error: "Too many requests" }, 429) : null);
