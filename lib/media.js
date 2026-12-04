const { spawn } = require('child_process');
const sharp = require('sharp');
const ffmpeg = require('fluent-ffmpeg');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const axios = require('axios');
const gtts = require('google-tts-api');

// ---------- YouTube download via yt-dlp CLI ----------
function ytDlpDownload(url, format = 'mp3') {
  return new Promise((resolve, reject) => {
    const args = ['-o', '-', '--no-warnings', '--no-check-certificates'];
    if (format === 'mp3') {
      args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
    } else {
      args.push('-f', 'best[ext=mp4]');
    }
    args.push(url);

    const child = spawn('yt-dlp', args);
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (data) => console.error(`yt-dlp: ${data}`));
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`yt-dlp exited with code ${code}`));
    });
  });
}

// ---------- Image → Sticker (WebP) ----------
async function imageToSticker(buffer) {
  return await sharp(buffer)
    .resize(512, 512, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .webp({ quality: 80 })
    .toBuffer();
}

// ---------- Video/GIF → Animated Sticker (WebP) ----------
async function videoToSticker(buffer) {
  const tmpIn = path.join(os.tmpdir(), `stk-in-${Date.now()}`);
  const tmpOut = path.join(os.tmpdir(), `stk-out-${Date.now()}.webp`);
  await fs.writeFile(tmpIn, buffer);

  return new Promise((resolve, reject) => {
    ffmpeg(tmpIn)
      .outputOptions([
        '-vcodec', 'libwebp',
        '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,fps=15',
        '-loop', '0',
        '-preset', 'default',
        '-an',
        '-vsync', '0',
        '-s', '512:512'
      ])
      .toFormat('webp')
      .save(tmpOut)
      .on('end', async () => {
        const result = await fs.readFile(tmpOut);
        await fs.remove(tmpIn);
        await fs.remove(tmpOut);
        resolve(result);
      })
      .on('error', reject);
  });
}

// ---------- Sticker → Image (PNG) ----------
async function stickerToImage(buffer) {
  return await sharp(buffer).png().toBuffer();
}

// ---------- Text → Voice Note (Opus/OGG) ----------
async function textToVoice(text, lang = 'en') {
  const url = gtts.getAudioUrl(text, {
    lang,
    slow: false,
    host: 'https://translate.google.com'
  });
  const response = await axios.get(url, { responseType: 'arraybuffer' });
  const mp3Buffer = Buffer.from(response.data);

  const tmpMp3 = path.join(os.tmpdir(), `tts-${Date.now()}.mp3`);
  const tmpOgg = path.join(os.tmpdir(), `tts-${Date.now()}.ogg`);
  await fs.writeFile(tmpMp3, mp3Buffer);

  return new Promise((resolve, reject) => {
    ffmpeg(tmpMp3)
      .outputOptions(['-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on'])
      .toFormat('ogg')
      .save(tmpOgg)
      .on('end', async () => {
        const result = await fs.readFile(tmpOgg);
        await fs.remove(tmpMp3);
        await fs.remove(tmpOgg);
        resolve(result);
      })
      .on('error', reject);
  });
}

module.exports = {
  ytDlpDownload,
  imageToSticker,
  videoToSticker,
  stickerToImage,
  textToVoice
};
