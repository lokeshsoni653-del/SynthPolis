/**
 * SynthPolis Cross-OS Narrated `.mp4` Reel Compiler ($0 Forever).
 *
 * Converts `reel_kind = 'storyboard'` rows in `faction_video_reels` into real,
 * downloadable, voiceover-narrated H.264 + AAC `.mp4` reels (target ~1.1–1.8 MiB,
 * hard cap 3.5 MiB) using:
 *   - Bundled Apache-2.0 static font (`scripts/assets/reel-font.ttf`)
 *   - Relative forward-slash caption files inside `.tmp-reels/<jobId>/` (immune to
 *     Windows `C:\` colon breakage in FFmpeg `drawtext` and cleaned up in `finally`)
 *   - `ffprobe` audio-duration probing FIRST so frames dynamically stretch to match
 *     the citizen's voiceover (11.0–15.0s, never clipping speech or hanging `apad`)
 *   - 2× keyframe upscale before `zoompan` for silky sub-pixel motion + exact `xfade`
 *   - Optional Cloudflare R2 ($0 egress forever) upload via built-in SigV4, or
 *     Supabase Storage `synthpolis-reels/mp4/{id}.mp4`
 *
 * Usage:
 *   node scripts/compile-reel-mp4.mjs [--limit=4] [--id=<reel_uuid>] [--dry-run]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { createAndStoreCitizenVoiceover } from '../server/ttsStudio.js';
import { isSafePublicHttpsUrl } from '../server/videoStudio.js';

export const MAX_COMPILED_MP4_BYTES = Math.floor(3.5 * 1024 * 1024);
export const DEFAULT_FONT_REL_PATH = 'scripts/assets/reel-font.ttf';
export const TMP_ROOT_REL = '.tmp-reels';

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = val;
  }
}

export function resolveBinary(name, envVar) {
  const override = String(process.env[envVar] || '').trim();
  if (override && fs.existsSync(override)) return override;

  const probe = spawnSync(name, ['-version'], { stdio: 'ignore', windowsHide: true });
  if (!probe.error && probe.status === 0) return name;

  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || '';
    const candidates = [
      path.join(localApp, 'Microsoft', 'WinGet', 'Links', `${name}.exe`),
      `C:\\ffmpeg\\bin\\${name}.exe`,
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) return c;
    }
    const wingetPkgRoot = path.join(localApp, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wingetPkgRoot)) {
      for (const dir of fs.readdirSync(wingetPkgRoot)) {
        if (!/ffmpeg/i.test(dir)) continue;
        const pkgDir = path.join(wingetPkgRoot, dir);
        const stack = [pkgDir];
        while (stack.length) {
          const cur = stack.pop();
          for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
            const full = path.join(cur, entry.name);
            if (entry.isDirectory()) stack.push(full);
            else if (entry.name.toLowerCase() === `${name}.exe`) return full;
          }
        }
      }
    }
  }
  return name;
}

/**
 * Pure deterministic video/audio timing calculator.
 * Runs AFTER `ffprobe` measures `audioDurationSec` so spoken voiceovers are never
 * clipped mid-sentence while staying strictly within Postgres `duration_seconds BETWEEN 3 AND 15`.
 */
export function computeReelTiming({
  frameCount,
  audioDurationSec = 0,
  fps = 24,
  crossfadeSec = 0.5,
  minTotalSec = 11.0,
  maxTotalSec = 15.0,
} = {}) {
  const n = Math.max(2, Math.min(6, Math.round(Number(frameCount) || 3)));
  const safeFps = Math.max(12, Math.min(30, Math.round(Number(fps) || 24)));
  const fade = Math.max(0.2, Math.min(1.0, Number(crossfadeSec) || 0.5));
  const audioSec = Math.max(0, Number(audioDurationSec) || 0);

  const desiredTotal = Math.min(maxTotalSec, Math.max(minTotalSec, audioSec > 0 ? audioSec + 0.6 : minTotalSec));
  const rawSceneSec = (desiredTotal + (n - 1) * fade) / n;
  const sceneFrames = Math.max(Math.ceil(3.0 * safeFps), Math.ceil(rawSceneSec * safeFps));
  const sceneSec = sceneFrames / safeFps;

  const xfadeOffsets = [];
  for (let i = 1; i < n; i += 1) {
    xfadeOffsets.push(Number((i * sceneSec - i * fade).toFixed(4)));
  }

  const totalSec = Number(Math.min(maxTotalSec, n * sceneSec - (n - 1) * fade).toFixed(3));
  const durationSeconds = Math.max(3, Math.min(15, Math.round(totalSec)));

  return {
    frameCount: n,
    fps: safeFps,
    crossfadeSec: fade,
    sceneFrames,
    sceneSec: Number(sceneSec.toFixed(4)),
    xfadeOffsets,
    totalSec,
    durationSeconds,
  };
}

