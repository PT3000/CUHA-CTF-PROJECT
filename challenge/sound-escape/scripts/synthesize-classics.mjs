/**
 * Rebuild tracks 02 and 03 from openly licensed MusicXML notation, without
 * recorded performances, external soundfonts, or third-party audio samples.
 * Run: node scripts/synthesize-classics.mjs
 * Cached MXL files make repeat renders independent of the network.
 *
 * The Moonlight adaptation is offered under CC BY-SA 4.0. The Mozart theme
 * adaptation is offered under CC BY 4.0. Source credits and changes are also
 * embedded in each WAV's INFO/ICMT chunk. Keep these with redistributed files.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MEDIA = resolve(ROOT, 'media');
const SAMPLE_RATE = 44100;
const DURATION = 10;
const TRACKS = [
  {
    number: '02', name: 'moonlight', slug: 'beethoven-sonate-op27-2-1',
    title: 'Piano Sonata No. 14, Op. 27 No. 2 — I. Adagio sostenuto',
    composer: 'Ludwig van Beethoven', bpm: 54,
    credit: 'Noctave edition, after Stewart Holmes / Mutopia Project (CC BY-SA 2.5), Berners (1908)',
    license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    opening: [56, 61, 64, 56, 61, 64],
  },
  {
    number: '03', name: 'twinkle', slug: 'mozart-variations-k265',
    title: 'Twelve Variations on Ah, vous dirai-je, maman, K. 265 — Theme',
    composer: 'Wolfgang Amadeus Mozart', bpm: 100,
    credit: 'Noctave, d’après la saisie MuseScore de 시읽어주는 남자 (CC0) / jeu de données PDMX, CC BY 4.0',
    license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    opening: [72, 72, 79, 79, 81, 81, 79, 79],
  },
];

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
      const raw = method === 8 ? inflateRawSync(packed, { maxOutputLength: 4 * 1024 * 1024 }) : packed;
      assert.equal(raw.length, plainSize, 'Unexpected uncompressed score size');
      return raw.toString('utf8');
    }
    at = start + size;
  }
  throw new Error('MusicXML score not found in source archive');
}

const tag = (xml, name) => xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`))?.[1];
const value = (xml, name, fallback = 0) => Number(tag(xml, name) ?? fallback);
const pitchClass = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// Interpret both staves on one measure timeline. Duration/divisions already
// expresses triplet timing; applying time-modification again would be wrong.
function readOpening(score, track) {
  const rights = [...score.matchAll(/<rights\b[^>]*>([\s\S]*?)<\/rights>/g)].map(match => match[1]);
  assert.ok(rights.some(text => text.includes(track.license)), 'Expected licence notice is absent');
  const part = score.match(/<part\b[^>]*>([\s\S]*?)<\/part>/)?.[1];
  assert.ok(part, 'Expected piano part is absent');
  const tempo = Number(part.match(/<sound\b[^>]*\btempo="([\d.]+)"/)?.[1]);
  assert.equal(tempo, track.bpm, 'Unexpected score tempo');
  const secondsPerQuarter = 60 / tempo;
  let divisions = 1;
  let startQuarter = 0;
  const notes = [];
  for (const measureMatch of part.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)) {
    if (startQuarter * secondsPerQuarter >= DURATION) break;
    let cursor = 0;
    let lastNoteStart = 0;
    let length = 0;
    for (const match of measureMatch[1].matchAll(/<(attributes|direction|note|backup|forward)\b[^>]*>[\s\S]*?<\/\1>|<sound\b[^>]*\/>/g)) {
      const [xml, kind] = match;
      if (kind === 'attributes') {
        divisions = value(xml, 'divisions', divisions);
        assert.ok(divisions > 0, 'Invalid MusicXML divisions');
      } else if (kind === 'direction' || xml.startsWith('<sound')) {
        const change = xml.match(/<sound\b[^>]*\btempo="([\d.]+)"/);
        if (change) assert.equal(Number(change[1]), tempo, 'Opening tempo change requires a tempo map');
      } else if (kind === 'backup' || kind === 'forward') {
        cursor += (kind === 'backup' ? -1 : 1) * value(xml, 'duration') / divisions;
        assert.ok(cursor >= -0.00001, 'MusicXML cursor moved before measure');
        length = Math.max(length, cursor);
      } else if (kind === 'note') {
        const beats = value(xml, 'duration') / divisions;
        const chord = /<chord\s*\/>/.test(xml);
        const noteStart = chord ? lastNoteStart : cursor;
        if (!chord) lastNoteStart = cursor;
        const pitch = tag(xml, 'pitch');
        if (pitch && beats > 0) {
          const midi = (value(pitch, 'octave') + 1) * 12 + pitchClass[tag(pitch, 'step')] + value(pitch, 'alter');
          const time = (startQuarter + noteStart) * secondsPerQuarter;
          if (time < DURATION - 0.00001) notes.push({ midi, time, duration: beats * secondsPerQuarter, staff: value(xml, 'staff', 1) });
        }
        if (!chord) cursor += beats;
        length = Math.max(length, noteStart + beats, cursor);
      }
    }
    startQuarter += length;
  }
  const melody = notes.filter(note => note.staff === 1);
  assert.deepEqual(melody.slice(0, track.opening.length).map(note => note.midi), track.opening);
  assert.ok(melody.length >= 15, 'Too few notes in opening');
  return { notes, melody, rights };
}

function synthesize(notes) {
  const frames = SAMPLE_RATE * DURATION;
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);
  for (const note of notes) {
    const frequency = 440 * 2 ** ((note.midi - 69) / 12);
    const start = Math.round(note.time * SAMPLE_RATE);
    const gate = note.duration * 0.96;
    const tail = 0.24;
    const count = Math.min(frames - start, Math.ceil((gate + tail) * SAMPLE_RATE));
    const amplitude = note.staff === 1 ? 0.58 : 0.34;
    const pan = note.staff === 1 ? 0.13 : -0.2;
    const leftGain = Math.sqrt((1 - pan) / 2);
    const rightGain = Math.sqrt((1 + pan) / 2);
    for (let i = 0; i < count; i++) {
      const t = i / SAMPLE_RATE;
      const attack = 1 - Math.exp(-t / 0.003);
      const release = t <= gate ? 1 : Math.exp(-(t - gate) / 0.05);
      let sample = 0;
      for (let harmonic = 1; harmonic <= 7; harmonic++) {
        if (frequency * harmonic >= SAMPLE_RATE * 0.45) break;
        const weight = harmonic === 1 ? 1 : 0.5 / harmonic ** 1.3;
        const rate = note.midi < 48 ? 0.5 + harmonic * 0.18 : 1.5 + harmonic * 0.65;
        sample += weight * Math.exp(-t * rate) * Math.sin(2 * Math.PI * frequency * harmonic * t);
      }
      sample *= amplitude * attack * release;
      left[start + i] += sample * leftGain;
      right[start + i] += sample * rightGain;
    }
  }
  for (const [delay, gain] of [[0.031, 0.11], [0.053, 0.08], [0.089, 0.05]]) {
    const offset = Math.round(delay * SAMPLE_RATE);
    for (let i = frames - 1; i >= offset; i--) {
      left[i] += right[i - offset] * gain;
      right[i] += left[i - offset] * gain;
    }
  }
  let peak = 0;
  let energy = 0;
  for (let i = 0; i < frames; i++) {
    const fade = Math.min(1, i / 100, (frames - 1 - i) / (SAMPLE_RATE * 0.025));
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
  return { pcm, rms: Math.sqrt(energy / (frames * 2)) * scale };
}

function makeWav(pcm, track) {
  const comment = Buffer.from([
    `${track.title}. Composer: ${track.composer} (public-domain composition).`,
    `Source credit: ${track.credit}.`,
    `Score: https://noctavepiano.com/en/sheet-music/${track.slug}/`,
    `Changes: excerpted opening 0-10 seconds at ${track.bpm} quarter notes/minute; additive piano synthesis with no third-party audio samples.`,
    `This generated adaptation: ${track.license} (${track.licenseUrl}).`,
  ].join('\n') + '\0', 'utf8');
  const title = Buffer.from(`${Number(track.number)}단계 음원\0`, 'utf8');
  function infoField(id, bytes) {
    const field = Buffer.alloc(8 + bytes.length + bytes.length % 2);
    field.write(id, 0);
    field.writeUInt32LE(bytes.length, 4);
    bytes.copy(field, 8);
    return field;
  }
  const fields = Buffer.concat([infoField('INAM', title), infoField('ICMT', comment)]);
  const metadata = Buffer.alloc(12 + fields.length);
  metadata.write('LIST', 0);
  metadata.writeUInt32LE(metadata.length - 8, 4);
  metadata.write('INFO', 8);
  fields.copy(metadata, 12);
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
  return Buffer.concat([header, pcm, metadata]);
}

await mkdir(MEDIA, { recursive: true });
for (const track of TRACKS) {
  const source = resolve(MEDIA, `source-${track.name}.mxl`);
  const sourceUrl = `https://noctavepiano.com/partitions/${track.slug}/${track.slug}.mxl`;
  let archive;
  try {
    archive = await readFile(source);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(30000) });
    assert.ok(response.ok, `Score download failed: HTTP ${response.status}`);
    archive = Buffer.from(await response.arrayBuffer());
    assert.ok(archive.length > 1000 && archive.length < 1024 * 1024, 'Unexpected score archive size');
  }
  const { notes, melody, rights } = readOpening(readScoreArchive(archive), track);
  const { pcm, rms } = synthesize(notes);
  const wav = makeWav(pcm, track);
  const output = resolve(MEDIA, `${Number(track.number)}단계 음원.wav`);
  await writeFile(source, archive);
  await writeFile(output, wav);
  console.log(JSON.stringify({
    output, duration: DURATION, sampleRate: SAMPLE_RATE, channels: 2, bitsPerSample: 16,
    bpm: track.bpm, notes: notes.length, melodyNotes: melody.length,
    rms: Number(rms.toFixed(4)), bytes: wav.length, sourceUrl,
    author: track.credit, license: track.license, licenseUrl: track.licenseUrl,
    sourceSha256: createHash('sha256').update(archive).digest('hex'),
    outputSha256: createHash('sha256').update(wav).digest('hex'), rights,
  }, null, 2));
}
