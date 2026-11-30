/**
 * @typedef {{ note: number, velocity: number, start: number, duration: number }} MidiNote
 * @typedef {{ notes: MidiNote[], duration: number }} MidiSequence
 */

/** Parse single-track Standard MIDI Files, including tempo changes and running status.
 * @param {ArrayBuffer | Uint8Array} input
 * @returns {MidiSequence}
 */
export function parseMidi(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  let boundary = bytes.length;
  function requireBytes(count) {
    if (count < 0 || offset + count > boundary) throw new Error('MIDI 파일이 잘렸습니다.');
  }
  function byte() { requireBytes(1); return bytes[offset++]; }
  function word() { requireBytes(2); const value = view.getUint16(offset); offset += 2; return value; }
  function uint32() { requireBytes(4); const value = view.getUint32(offset); offset += 4; return value; }
  function text(count) { requireBytes(count); const value = String.fromCharCode(...bytes.subarray(offset, offset + count)); offset += count; return value; }
  function variableLength() {
    let value = 0;
    for (let index = 0; index < 4; index++) {
      const current = byte();
      value = value * 128 + (current & 0x7f);
      if (!(current & 0x80)) return value;
    }
    throw new Error('MIDI 시간 값이 올바르지 않습니다.');
  }
  function dataByte() {
    const value = byte();
    if (value & 0x80) throw new Error('MIDI 이벤트가 올바르지 않습니다.');
    return value;
  }
  if (text(4) !== 'MThd') throw new Error('MIDI 헤더를 찾을 수 없습니다.');
  const headerLength = uint32();
  requireBytes(headerLength);
  if (headerLength < 6) throw new Error('MIDI 헤더가 올바르지 않습니다.');
  const format = word();
  const trackCount = word();
  const division = word();
  offset += headerLength - 6;
  if (format !== 0 || trackCount !== 1 || division === 0 || (division & 0x8000)) {
    throw new Error('지원하지 않는 MIDI 형식입니다.');
  }
  if (text(4) !== 'MTrk') throw new Error('MIDI 트랙을 찾을 수 없습니다.');
  const trackLength = uint32();
  requireBytes(trackLength);
  boundary = offset + trackLength;
  let tempo = 500_000;
  let seconds = 0;
  let runningStatus = 0;
  let ended = false;
  /** @type {MidiNote[]} */
  const notes = [];
  /** @type {Map<number, MidiNote>} */
  const active = new Map();
  while (offset < boundary) {
    seconds += variableLength() * tempo / division / 1_000_000;
    let status = byte();
    if (status < 0x80) {
      if (!runningStatus) throw new Error('MIDI running status가 올바르지 않습니다.');
      offset--;
      status = runningStatus;
    }
    if (status === 0xff) {
      runningStatus = 0;
      const type = byte();
      const length = variableLength();
      requireBytes(length);
      if (type === 0x51) {
        if (length !== 3) throw new Error('MIDI 템포가 올바르지 않습니다.');
        tempo = bytes[offset] * 65536 + bytes[offset + 1] * 256 + bytes[offset + 2];
        if (tempo === 0) throw new Error('MIDI 템포가 올바르지 않습니다.');
      }
      offset += length;
      if (type === 0x2f) {
        if (length !== 0) throw new Error('MIDI 종료 이벤트가 올바르지 않습니다.');
        ended = true;
        break;
      }
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      runningStatus = 0;
      const length = variableLength();
      requireBytes(length);
      offset += length;
      continue;
    }
    if (status < 0x80 || status >= 0xf0) throw new Error('MIDI 상태 값이 올바르지 않습니다.');
    runningStatus = status;
    const kind = status & 0xf0;
    const channel = status & 0x0f;
    const first = dataByte();
    const second = kind === 0xc0 || kind === 0xd0 ? 0 : dataByte();
    const key = channel * 128 + first;
    if (kind === 0x90 && second > 0) {
      if (active.has(key)) throw new Error('중복 MIDI 음을 재생할 수 없습니다.');
      const note = { note: first, velocity: second, start: seconds, duration: 0 };
      active.set(key, note);
      notes.push(note);
    } else if (kind === 0x80 || (kind === 0x90 && second === 0)) {
      const note = active.get(key);
      if (note) {
        note.duration = seconds - note.start;
        active.delete(key);
      }
    }
  }
  if (!ended || active.size) throw new Error('MIDI 트랙이 정상적으로 끝나지 않았습니다.');
  return { notes, duration: seconds };
}