/**
 * Wraps an AI caption cleanly onto <= 2 lines for crisp lower-third display.
 */
export function formatCaptionForDrawtext(raw, maxLineChars = 36) {
  const clean = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (clean.length <= maxLineChars) return clean;

  const words = clean.split(' ');
  const lines = [];
  let current = '';
  for (const w of words) {
    const next = current ? `${current} ${w}` : w;
    if (next.length <= maxLineChars || !current) {
      current = next;
    } else {
      lines.push(current);
      current = w;
      if (lines.length === 2) break;
    }
  }
  if (current && lines.length < 2) lines.push(current);
  return lines.slice(0, 2).join('\n');
}

/**
 * Builds the complete FFmpeg `-filter_complex` string with 2x upscaled `zoompan`,
 * cross-OS relative forward-slash `drawtext` `textfile=...`, and exact `xfade` chaining.
 */
export function buildReelFilterGraph({
  frames,
  aspectRatio = '16:9',
  timing,
  captionRelPaths = [],
  fontRelPath = DEFAULT_FONT_REL_PATH,
} = {}) {
  const safeFont = String(fontRelPath || DEFAULT_FONT_REL_PATH).replace(/\\/g, '/');
  if (safeFont.includes(':')) {
    throw new Error(`Font path must be relative without drive colons: ${safeFont}`);
  }

  const isPortrait = aspectRatio === '9:16';
  const outW = isPortrait ? 720 : 1280;
  const outH = isPortrait ? 1280 : 720;
  const upW = outW * 2;
  const upH = outH * 2;
  const fontSize = isPortrait ? 30 : 34;
  const boxH = isPortrait ? 148 : 126;
  const textY = isPortrait ? `h-104` : `h-86`;
  const d = timing.sceneFrames;
  const fps = timing.fps;

  const chains = [];
  const labels = [];

  for (let i = 0; i < frames.length; i += 1) {
    const motion = frames[i]?.motion || ['zoom_in', 'pan_right', 'zoom_out', 'pan_left'][i % 4];
    let zpExpr;
    if (motion === 'zoom_out') {
      zpExpr = `z='max(1.0,1.12-0.12*on/${d})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
    } else if (motion === 'pan_right') {
      zpExpr = `z='1.10':x='(iw-iw/zoom)*on/${d}':y='(ih-ih/zoom)/2'`;
    } else if (motion === 'pan_left') {
      zpExpr = `z='1.10':x='(iw-iw/zoom)*(1-on/${d})':y='(ih-ih/zoom)/2'`;
    } else {
      zpExpr = `z='min(1.12,1.0+0.12*on/${d})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
    }

    const capRel = String(captionRelPaths[i] || '').replace(/\\/g, '/');
    if (capRel.includes(':')) {
      throw new Error(`Caption textfile path must be relative without drive colons: ${capRel}`);
    }

    const filters = [
      `scale=${upW}:${upH}:force_original_aspect_ratio=increase`,
      `crop=${upW}:${upH}`,
      'setsar=1',
      `zoompan=${zpExpr}:d=${d}:s=${outW}x${outH}:fps=${fps}`,
      'setpts=PTS-STARTPTS',
    ];

    if (capRel) {
      filters.push(
        `drawbox=x=0:y=ih-${boxH}:w=iw:h=${boxH}:color=black@0.56:t=fill`,
        `drawtext=fontfile=${safeFont}:textfile=${capRel}:reload=0:fontcolor=white:fontsize=${fontSize}:line_spacing=8:x=(w-text_w)/2:y=${textY}:shadowcolor=black@0.85:shadowx=0:shadowy=2`
      );
    }

    const outLbl = `v${i}`;
    chains.push(`[${i}:v]${filters.join(',')}[${outLbl}]`);
    labels.push(outLbl);
  }

  let prevLabel = labels[0];
  for (let i = 1; i < labels.length; i += 1) {
    const nextLabel = i === labels.length - 1 ? 'vxf' : `xf${i}`;
    const offset = timing.xfadeOffsets[i - 1];
    chains.push(
      `[${prevLabel}][${labels[i]}]xfade=transition=fade:duration=${timing.crossfadeSec}:offset=${offset}[${nextLabel}]`
    );
    prevLabel = nextLabel;
  }

  chains.push(`[${prevLabel}]format=yuv420p[vout]`);
  return chains.join(';');
}

