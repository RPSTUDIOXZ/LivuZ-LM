const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  jidNormalizedUser
} = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const P = require('pino');
const qrcode = require('qrcode-terminal');
const fs = require('fs-extra');
const config = require('./config');
const media = require('./lib/media');

// Session folder එක හදන්න
fs.ensureDirSync(config.sessionDir);
fs.ensureDirSync(config.tempDir);

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(config.sessionDir);

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false, // අපි පස්සේ manual print කරමු
    logger: P({ level: 'silent' }),
    browser: ['MyLocalBot', 'Chrome', '1.0.0']
  });

  // QR code එක terminal එකේ print කරන්න
  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('\n📱 Scan this QR code with WhatsApp:\n');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error instanceof Boom &&
        lastDisconnect.error.output.statusCode !== DisconnectReason.loggedOut;

      console.log('Connection closed. Reconnecting...', shouldReconnect);
      if (shouldReconnect) startBot();
      else console.log('Logged out. Delete session folder and restart.');
    } else if (connection === 'open') {
      console.log(`✅ ${config.botName} is connected!`);
    }
  });

  sock.ev.on('creds.update', saveCreds);

  // ---------- Message Handler ----------
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      try {
        if (!msg.message) continue;

        const from = msg.key.remoteJid;
        const isStatus = from === 'status@broadcast';

        // ===== Auto Status View =====
        if (config.autoStatusView && isStatus) {
          await sock.readMessages([msg.key]);
          console.log('👁️ Status viewed');
          continue; // status එකට වෙන commands process කරන්න එපා
        }

        // Ignore own messages (optional)
        if (msg.key.fromMe) continue;

        // Extract text
        const text =
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          '';

        // ===== Auto Voice Reply (text → voice) =====
        if (
          config.autoVoiceReply &&
          text &&
          !text.startsWith(config.prefix) &&
          !isStatus
        ) {
          try {
            const voiceBuffer = await media.textToVoice(
              text,
              config.voiceReplyLang
            );
            await sock.sendMessage(from, {
              audio: voiceBuffer,
              mimetype: 'audio/ogg; codecs=opus',
              ptt: true
            });
            console.log('🔊 Auto voice reply sent');
          } catch (e) {
            console.error('Auto voice reply error:', e.message);
          }
          continue; // voice reply එකක් යැව්වා නම් command process කරන්න එපා
        }

        // ===== Command Parsing =====
        if (!text.startsWith(config.prefix)) continue;

        const args = text.slice(config.prefix.length).trim().split(/ +/);
        const command = args.shift().toLowerCase();

        // ---------- !ytmp3 <url> ----------
        if (command === 'ytmp3') {
          const url = args[0];
          if (!url) {
            await sock.sendMessage(from, { text: '❌ Usage: !ytmp3 <YouTube URL>' });
            continue;
          }
          await sock.sendMessage(from, { text: '⏳ Downloading audio...' });
          const buffer = await media.ytDlpDownload(url, 'mp3');
          await sock.sendMessage(from, {
            audio: buffer,
            mimetype: 'audio/mpeg',
            fileName: 'audio.mp3'
          });
          console.log('🎵 MP3 sent');
        }

        // ---------- !ytmp4 <url> ----------
        else if (command === 'ytmp4') {
          const url = args[0];
          if (!url) {
            await sock.sendMessage(from, { text: '❌ Usage: !ytmp4 <YouTube URL>' });
            continue;
          }
          await sock.sendMessage(from, { text: '⏳ Downloading video...' });
          const buffer = await media.ytDlpDownload(url, 'mp4');
          await sock.sendMessage(from, {
            video: buffer,
            mimetype: 'video/mp4',
            fileName: 'video.mp4'
          });
          console.log('🎬 MP4 sent');
        }

        // ---------- !sticker (reply to image/video) ----------
        else if (command === 'sticker') {
          const quoted =
            msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
          if (!quoted) {
            await sock.sendMessage(from, {
              text: '❌ Image එකකට හෝ video එකකට reply කරලා !sticker කියන්න.'
            });
            continue;
          }

          const mediaMsg = {
            message: quoted,
            key: {
              remoteJid: from,
              id: msg.message.extendedTextMessage.contextInfo.stanzaId,
              participant: msg.message.extendedTextMessage.contextInfo.participant
            }
          };

          const buffer = await downloadMediaMessage(
            mediaMsg,
            'buffer',
            {},
            { logger: P({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
          );

          let stickerBuffer;
          if (
            quoted.imageMessage ||
            quoted.stickerMessage
          ) {
            stickerBuffer = await media.imageToSticker(buffer);
          } else if (quoted.videoMessage) {
            stickerBuffer = await media.videoToSticker(buffer);
          } else {
            await sock.sendMessage(from, { text: '❌ Unsupported media type.' });
            continue;
          }

          await sock.sendMessage(from, {
            sticker: stickerBuffer,
            mimetype: 'image/webp'
          });
          console.log('🖼️ Sticker sent');
        }

        // ---------- !toimg (reply to sticker) ----------
        else if (command === 'toimg') {
          const quoted =
            msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
          if (!quoted || !quoted.stickerMessage) {
            await sock.sendMessage(from, {
              text: '❌ Sticker එකකට reply කරලා !toimg කියන්න.'
            });
            continue;
          }

          const mediaMsg = {
            message: quoted,
            key: {
              remoteJid: from,
              id: msg.message.extendedTextMessage.contextInfo.stanzaId,
              participant: msg.message.extendedTextMessage.contextInfo.participant
            }
          };

          const buffer = await downloadMediaMessage(
            mediaMsg,
            'buffer',
            {},
            { logger: P({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
          );

          const pngBuffer = await media.stickerToImage(buffer);
          await sock.sendMessage(from, {
            image: pngBuffer,
            mimetype: 'image/png',
            fileName: 'sticker.png'
          });
          console.log('🖼️ Sticker → Image sent');
        }

        // ---------- !ping ----------
        else if (command === 'ping') {
          await sock.sendMessage(from, { text: '🏓 Pong!' });
        }

        // ---------- !help ----------
        else if (command === 'help') {
          const helpText = `
🤖 *${config.botName} Commands*
━━━━━━━━━━━━━━
!ytmp3 <url>   – YouTube → MP3
!ytmp4 <url>   – YouTube → MP4
!sticker       – Image/Video → Sticker (reply)
!toimg         – Sticker → Image (reply)
!ping          – Check bot
!help          – Show this menu
━━━━━━━━━━━━━━
          `.trim();
          await sock.sendMessage(from, { text: helpText });
        }
      } catch (err) {
        console.error('Handler error:', err.message);
      }
    }
  });
}

startBot();
