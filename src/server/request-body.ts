import { AppError, holdsNul } from "./db";

// Request bodies for the apps' actions (docs/data-and-access.md#api-actions)
// and the member API's writes (docs/data-and-access.md#member-api-writes).

// The most bytes a JSON request body may hold, unless its route takes more.
export const jsonLimit = 16_000;

// A request's body, refused with 413 once it passes `limit` bytes. A request
// without one is refused, unless `optional`, which reads it as empty.
export async function readBody(
  request: Request,
  limit: number,
  { optional = false } = {},
) {
  const reader = request.body?.getReader();
  if (!reader) {
    if (optional) return Buffer.alloc(0);
    throw new AppError("A request body is required.");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new AppError("Request too large.", 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

// A request's JSON body: an object of at most `limit` bytes without U+0000
// in any key or string (400 or 413), which PostgreSQL text can't hold. With
// `optional`, a request without a body, or with an empty one, reads as {}.
export async function jsonBody(
  request: Request,
  { optional = false, limit = jsonLimit } = {},
) {
  const bytes = await readBody(request, limit, { optional });
  if (optional && !bytes.length) return {};
  try {
    const parsed = JSON.parse(bytes.toString());
    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      holdsNul(parsed)
    )
      throw new Error("Expected an object without U+0000");
    return parsed as Record<string, unknown>;
  } catch {
    throw new AppError("Invalid request.");
  }
}
