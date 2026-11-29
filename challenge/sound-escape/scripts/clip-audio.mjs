import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, stat, rename, unlink, realpath } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const sampleRate = 16000;
const encoders = {
  '.ogg': ['-c:a', 'libvorbis', '-q:a', '5'],
  '.wav': ['-c:a', 'pcm_s16le'],
  '.mp3': ['-c:a', 'libmp3lame', '-q:a', '2'],
  '.m4a': ['-c:a', 'aac', '-b:a', '192k'],
  '.opus': ['-c:a', 'libopus', '-b:a', '160k'],
  '.flac': ['-c:a', 'flac']
};

async function execute(tool, args, encoding = 'utf8') {
  return run(tool, args, { encoding, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 120000 });
}

async function probe(tool, filename) {
  const result = await execute(tool, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,duration', '-of', 'json', filename]);
  const info = JSON.parse(result.stdout);
  const audio = info.streams?.find(stream => stream.codec_type === 'audio');
  const duration = Number(info.format?.duration ?? audio?.duration);
  if (!audio || !Number.isFinite(duration) || duration <= 0) throw new Error('Audio duration could not be verified.');
  return { duration, bytes: Number(info.format?.size) };
}

async function pcm(tool, filename, start, duration) {
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', filename];
  if (start !== undefined) args.push('-ss', String(start), '-t', String(duration));
  args.push('-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(sampleRate), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1');
  return (await execute(tool, args, 'buffer')).stdout;
}

function compareSamples(reference, candidate) {
  const left = new Int16Array(reference.buffer, reference.byteOffset, reference.length / 2);
  const right = new Int16Array(candidate.buffer, candidate.byteOffset, candidate.length / 2);
  let referencePower = 0, outputPower = 0, peak = 0;
  for (const value of left) referencePower += value * value;
  for (const value of right) { outputPower += value * value; peak = Math.max(peak, Math.abs(value)); }
  const rms = Math.sqrt(outputPower / Math.max(1, right.length)) / 32768;
  if (referencePower === 0) return { correlation: outputPower === 0 ? 1 : 0, rmsDb: rms ? 20 * Math.log10(rms) : null, peak };
  let best = -1;
  // Account for small encoder/resampler delays while checking the actual decoded
  // waveform against the requested source range, rather than its tags alone.
  for (let offset = -128; offset <= 128; offset++) {
    const from = Math.max(0, -offset), until = Math.min(left.length, right.length - offset);
    let dot = 0, powerLeft = 0, powerRight = 0;
    for (let index = from; index < until; index += 4) {
      const a = left[index], b = right[index + offset];
      dot += a * b; powerLeft += a * a; powerRight += b * b;
    }
    if (powerLeft && powerRight) best = Math.max(best, dot / Math.sqrt(powerLeft * powerRight));
  }
  return { correlation: best, rmsDb: rms ? 20 * Math.log10(rms) : null, peak };
}

export async function clipAudio({ input, output, start = 0, duration, ffmpeg = 'ffmpeg', ffprobe = 'ffprobe', replace = false, metadata = {} }) {
  if (!input || !output) throw new Error('Input and output paths are required.');
  if (!Number.isFinite(start) || start < 0) throw new Error('Start must be a nonnegative number of seconds.');
  if (!Number.isFinite(duration) || duration < 1 || duration > 60) throw new Error('Duration must be between 1 and 60 seconds.');
  const source = await realpath(path.resolve(input));
  const target = path.resolve(output);
  const existing = await stat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  const targetReal = existing ? await realpath(target) : target;
  const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
  if (normalize(source) === normalize(targetReal)) throw new Error('Input and output must be separate files.');
  if (existing && (!replace || !existing.isFile())) throw new Error('Output exists. Use --replace to replace a file.');
  const extension = path.extname(target).toLowerCase();
  if (!encoders[extension]) throw new Error('Output must be OGG, WAV, MP3, M4A, OPUS or FLAC.');
  const tags = { ...metadata };
  const displayTitle = path.basename(target, path.extname(target));
  if (/^[1-5]단계 음원$/.test(displayTitle)) tags.title = displayTitle;
  const original = await probe(ffprobe, source);
  if (start + duration > original.duration + 0.025) throw new Error('Requested range extends past the source audio.');
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), `.clip-${randomUUID()}${extension}`);
  try {
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-i', source, '-ss', String(start), '-t', String(duration), '-map', '0:a:0', '-vn', '-map_metadata', '0', ...encoders[extension]];
    for (const [name, value] of Object.entries(tags)) args.push('-metadata', `${name}=${value}`);
    if (Object.hasOwn(tags, 'title')) args.push('-metadata:s:a:0', `title=${tags.title}`);
    args.push(temporary);
    await execute(ffmpeg, args);
    const result = await probe(ffprobe, temporary);
    if (Math.abs(result.duration - duration) > 0.15) throw new Error(`Unexpected encoded duration: ${result.duration}s.`);
    const [reference, candidate] = await Promise.all([pcm(ffmpeg, source, start, duration), pcm(ffmpeg, temporary)]);
    const decodedDuration = candidate.length / 2 / sampleRate;
    if (Math.abs(decodedDuration - duration) > 0.04) throw new Error(`Unexpected decoded duration: ${decodedDuration}s.`);
    const signal = compareSamples(reference, candidate);
    if (signal.correlation < 0.85) throw new Error(`Output does not match the requested source range (correlation ${signal.correlation}).`);
    // Verify before replacing; the full source is never written to the target.
    if (!replace && await stat(target).catch(() => null)) throw new Error('Output appeared during clipping; refusing to overwrite.');
    await rename(temporary, target);
    return { output: target, sourceStartSeconds: start, durationSeconds: result.duration, decodedDurationSeconds: decodedDuration, bytes: result.bytes, ...signal };
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const option = name => { const index = args.indexOf(name); if (index === -1) return undefined; if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`Missing value after ${name}.`); return args[index + 1]; };
  if (args.includes('--help') || !args.length) {
    console.log('node scripts/clip-audio.mjs --input SOURCE --output CLIP.ogg --start 5 --duration 10 [--ffmpeg PATH] [--ffprobe PATH] [--replace]');
    return;
  }
  const ffmpeg = option('--ffmpeg') ?? 'ffmpeg';
  const explicitToolPath = path.isAbsolute(ffmpeg) || ffmpeg.includes('/') || ffmpeg.includes('\\');
  const siblingProbe = explicitToolPath ? path.resolve(path.dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe') : 'ffprobe';
  const result = await clipAudio({ input: option('--input'), output: option('--output'), start: Number(option('--start') ?? 0), duration: Number(option('--duration')), ffmpeg, ffprobe: option('--ffprobe') ?? siblingProbe, replace: args.includes('--replace') });
  console.log(JSON.stringify(result));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
