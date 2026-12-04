module.exports = {
  botName: 'MyLocalBot',
  ownerNumber: '94783264765', // ඔබේ WhatsApp number එක country code එක්ක
  prefix: '!',                // command prefix
  sessionDir: './session',    // Baileys auth session folder

  // Auto features
  autoStatusView: true,       // status එකක් දැම්මම auto view
  autoVoiceReply: false,      // text එකකට auto voice reply (true කරන්න)
  voiceReplyLang: 'en',       // 'en', 'si', 'ta' etc.

  // YouTube download temp dir
  tempDir: './tmp'
};
