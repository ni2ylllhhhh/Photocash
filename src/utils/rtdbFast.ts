import { Database, ref, set } from "firebase/database";
import { Post, Story } from "../types";
import { generateAvatar } from "../utils";

/**
 * Normalizes a raw RTDB post entry safely, returning null for corrupted/empty entries
 * so a single bad record never crashes feed or profile rendering.
 */
export function normalizePostEntry(id: string, val: any): Post | null {
  if (!val || typeof val !== "object") return null;
  const authorId = String(val.authorId || "");
  const authorName = String(val.authorName || "Unknown user");
  return {
    id: String(val.id || id),
    authorId,
    authorName,
    authorUsername: String(val.authorUsername || "user"),
    authorPhoto:
      String(val.authorPhoto || "") || generateAvatar(authorName, authorId || id),
    caption: String(val.caption ?? ""),
    imageUrl: String(val.imageUrl || ""),
    createdAt: Number(val.createdAt) || 0,
    likes: val.likes && typeof val.likes === "object" ? val.likes : {},
    stars: val.stars ?? 0,
    starsCount:
      typeof val.starsCount === "number"
        ? val.starsCount
        : typeof val.stars === "number"
        ? val.stars
        : val.stars && typeof val.stars === "object"
        ? Object.keys(val.stars).length
        : 0,
    comments: val.comments && typeof val.comments === "object" ? val.comments : {},
  };
}

/**
 * Normalizes a raw RTDB story entry safely.
 */
export function normalizeStoryEntry(id: string, s: any, now = Date.now()): Story | null {
  if (!s || typeof s !== "object") return null;
  const imageUrl = String(s.imageUrl || "");
  if (!imageUrl) return null;
  const authorId = String(s.authorId || "");
  const authorName = String(s.authorName || "User");
  return {
    id: String(s.id || id),
    authorId,
    authorName,
    authorPhoto:
      String(s.authorPhoto || "") || generateAvatar(authorName, authorId || id),
    imageUrl,
    createdAt: Math.min(Number(s.createdAt) || 0, now),
  };
}

function cleanBaseUrl(dbUrl: string): string {
  return dbUrl.replace(/\/+$/, "");
}

function cleanPath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * Fast HTTPS REST read for the last N items ordered by $key.
 * Bypasses Firebase RTDB WebSocket handshake so mobile / WebView loads in < 800ms.
 */
export async function fetchRtdbLast<T = Record<string, any>>(
  dbUrl: string,
  path: string,
  limit: number,
  timeoutMs = 5000
): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const encodedOrderBy = encodeURIComponent('"$key"');
    const url = `${cleanBaseUrl(dbUrl)}/${cleanPath(
      path
    )}.json?orderBy=${encodedOrderBy}&limitToLast=${Math.max(1, Math.floor(limit))}`;
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data ?? null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Fast HTTPS REST read for a single RTDB node/path.
 */
export async function fetchRtdbNode<T = any>(
  dbUrl: string,
  path: string,
  timeoutMs = 4500
): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${cleanBaseUrl(dbUrl)}/${cleanPath(path)}.json`;
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data ?? null;
  } catch {
    return null;
  }
}

/**
 * Direct HTTPS REST PUT for fast RTDB writes without waiting on WebSocket backlog.
 */
export async function putRtdbNode(
  dbUrl: string,
  path: string,
  payload: any,
  timeoutMs = 8000
): Promise<void> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${cleanBaseUrl(dbUrl)}/${cleanPath(path)}.json`;
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`RTDB PUT HTTP ${res.status}`);
    }
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Races Firebase SDK `set()` against direct HTTPS RTDB `PUT` so publishing posts/stories
 * completes immediately even if the RTDB WebSocket is busy or slow.
 */
export async function writeRtdbFast(
  db: Database,
  dbUrl: string,
  path: string,
  sdkPayload: any,
  restPayload: any
): Promise<void> {
  const sdkPromise = set(ref(db, path), sdkPayload);
  const restPromise = putRtdbNode(dbUrl, path, restPayload, 8000);
  // Prevent unhandled rejection if the slower promise fails after Promise.any resolves
  sdkPromise.catch(() => {});
  restPromise.catch(() => {});
  await Promise.any([restPromise, sdkPromise]);
}
