import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { clipAudio } from './clip-audio.mjs';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mediaDirectory = resolve(project, 'media');
const credits = JSON.parse(await readFile(resolve(mediaDirectory, 'credits.json'), 'utf8'));
const excludeIndex = process.argv.indexOf('--exclude');
const excluded = new Set(excludeIndex >= 0 ? process.argv[excludeIndex + 1]?.split(',').map(Number) : []);
const failures = [];
const option = name => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const toolDirectory = resolve(project, '.local', 'tools', 'ffmpeg-9.0.2-essentials_build', 'bin');
const localFfmpeg = resolve(toolDirectory, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const localFfprobe = resolve(toolDirectory, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
const ffmpeg = option('--ffmpeg') ?? (await stat(localFfmpeg).catch(() => null) ? localFfmpeg : 'ffmpeg');
const ffprobe = option('--ffprobe') ?? (await stat(localFfprobe).catch(() => null) ? localFfprobe : 'ffprobe');
await mkdir(mediaDirectory, { recursive: true });

for (const track of credits) {
  if (excluded.has(track.id)) {
    console.log(`Track ${track.id}: excluded from this run`);
    continue;
  }
  try {
    const target = resolve(mediaDirectory, track.file);
    if (dirname(target) !== mediaDirectory) throw new Error('Unsafe media path');
    if (await stat(target).then(item => item.size > 1024).catch(() => false)) {
      console.log(`Track ${track.id}: already downloaded`);
      continue;
    }
    if (track.generationScript) {
      if (track.generationScript.endsWith('clip-audio.mjs')) {
        throw new Error(`Download the authorized original manually, then run: node scripts/clip-audio.mjs --input "OFFICIAL_SOURCE_FILE" --output "media/${track.file}" --start ${track.originalStartSeconds ?? 0} --duration ${track.durationSeconds}`);
      }
      throw new Error(`Generated audio is missing. Recreate it with: node ${track.generationScript}`);
    }
    if (!track.downloadUrl) throw new Error('Download the authorized original manually, then prepare its excerpt with scripts/clip-audio.mjs.');
    const url = new URL(track.downloadUrl);
    if (url.protocol !== 'https:' || !['upload.wikimedia.org', 'imslp.org'].includes(url.hostname)) {
      throw new Error('Only the reviewed Wikimedia or original IMSLP source is accepted by this helper');
    }
    const clip = track.originalStartSeconds !== undefined;
    const sourcesDirectory = resolve(project, '.local', 'audio-sources');
    const source = resolve(sourcesDirectory, `track-${String(track.id).padStart(2, '0')}-original${track.file.slice(track.file.lastIndexOf('.'))}`);
    let bytes = clip ? await readFile(source).catch(error => { if (error.code === 'ENOENT') return null; throw error; }) : null;
    if (!bytes) {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'SoundEscapeCTF/1.0 (local licensed audio preparation)' },
        signal: AbortSignal.timeout(90_000)
      });
      if (!response.ok) throw new Error(`Track ${track.id}: download failed (${response.status})`);
      bytes = Buffer.from(await response.arrayBuffer());
      if (response.headers.get('content-type')?.includes('text/html')) {
        console.error(`Track ${track.id}: received HTML from ${response.url}; ${bytes.toString('utf8', 0, 500).replace(/\s+/g, ' ')}`);
        throw new Error('The source did not return an audio file; no verification or download restriction was bypassed');
      }
    }
    if (bytes.length < 1024 || bytes.length > 30 * 1024 * 1024) throw new Error('Unexpected audio file size');
    if (track.file.endsWith('.ogg') && bytes.toString('ascii', 0, 4) !== 'OggS') throw new Error('Expected Ogg audio');
    if (track.file.endsWith('.mp3') && bytes.toString('ascii', 0, 3) !== 'ID3' && bytes[0] !== 0xff) throw new Error('Expected MP3 audio');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (clip) {
      await mkdir(sourcesDirectory, { recursive: true });
      if (!await stat(source).catch(() => null)) await writeFile(source, bytes, { flag: 'wx' });
      const result = await clipAudio({
        input: source, output: target, start: track.originalStartSeconds,
        duration: track.durationSeconds, ffmpeg, ffprobe,
      metadata: { title: `${track.id}단계 음원`, artist: track.author, copyright: `${track.license}; ${track.licenseUrl}`, comment: `${track.sourceUrl}; ${track.edited}` }
      });
      console.log(`Track ${track.id}: prepared ${result.durationSeconds}s / ${result.bytes} bytes; source SHA-256 ${sha256}`);
    } else {
      await writeFile(target, bytes, { flag: 'wx' });
      console.log(`Track ${track.id}: ${bytes.length} bytes; SHA-256 ${sha256}`);
    }
  } catch (error) {
    failures.push(track.id);
    console.error(`Track ${track.id}: ${error.message}`);
  }
}

if (failures.length) {
  console.error(`Not downloaded: tracks ${failures.join(', ')}. No automatic retries were made.`);
  process.exitCode = 1;
}
