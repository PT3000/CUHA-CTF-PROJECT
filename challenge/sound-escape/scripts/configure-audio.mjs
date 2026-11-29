import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const id = Number(args[0]);
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
if (!Number.isInteger(id) || id < 1 || id > 5 || Boolean(option('--file')) === Boolean(option('--youtube'))) {
  console.error('사용법: node scripts/configure-audio.mjs 1 --file "음원 경로" --start 0 [--duration 10]\n또는: node scripts/configure-audio.mjs 5 --youtube "유튜브 URL" --start 270 --duration 20');
  process.exit(1);
}
const start = Number(option('--start') ?? 0);
if (!Number.isFinite(start) || start < 0) throw new Error('시작 시각은 0 이상의 초 단위 숫자입니다.');
const configPath = path.join(root, 'private', 'game.json');
const config = JSON.parse(await readFile(configPath, 'utf8'));
const track = config.tracks[id - 1];
const durationArgument = option('--duration');
if (args.includes('--duration') && durationArgument === undefined) throw new Error('--duration 뒤에 재생 시간을 입력해 주세요.');
const duration = Number(durationArgument ?? config.clipSeconds);
if (!Number.isFinite(duration) || duration < 1 || duration > 60) throw new Error('재생 구간은 1~60초 사이의 숫자입니다.');
if (option('--file')) {
  const source = path.resolve(option('--file'));
  const extension = path.extname(source).toLowerCase();
  if (!['.mp3', '.wav', '.ogg', '.m4a', '.opus', '.flac'].includes(extension)) throw new Error('지원 형식: MP3, WAV, OGG, M4A, OPUS, FLAC');
  const filename = `track-${String(id).padStart(2, '0')}${extension}`;
  await mkdir(path.join(root, 'media'), { recursive: true });
  if (source !== path.join(root, 'media', filename)) await copyFile(source, path.join(root, 'media', filename));
  track.kind = 'local'; track.file = filename;
  delete track.videoId;
} else {
  const value = option('--youtube');
  let videoId = value;
  if (!/^[\w-]{11}$/.test(videoId)) {
    const url = new URL(value);
    if (!['www.youtube.com', 'youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com'].includes(url.hostname)) throw new Error('유튜브 주소를 입력해 주세요.');
    videoId = url.hostname === 'youtu.be' ? url.pathname.slice(1) : url.searchParams.get('v') ?? url.pathname.split('/').filter(Boolean).at(-1);
  }
  if (!/^[\w-]{11}$/.test(videoId ?? '')) throw new Error('유튜브 영상 ID를 확인해 주세요.');
  track.kind = 'youtube'; track.videoId = videoId;
  track.sourceUrl = `https://www.youtube.com/watch?v=${videoId}`;
  delete track.file;
}
track.startSeconds = start;
if (durationArgument === undefined) delete track.durationSeconds;
else track.durationSeconds = duration;
await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
console.log(`${id}번 음원을 ${track.kind} 방식, ${start}~${start + duration}초 구간으로 설정했습니다. 서버를 다시 시작해 주세요.`);