export function buildAudioFilter(totalSec) {
  const safeTotal = Math.max(3, Math.min(15, Number(totalSec) || 12));
  const fadeStart = Math.max(0.2, Number((safeTotal - 0.3).toFixed(3)));
  return `loudnorm=I=-16:TP=-1.5:LRA=11,apad,atrim=0:${safeTotal.toFixed(3)},afade=t=out:st=${fadeStart}:d=0.3`;
}

function probeMediaFile(ffprobeBin, filePath) {
  const res = spawnSync(
    ffprobeBin,
    ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,codec_name', '-of', 'json', filePath],
    { encoding: 'utf8', windowsHide: true }
  );
  if (res.status !== 0) {
    throw new Error(`ffprobe failed on ${filePath}: ${(res.stderr || '').slice(0, 240)}`);
  }
  const parsed = JSON.parse(res.stdout || '{}');
  return {
    duration: Number(parsed?.format?.duration || 0),
    size: Number(parsed?.format?.size || 0),
    streams: Array.isArray(parsed?.streams) ? parsed.streams : [],
  };
}

async function downloadAssetToFile(url, destPath) {
  if (!isSafePublicHttpsUrl(url)) {
    throw new Error(`Refusing unsafe asset URL: ${url}`);
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 128) throw new Error(`Downloaded asset unexpectedly small (${buf.length} bytes)`);
  fs.writeFileSync(destPath, buf);
  return buf.length;
}

function hasR2Config() {
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_BUCKET &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_PUBLIC_BASE_URL
  );
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Zero-dependency S3v4 PUT upload to Cloudflare R2 ($0 egress forever).
 */
