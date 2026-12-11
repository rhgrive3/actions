#!/usr/bin/env node
/**
 * Build pitch-preserved, per-weapon Charger charge-rise MP3 clips offline
 * from the verified Splat Charger reference recording using ffmpeg's
 * librubberband phase-vocoder time-stretcher.
 *
 * Output: patches/splatoon3/runtime/audio/charger-charge-clips/*.mp3
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'inkwave-public/assets/audio/charger-first-splatune2-reference.mp3');
const OUT_DIR = path.join(ROOT, 'patches/splatoon3/runtime/audio/charger-charge-clips');

const START_SECONDS = 0.4591;
const PLAY_SECONDS = 1.215;
// Feed a small extra tail into rubberband so its analysis window never falls short
// of the exact target duration before the final atrim.
const SOURCE_INPUT_SECONDS = 1.25;

// Distinct non-60F Charger charge clocks from MAIN_WEAPON_CATALOG (S3 Ver. 11.3.0).
// 60F (Splat Charger / Splatterscope) uses the unmodified source recording directly.
const TARGETS = [
  { name: 'bamboo', frames: 20 },       // 14式竹筒銃・甲 (0.333s)
  { name: 'squiffer', frames: 45 },     // スクイックリンα (0.750s)
  { name: 'gootuber', frames: 71 },     // ソイチューバー (1.183s)
  { name: 'snipewriter', frames: 72 },  // R-PEN/5H (1.200s)
  { name: 'eliter', frames: 92 },       // リッター4K / 4Kスコープ (1.533s)
];

if (!fs.existsSync(SOURCE)) {
  console.error('Missing source recording:', SOURCE);
  process.exit(1);
}
fs.mkdirSync(OUT_DIR, { recursive: true });

let totalBytes = 0;
for (const { name, frames } of TARGETS) {
  const chargeTime = frames / 60;
  const tempo = 60 / frames;
  const targetLen = PLAY_SECONDS * chargeTime;
  const outPath = path.join(OUT_DIR, `${name}.mp3`);
  const fadeOutStart = Math.max(0.01, targetLen - 0.004);
  const filter = [
    `atrim=start=${START_SECONDS}:duration=${SOURCE_INPUT_SECONDS}`,
    'asetpts=PTS-STARTPTS',
    `rubberband=tempo=${tempo.toFixed(8)}:pitch=1.0:transients=crisp:detector=compound:phase=laminar:window=standard:smoothing=on:formant=preserved:pitchq=quality`,
    `atrim=start=0:duration=${targetLen.toFixed(6)}`,
    'asetpts=PTS-STARTPTS',
    'afade=t=in:st=0:d=0.002',
    `afade=t=out:st=${fadeOutStart.toFixed(6)}:d=0.004`,
  ].join(',');

  execFileSync('ffmpeg', [
    '-y',
    '-v', 'error',
    '-i', SOURCE,
    '-af', filter,
    '-c:a', 'libmp3lame',
    '-b:a', '192k',
    '-ar', '44100',
    '-ac', '2',
    '-map_metadata', '-1',
    outPath,
  ], { stdio: 'inherit' });

  const stat = fs.statSync(outPath);
  totalBytes += stat.size;
  const probed = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    outPath,
  ], { encoding: 'utf8' }).trim();
  console.log(
    `${name}.mp3 (${frames}F, charge=${chargeTime.toFixed(4)}s): target=${targetLen.toFixed(4)}s probed=${Number(probed).toFixed(4)}s size=${stat.size}B`,
  );
}
console.log(`Total pre-built charger clips: ${totalBytes} bytes (${(totalBytes / 1024).toFixed(1)} KiB)`);
