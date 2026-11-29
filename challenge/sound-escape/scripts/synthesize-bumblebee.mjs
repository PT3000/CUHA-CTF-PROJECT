/**
 * Render the opening ten seconds of Flight of the Bumblebee directly from a
 * CC0 MusicXML piano score. No recording, soundfont, or third-party sample is
 * used. Run with `node scripts/synthesize-bumblebee.mjs` from any directory.
 * The source archive is cached so subsequent renders work without a network.
 *
 * Score: https://noctavepiano.com/en/sheet-music/rimski-vol-du-bourdon/
 * Edition licence: CC0 1.0; the composition is in the public domain.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MEDIA = resolve(ROOT, 'media');
const SOURCE = resolve(MEDIA, 'source-bumblebee.mxl');
const OUTPUT = resolve(MEDIA, '1단계 음원.wav');
const SOURCE_URL = 'https://noctavepiano.com/partitions/rimski-vol-du-bourdon/rimski-vol-du-bourdon.mxl';
const SAMPLE_RATE = 44100;
const DURATION = 10;

// Read this small, trusted-source archive without installing a ZIP dependency.
function readScoreArchive(archive) {
  let at = 0;
  while (at + 30 <= archive.length && archive.readUInt32LE(at) === 0x04034b50) {
    const flags = archive.readUInt16LE(at + 6);
    const method = archive.readUInt16LE(at + 8);
    const size = archive.readUInt32LE(at + 18);
    const plainSize = archive.readUInt32LE(at + 22);
    const nameSize = archive.readUInt16LE(at + 26);
    const extraSize = archive.readUInt16LE(at + 28);
    const name = archive.subarray(at + 30, at + 30 + nameSize).toString('utf8');
    const start = at + 30 + nameSize + extraSize;
    assert.equal(flags & 9, 0, 'Encrypted/streamed ZIP entries are unsupported');
    assert.ok(start + size <= archive.length, 'Truncated MusicXML archive');
    if (name === 'score.musicxml') {
      assert.ok(plainSize < 4 * 1024 * 1024, 'Score exceeds expected size');
      const packed = archive.subarray(start, start + size);
      assert.ok(method === 0 || method === 8, 'Unsupported ZIP compression');
      const score = method === 8 ? inflateRawSync(packed, { maxOutputLength: 4 * 1024 * 1024 }) : packed;
      assert.equal(score.length, plainSize, 'Unexpected uncompressed score size');
      return score.toString('utf8');
    }
    at = start + size;
  }
  throw new Error('MusicXML score not found in source archive');
}

const tag = (xml, name) => xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`))?.[1];
const value = (xml, name, fallback = 0) => Number(tag(xml, name) ?? fallback);
const pitchClass = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// A focused reader for the supplied partwise MusicXML: simultaneous chords,
// both staves, rests, divisions, backup/forward and the written tempo matter.
function readOpening(score) {
  const rights = [...score.matchAll(/<rights\b[^>]*>([\s\S]*?)<\/rights>/g)].map(match => match[1]);
  assert.ok(rights.some(text => /CC0 1\.0/.test(text)), 'Expected CC0 licence notice is absent');
  const part = score.match(/<part\b[^>]*>([\s\S]*?)<\/part>/)?.[1];
  assert.ok(part, 'Expected piano part is absent');
  let divisions = 1;
  let bpm = 144;
  let startQuarter = 0;
  const notes = [];
  for (const measureMatch of part.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)) {
    if (startQuarter * 60 / bpm >= DURATION) break;
    let cursor = 0;
    let lastNoteStart = 0;
    let length = 0;
    for (const match of measureMatch[1].matchAll(/<(attributes|direction|note|backup|forward)\b[^>]*>[\s\S]*?<\/\1>/g)) {
      const [xml, kind] = match;
      if (kind === 'attributes') {
        divisions = value(xml, 'divisions', divisions);
        assert.ok(divisions > 0, 'Invalid MusicXML divisions');
      } else if (kind === 'direction') {
        const tempo = xml.match(/<sound\b[^>]*\btempo="([\d.]+)"/);
        if (tempo) {
          const nextTempo = Number(tempo[1]);
          assert.ok(!notes.length || nextTempo === bpm, 'Opening tempo change requires a tempo map');
          bpm = nextTempo;
        }
      } else if (kind === 'backup' || kind === 'forward') {
        cursor += (kind === 'backup' ? -1 : 1) * value(xml, 'duration') / divisions;
        assert.ok(cursor >= -0.00001, 'MusicXML cursor moved before measure');
        length = Math.max(length, cursor);
      } else {
        const beats = value(xml, 'duration') / divisions;
        const chord = /<chord\s*\/>/.test(xml);
        const noteStart = chord ? lastNoteStart : cursor;
        if (!chord) lastNoteStart = cursor;
        const pitch = tag(xml, 'pitch');
        if (pitch && beats > 0) {
          const step = tag(pitch, 'step');
          const midi = (value(pitch, 'octave') + 1) * 12 + pitchClass[step] + value(pitch, 'alter');
          const time = (startQuarter + noteStart) * 60 / bpm;
          if (time < DURATION) notes.push({ midi, time, duration: beats * 60 / bpm, staff: value(xml, 'staff', 1) });
        }
        if (!chord) cursor += beats;
        length = Math.max(length, noteStart + beats, cursor);
      }
    }
    startQuarter += length;
  }
  const melody = notes.filter(note => note.staff === 1);
  // This recognisable opening also guards against a wrong or changed source.
  assert.deepEqual(melody.slice(0, 8).map(note => note.midi), [88, 87, 86, 85, 86, 85, 84, 83]);
  assert.ok(melody.length >= 90 && melody.length <= 100, 'Unexpected opening melody timing');
  assert.equal(bpm, 144, 'Unexpected score tempo');
  return { notes, melody, bpm, rights };
}

function synthesize(notes) {
  const frames = SAMPLE_RATE * DURATION;
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);
  const tau = 2 * Math.PI;
  // Smooth additive piano-like tones: separately decaying partials supply a
  // percussive attack while avoiding external sampled performances entirely.
  for (const note of notes) {
    const frequency = 440 * 2 ** ((note.midi - 69) / 12);
    const start = Math.round(note.time * SAMPLE_RATE);
    const gate = note.duration * (note.staff === 1 ? 0.96 : 0.82);
    const tail = 0.095;
    const count = Math.min(frames - start, Math.ceil((gate + tail) * SAMPLE_RATE));
    const amplitude = note.staff === 1 ? 0.65 : 0.32;
    const pan = note.staff === 1 ? 0.16 : -0.22;
    const leftGain = Math.sqrt((1 - pan) / 2);
    const rightGain = Math.sqrt((1 + pan) / 2);
    for (let i = 0; i < count; i++) {
      const t = i / SAMPLE_RATE;
      const attack = 1 - Math.exp(-t / 0.0022);
      const release = t <= gate ? 1 : Math.exp(-(t - gate) / 0.022);
      let sample = 0;
      for (let harmonic = 1; harmonic <= 7; harmonic++) {
        if (frequency * harmonic >= SAMPLE_RATE * 0.45) break;
        const weight = harmonic === 1 ? 1 : 0.65 / harmonic ** 1.3;
        const decay = Math.exp(-t * (2.1 + harmonic * 1.05));
        sample += weight * decay * Math.sin(tau * frequency * harmonic * t);
      }
      sample *= amplitude * attack * release;
      left[start + i] += sample * leftGain;
      right[start + i] += sample * rightGain;
    }
  }
  // Short cross-channel reflections give the dry synthetic piano a room sound.
  for (const [delay, gain] of [[0.031, 0.11], [0.053, 0.08], [0.089, 0.05]]) {
    const offset = Math.round(delay * SAMPLE_RATE);
    for (let i = frames - 1; i >= offset; i--) {
      left[i] += right[i - offset] * gain;
      right[i] += left[i - offset] * gain;
    }
  }
  let peak = 0;
  let energy = 0;
  const fadeFrames = Math.round(0.025 * SAMPLE_RATE);
  for (let i = 0; i < frames; i++) {
    const fade = Math.min(1, i / 100, (frames - 1 - i) / fadeFrames);
    left[i] *= fade;
    right[i] *= fade;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    energy += left[i] ** 2 + right[i] ** 2;
  }
  assert.ok(peak > 0.1, 'Silent or unexpectedly quiet render');
  const scale = 0.87 / peak;
  const pcm = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) {
    pcm.writeInt16LE(Math.round(left[i] * scale * 32767), i * 4);
    pcm.writeInt16LE(Math.round(right[i] * scale * 32767), i * 4 + 2);
  }
  const title = Buffer.from('1단계 음원\0', 'utf8');
  const metadata = Buffer.alloc(20 + title.length + title.length % 2);
  metadata.write('LIST', 0);
  metadata.writeUInt32LE(metadata.length - 8, 4);
  metadata.write('INFOINAM', 8);
  metadata.writeUInt32LE(title.length, 16);
  title.copy(metadata, 20);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length + metadata.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return { wav: Buffer.concat([header, pcm, metadata]), rms: Math.sqrt(energy / (frames * 2)) * scale };
}

await mkdir(MEDIA, { recursive: true });
let archive;
try {
  archive = await readFile(SOURCE);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const response = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(30000) });
  assert.ok(response.ok, `Score download failed: HTTP ${response.status}`);
  archive = Buffer.from(await response.arrayBuffer());
  assert.ok(archive.length > 1000 && archive.length < 1024 * 1024, 'Unexpected score archive size');
}
const score = readScoreArchive(archive);
const { notes, melody, bpm, rights } = readOpening(score);
const { wav, rms } = synthesize(notes);
await writeFile(SOURCE, archive);
await writeFile(OUTPUT, wav);
console.log(JSON.stringify({
  output: OUTPUT,
  duration: DURATION,
  sampleRate: SAMPLE_RATE,
  channels: 2,
  bitsPerSample: 16,
  bpm,
  notes: notes.length,
  melodyNotes: melody.length,
  rms: Number(rms.toFixed(4)),
  sourceUrl: SOURCE_URL,
  sourceSha256: createHash('sha256').update(archive).digest('hex'),
  outputSha256: createHash('sha256').update(wav).digest('hex'),
  rights,
}, null, 2));