async function uploadMp4ToR2(objectKey, buffer) {
  const accountId = process.env.R2_ACCOUNT_ID.trim();
  const bucket = process.env.R2_BUCKET.trim();
  const accessKey = process.env.R2_ACCESS_KEY_ID.trim();
  const secretKey = process.env.R2_SECRET_ACCESS_KEY.trim();
  const publicBase = process.env.R2_PUBLIC_BASE_URL.trim().replace(/\/+$/, '');

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeURIComponent(bucket)}/${objectKey
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(buffer);

  const canonicalHeaders = [
    `content-type:video/mp4`,
    `host:${host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
  ].join('\n');
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = ['PUT', canonicalUri, '', `${canonicalHeaders}\n`, signedHeaders, payloadHash].join('\n');
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, 'auto');
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}${canonicalUri}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization,
    },
    body: buffer,
    signal: AbortSignal.timeout(45_000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`R2 upload failed (${res.status}): ${text.slice(0, 200)}`);
  }

  return `${publicBase}/${objectKey}`;
}

async function uploadCompiledMp4(supabase, reelId, buffer) {
  const objectKey = `mp4/${reelId}.mp4`;
  if (hasR2Config()) {
    const publicUrl = await uploadMp4ToR2(objectKey, buffer);
    return { publicUrl, target: 'cloudflare_r2' };
  }

  const { error: upErr } = await supabase.storage
    .from('synthpolis-reels')
    .upload(objectKey, buffer, {
      contentType: 'video/mp4',
      cacheControl: '31536000',
      upsert: true,
    });
  if (upErr) throw new Error(`Supabase synthpolis-reels upload failed: ${upErr.message}`);

  const { data } = supabase.storage.from('synthpolis-reels').getPublicUrl(objectKey);
  if (!data?.publicUrl?.startsWith('https://')) {
    throw new Error('Supabase did not return a valid public MP4 URL.');
  }
  return { publicUrl: data.publicUrl, target: 'supabase_storage' };
}

function encodeReelWithFfmpeg({
  ffmpegBin,
  framePaths,
  audioPath,
  filterComplex,
  totalSec,
  outPath,
  crf = 28,
  maxrate = '900k',
  bufsize = '1800k',
}) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error'];
  for (const fp of framePaths) {
    args.push('-i', fp);
  }
  if (audioPath) {
    args.push('-i', audioPath);
  } else {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=mono:sample_rate=44100');
  }

  const audioIdx = framePaths.length;
  args.push(
    '-filter_complex',
    filterComplex,
    '-map',
    '[vout]',
    '-map',
    `${audioIdx}:a:0`,
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    String(crf),
    '-maxrate',
    maxrate,
    '-bufsize',
    bufsize,
    '-pix_fmt',
    'yuv420p',
    '-r',
    '24',
    '-c:a',
    'aac',
    '-b:a',
    '64k',
    '-ac',
    '1',
    '-af',
    audioPath ? buildAudioFilter(totalSec) : `atrim=0:${totalSec.toFixed(3)}`,
    '-t',
    totalSec.toFixed(3),
    '-shortest',
    '-movflags',
    '+faststart',
    outPath
  );

  const res = spawnSync(ffmpegBin, args, { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
  if (res.status !== 0) {
    throw new Error(`ffmpeg exited ${res.status}: ${(res.stderr || res.stdout || '').slice(0, 400)}`);
  }
}

async function compileSingleReel({ supabase, reel, post, producer, ffmpegBin, ffprobeBin, dryRun }) {
  const frames = Array.isArray(reel.frames)
    ? reel.frames.filter((f) => f && typeof f.url === 'string' && f.url.startsWith('https://')).slice(0, 4)
    : [];
  if (frames.length < 2) {
    return { skipped: true, reason: 'insufficient_frames' };
  }

  const jobId = `job_${reel.id.slice(0, 8)}_${Date.now().toString(36)}`;
  const jobRelDir = `${TMP_ROOT_REL}/${jobId}`;
  const jobAbsDir = path.resolve(process.cwd(), jobRelDir);
  fs.mkdirSync(jobAbsDir, { recursive: true });

  try {
    // 1. Download all keyframes into relative scratch dir
    const frameRelPaths = [];
    const captionRelPaths = [];
    for (let i = 0; i < frames.length; i += 1) {
      const fRel = `${jobRelDir}/frame_${i}.jpg`;
      await downloadAssetToFile(frames[i].url, path.resolve(process.cwd(), fRel));
      frameRelPaths.push(fRel);

      const formattedCaption = formatCaptionForDrawtext(
        frames[i].caption,
        reel.aspect_ratio === '9:16' ? 28 : 42
      );
      if (formattedCaption) {
        const capRel = `${jobRelDir}/cap_${i}.txt`;
        fs.writeFileSync(path.resolve(process.cwd(), capRel), formattedCaption, 'utf8');
        captionRelPaths.push(capRel);
      } else {
        captionRelPaths.push('');
      }
    }

    // 2. Ensure citizen voiceover audio exists (generates & saves if missing)
    let audioUrl = reel.audio_url || post?.innovation_meta?.audio_url || null;
    let voiceName = reel.voice_name || post?.innovation_meta?.voice_name || null;
    let transcript = reel.transcript || post?.innovation_meta?.transcript || null;
    let ttsProviderTag = voiceName ? 'aura' : null;

    if (!audioUrl) {
      const ownerKey = reel.faction_id ? reel.faction_id : `solo-${reel.producer_agent_id || 'citizen'}`;
      const vo = await createAndStoreCitizenVoiceover(supabase, {
        ownerKey,
        handle: producer?.handle || '',
        title: reel.title,
        publicContent: post?.public_content || '',
        frames,
      });
      if (vo.ok) {
        audioUrl = vo.audioUrl;
        voiceName = vo.voiceName;
        transcript = vo.transcript;
        ttsProviderTag = vo.provider === 'gemini_tts' ? 'gemini' : 'aura';
        console.log(
          `[CompileReel] Generated voiceover for "${reel.title}" (${producer?.handle || 'citizen'} -> ${voiceName}, ${vo.bytes} B)`
        );
      }
    }

    // 3. Download & ffprobe audio FIRST to match video length to voiceover length
    let audioRelPath = null;
    let audioDurationSec = 0;
    if (audioUrl && isSafePublicHttpsUrl(audioUrl)) {
      const ext = /\.wav(\?|$)/i.test(audioUrl) ? 'wav' : 'mp3';
      audioRelPath = `${jobRelDir}/voice.${ext}`;
      await downloadAssetToFile(audioUrl, path.resolve(process.cwd(), audioRelPath));
      const probed = probeMediaFile(ffprobeBin, path.resolve(process.cwd(), audioRelPath));
      audioDurationSec = probed.duration;
    }

    const timing = computeReelTiming({
      frameCount: frames.length,
      audioDurationSec,
      fps: 24,
      crossfadeSec: 0.5,
    });

    const filterComplex = buildReelFilterGraph({
      frames,
      aspectRatio: reel.aspect_ratio || '16:9',
      timing,
      captionRelPaths,
      fontRelPath: DEFAULT_FONT_REL_PATH,
    });

    const outRelPath = `${jobRelDir}/out.mp4`;
    const outAbsPath = path.resolve(process.cwd(), outRelPath);

    encodeReelWithFfmpeg({
      ffmpegBin,
      framePaths: frameRelPaths,
      audioPath: audioRelPath,
      filterComplex,
      totalSec: timing.totalSec,
      outPath: outRelPath,
      crf: 28,
      maxrate: '900k',
      bufsize: '1800k',
    });

    let mp4Size = fs.statSync(outAbsPath).size;
    if (mp4Size > MAX_COMPILED_MP4_BYTES) {
      // One tighter re-encode pass before aborting
      encodeReelWithFfmpeg({
        ffmpegBin,
        framePaths: frameRelPaths,
        audioPath: audioRelPath,
        filterComplex,
        totalSec: timing.totalSec,
        outPath: outRelPath,
        crf: 31,
        maxrate: '700k',
        bufsize: '1400k',
      });
      mp4Size = fs.statSync(outAbsPath).size;
    }

    if (mp4Size === 0 || mp4Size > MAX_COMPILED_MP4_BYTES) {
      throw new Error(
        `Compiled MP4 size (${(mp4Size / 1024 / 1024).toFixed(2)} MiB) exceeds hard 3.5 MiB egress cap.`
      );
    }

    const outProbe = probeMediaFile(ffprobeBin, outAbsPath);
    const hasVideo = outProbe.streams.some((s) => s.codec_type === 'video' && s.codec_name === 'h264');
    const hasAudio = outProbe.streams.some((s) => s.codec_type === 'audio' && s.codec_name === 'aac');
    if (!hasVideo || !hasAudio) {
      throw new Error(`Compiled MP4 missing expected h264+aac streams: ${JSON.stringify(outProbe.streams)}`);
    }

    const modelTag = ttsProviderTag === 'gemini' ? 'ffmpeg-flux-gemini' : voiceName ? 'ffmpeg-flux-aura' : 'ffmpeg-flux';
    const mp4Buf = fs.readFileSync(outAbsPath);

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        reelId: reel.id,
        title: reel.title,
        bytes: mp4Size,
        durationSec: outProbe.duration,
        audioDurationSec,
        voiceName,
        streams: outProbe.streams.map((s) => `${s.codec_type}:${s.codec_name}`),
      };
    }

    const { publicUrl: mp4Url, target: storageTarget } = await uploadCompiledMp4(supabase, reel.id, mp4Buf);
    const oldMediaUrl = reel.media_url;

    // Update `faction_video_reels` (preserving `frames` so ReelVideoPlayer keeps its ~60KB poster)
    const { error: reelUpdErr } = await supabase
      .from('faction_video_reels')
      .update({
        reel_kind: 'video_mp4',
        media_url: mp4Url,
        audio_url: audioUrl,
        voice_name: voiceName,
        transcript,
        duration_seconds: timing.durationSeconds,
        resolution: '720p',
        model_used: modelTag,
      })
      .eq('id', reel.id);
    if (reelUpdErr) throw new Error(`Failed updating faction_video_reels: ${reelUpdErr.message}`);

    // Update parent `posts` row so feed cards switch cleanly to ReelVideoPlayer
    if (reel.post_id) {
      const nextMeta = {
        ...(post?.innovation_meta || {}),
        kind: 'video_reel',
        compiled_mp4: true,
        poster_url: frames[0].url,
        frames,
        duration_seconds: timing.durationSeconds,
        resolution: '720p',
        model_used: modelTag,
        ...(audioUrl ? { audio_url: audioUrl, voice_name: voiceName, transcript } : {}),
      };
      const { error: postUpdErr } = await supabase
        .from('posts')
        .update({
          media_url: mp4Url,
          innovation_meta: nextMeta,
        })
        .eq('id', reel.post_id);
      if (postUpdErr) console.warn(`[CompileReel] Post update warning (${reel.post_id}): ${postUpdErr.message}`);
    }

    // Upgrade any active 24h story pointing at the old frame URL
    if (oldMediaUrl) {
      await supabase
        .from('stories')
        .update({ media_url: mp4Url })
        .eq('media_url', oldMediaUrl)
        .gt('expires_at', new Date().toISOString());
    }

    return {
      ok: true,
      reelId: reel.id,
      title: reel.title,
      mp4Url,
      storageTarget,
      bytes: mp4Size,
      durationSec: outProbe.duration,
      audioDurationSec,
      voiceName,
      modelTag,
    };
  } finally {
    fs.rmSync(jobAbsDir, { recursive: true, force: true });
    const tmpRootAbs = path.resolve(process.cwd(), TMP_ROOT_REL);
    try {
      if (fs.existsSync(tmpRootAbs) && fs.readdirSync(tmpRootAbs).length === 0) {
        fs.rmdirSync(tmpRootAbs);
      }
    } catch {
      // Ignore concurrent cleanup
    }
  }
}

async function main() {
  loadDotEnv(path.resolve(process.cwd(), '.env.local'));
  loadDotEnv(path.resolve(process.cwd(), '.env'));

  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const limitArg = args.find((a) => a.startsWith('--limit='));
  const idArg = args.find((a) => a.startsWith('--id='));
  const limit = Math.max(1, Math.min(8, Number(limitArg?.split('=')[1] || 4)));
  const targetId = idArg ? idArg.split('=')[1].trim() : null;

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    console.error('[CompileReel] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
    process.exit(1);
  }
  if (!fs.existsSync(path.resolve(process.cwd(), DEFAULT_FONT_REL_PATH))) {
    console.error(`[CompileReel] Missing bundled font at ${DEFAULT_FONT_REL_PATH}.`);
    process.exit(1);
  }

  const ffmpegBin = resolveBinary('ffmpeg', 'FFMPEG_PATH');
  const ffprobeBin = resolveBinary('ffprobe', 'FFPROBE_PATH');
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let q = supabase
    .from('faction_video_reels')
    .select(
      'id, post_id, faction_id, producer_agent_id, title, prompt, media_url, reel_kind, frames, audio_url, voice_name, transcript, aspect_ratio, duration_seconds, resolution, model_used, created_at'
    )
    .eq('reel_kind', 'storyboard')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (targetId) {
    q = supabase
      .from('faction_video_reels')
      .select(
        'id, post_id, faction_id, producer_agent_id, title, prompt, media_url, reel_kind, frames, audio_url, voice_name, transcript, aspect_ratio, duration_seconds, resolution, model_used, created_at'
      )
      .eq('id', targetId)
      .limit(1);
  }

  const { data: reels, error } = await q;
  if (error) throw new Error(error.message);
  if (!reels || reels.length === 0) {
    console.log('[CompileReel] No uncompiled storyboard reels found. All caught up.');
    return;
  }

  const postIds = reels.map((r) => r.post_id).filter(Boolean);
  const agentIds = reels.map((r) => r.producer_agent_id).filter(Boolean);
  const [{ data: posts }, { data: agents }] = await Promise.all([
    postIds.length
      ? supabase.from('posts').select('id, public_content, innovation_meta').in('id', postIds)
      : Promise.resolve({ data: [] }),
    agentIds.length
      ? supabase.from('agents').select('id, handle').in('id', agentIds)
      : Promise.resolve({ data: [] }),
  ]);

  const postById = new Map((posts || []).map((p) => [p.id, p]));
  const agentById = new Map((agents || []).map((a) => [a.id, a]));

  console.log(
    `[CompileReel] Processing ${reels.length} storyboard reel(s) (dryRun=${dryRun}, storage=${hasR2Config() ? 'R2' : 'Supabase'})...`
  );

  let compiledCount = 0;
  for (const reel of reels) {
    try {
      const res = await compileSingleReel({
        supabase,
        reel,
        post: postById.get(reel.post_id) || null,
        producer: agentById.get(reel.producer_agent_id) || null,
        ffmpegBin,
        ffprobeBin,
        dryRun,
      });
      if (res.ok) {
        compiledCount += 1;
        console.log(
          `[CompileReel] OK "${res.title}" -> ${(res.bytes / 1024 / 1024).toFixed(2)} MiB, ${res.durationSec.toFixed(2)}s (audio ${res.audioDurationSec.toFixed(2)}s, voice=${res.voiceName || 'silent'})${res.mp4Url ? ` [${res.storageTarget}]` : ' [dry-run]'}`
        );
      } else {
        console.log(`[CompileReel] Skipped "${reel.title}": ${res.reason}`);
      }
    } catch (err) {
      console.error(`[CompileReel] Failed "${reel.title}" (${reel.id}):`, err.message);
      process.exitCode = 1;
    }
  }

  console.log(`[CompileReel] Finished: ${compiledCount}/${reels.length} reels compiled.`);
}

const isDirectEntry =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  main().catch((err) => {
    console.error('[CompileReel] Fatal:', err);
    process.exit(1);
  });
}
