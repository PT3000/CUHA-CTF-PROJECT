import { parseMidi } from './midi-parser.mjs';

export type MidiPlayback = { stop: () => void; duration: number };

/** Play the downloaded MIDI events with a small piano-like additive synthesizer. */
export async function playMidi(url: string, onEnd: () => void): Promise<MidiPlayback> {
  const AudioContextClass = window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) throw new Error('이 브라우저에서는 오디오 재생을 지원하지 않습니다.');

  // Start/resume synchronously in the click handler, before fetching the file.
  const context = new AudioContextClass();
  const resumed = context.resume();
  const oscillators: OscillatorNode[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  const master = context.createGain();
  master.gain.value = 0.7;
  master.connect(context.destination);

  const stop = () => {
    if (finished) return;
    finished = true;
    if (timer !== undefined) clearTimeout(timer);
    master.gain.cancelScheduledValues(context.currentTime);
    master.gain.setValueAtTime(0, context.currentTime);
    for (const oscillator of oscillators) {
      try { oscillator.stop(); } catch { /* A scheduled voice may have ended already. */ }
      oscillator.disconnect();
    }
    master.disconnect();
    void context.close().catch(() => undefined);
    onEnd();
  };

  try {
    const [response] = await Promise.all([fetch(url), resumed]);
    if (!response.ok) throw new Error('음원 파일을 불러오지 못했습니다. 다시 시도해 주세요.');
    const sequence = parseMidi(await response.arrayBuffer());
    if (sequence.notes.length === 0) throw new Error('재생할 음이 없습니다.');
    const origin = context.currentTime + 0.06;
    const maximumVoices = Math.max(1, ...sequence.notes.map(note => sequence.notes.filter(other =>
      other.start <= note.start && other.start + other.duration > note.start).length));
    const voiceScale = 0.28 / Math.sqrt(maximumVoices);
    const harmonics = [[1, 1], [2, 0.24], [3, 0.10], [4, 0.035]];

    for (const note of sequence.notes) {
      const start = origin + note.start;
      const release = start + note.duration;
      const frequency = 440 * 2 ** ((note.note - 69) / 12);
      for (const [multiple, weight] of harmonics) {
        if (frequency * multiple >= context.sampleRate / 2) continue;
        const oscillator = context.createOscillator();
        const envelope = context.createGain();
        const peak = voiceScale * weight * note.velocity / 127;
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency * multiple;
        envelope.gain.setValueAtTime(0, start);
        envelope.gain.linearRampToValueAtTime(peak, start + Math.min(0.008, note.duration / 4));
        envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, peak * 0.42), start + Math.min(0.24, note.duration / 2));
        envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, peak * 0.15), release);
        envelope.gain.exponentialRampToValueAtTime(0.00001, release + 0.22);
        oscillator.connect(envelope);
        envelope.connect(master);
        oscillator.start(start);
        oscillator.stop(release + 0.24);
        oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
        oscillators.push(oscillator);
      }
    }
    timer = setTimeout(stop, (sequence.duration + 0.08) * 1000);
    return { stop, duration: sequence.duration };
  } catch (error) {
    // A rejected load must not leave a browser AudioContext open.
    finished = true;
    master.disconnect();
    void context.close().catch(() => undefined);
    throw error;
  }
}
