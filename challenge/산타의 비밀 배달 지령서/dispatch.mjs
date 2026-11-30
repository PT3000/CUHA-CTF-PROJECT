import { createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const deriveKey = promisify(scrypt);

// Publish the completed file atomically, including when two containers start together.
async function saveOnce(path, value) {
  const temp = path + "." + randomBytes(12).toString("hex");
  await writeFile(temp, value, { flag: "wx", mode: 0o600 });
  try {
    await link(temp, path);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  } finally {
    await unlink(temp);
  }
}

async function readSaved(path) {
  try { return await readFile(path, "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; return null; }
}

export async function sessionSecret(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.env.SANTA_SESSION_KEY) return process.env.SANTA_SESSION_KEY;
  const path = join(dir, "session.key");
  const existing = await readSaved(path);
  if (existing !== null) return existing;
  await saveOnce(path, randomBytes(32).toString("hex"));
  return readFile(path, "utf8");
}

function openEnvelope(seal, key) {
  const cipher = createDecipheriv("aes-256-gcm", key, Buffer.from(seal.iv, "hex"));
  cipher.setAuthTag(Buffer.from(seal.tag, "hex"));
  const first = cipher.update(Buffer.from(seal.body, "base64"));
  let last;
  try { last = cipher.final(); } catch { return null; }
  return JSON.parse(Buffer.concat([first, last]).toString("utf8"));
}

export async function openDispatch(dir) {
  const { first, seals } = JSON.parse(await readFile(new URL("./dispatch.json", import.meta.url), "utf8"));
  const letters = [first];
  const flags = [];
  function remember(i, entry) {
    if (flags[i]) return;
    letters[i].translation = entry.translation;
    flags[i] = entry.translation.match(/xmas\{[a-z0-9_]+\}/)[0];
    if (entry.next) letters[i + 1] = entry.next;
  }
  const keyPath = i => join(dir, "letter-" + (i + 1) + ".key");
  async function restore(count) {
    for (let i = flags.length; i < count; i++) {
      const saved = await readSaved(keyPath(i));
      if (saved === null) break;
      const entry = openEnvelope(seals[i], Buffer.from(saved, "hex"));
      if (!entry) throw Error("Saved key does not match the bundled letter.");
      remember(i, entry);
    }
    return Math.min(count, flags.length);
  }
  await restore(seals.length);
  async function match(answer, limit) {
    const known = flags.indexOf(answer);
    if (known >= 0) return known < limit ? known + 1 : 0;
    const i = flags.length;
    if (i >= limit || i >= seals.length || !/^xmas\{[a-z0-9_]+\}$/.test(answer)) return 0;
    const salt = Buffer.from(seals[i].salt, "hex");
    const key = await deriveKey(answer, salt, 32);
    const entry = openEnvelope(seals[i], key);
    if (!entry) return 0;
    await saveOnce(keyPath(i), key.toString("hex"));
    remember(i, entry);
    return i + 1;
  }
  return { letters, restore, match };
}
