require('dotenv').config();
const fs = require('fs');
const { GoogleGenAI } = require('@google/genai');
const {
    Client, GatewayIntentBits, Partials, PermissionsBitField, EmbedBuilder,
    SlashCommandBuilder, REST, Routes, ActivityType, ChannelType,
    ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
    ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
    AuditLogEvent, AttachmentBuilder
} = require('discord.js');
const {
    joinVoiceChannel, createAudioPlayer, createAudioResource,
    getVoiceConnection, AudioPlayerStatus
} = require('@discordjs/voice');
const yts = require('yt-search');
const ytdlp = require('yt-dlp-exec');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || 'none' });

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.DirectMessages
    ],
    partials: [Partials.Channel]
});

const BOT_COLOR = '#2b2d31';
const DARK_COLOR = '#2b2d31';
const BOOST_COLOR = '#f1c40f';

const warnings = new Map(), queues = new Map(), stay247 = new Map(), spamMap = new Map();
const tempChannels = new Map(), waitingChannels = new Map(), nukeTracker = new Map();
const aiMemory = new Map(), xpCooldown = new Map();

const FAV_FILE = './favorites.json';
const SETTINGS_FILE = './settings.json';
const LEVELS_FILE = './levels.json';
const GIVEAWAYS_FILE = './giveaways.json';

function loadJSON(f) {
    if (!fs.existsSync(f)) fs.writeFileSync(f, '{}');
    try {
        return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
        return {};
    }
}

function saveJSON(f, d) {
    fs.writeFileSync(f, JSON.stringify(d, null, 2));
}

function embedMsg(text, color = BOT_COLOR) {
    return new EmbedBuilder().setColor(color).setDescription(text);
}

function parseDuration(str) {
    const match = str.trim().match(/^(\d+)\s*(s|m|h|d)$/i);
    if (!match) return null;
    const val = parseInt(match[1]);
    const unit = match[2].toLowerCase();
    const mult = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
    return val * mult[unit];
}

async function askGemini(prompt, username, userId) {
    const sys = `You are a smart, friendly Discord assistant developed by 3mora (a.m.i00). Reply naturally like a helpful friend in the same language as the user (Arabic or English). Do not introduce yourself unless asked. Keep responses clear and concise. User: ${username}.`;
    const history = aiMemory.get(userId) || [];
    const contextLines = history.map(h => `${h.role === 'user' ? username : 'Assistant'}: ${h.text}`).join('\n');
    const fullPrompt = contextLines ? `Previous conversation:\n${contextLines}\n\nNew message from ${username}: ${prompt}` : prompt;

    const modelsToTry = ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-3-flash'];
    for (const modelName of modelsToTry) {
        try {
            const response = await ai.models.generateContent({
                model: modelName,
                contents: fullPrompt,
                config: { systemInstruction: sys }
            });
            if (response.text) {
                history.push({ role: 'user', text: prompt });
                history.push({ role: 'assistant', text: response.text });
                if (history.length > 10) history.splice(0, history.length - 10);
                aiMemory.set(userId, history);
                return response.text;
            }
        } catch (e) {
            console.error(`Model ${modelName} Error:`, e.message);
        }
    }
    throw new Error('All Gemini models failed');
}

function getGuildSettings(id) {
    const a = loadJSON(SETTINGS_FILE);
    if (!a[id]) {
        a[id] = {
            logs: { messages: null, members: null, voice: null, server: null, boosts: null, security: null },
            autoRoleIds: [],
            botAutoRoleIds: [],
            aiChannelId: null,
            ticketCategoryId: null,
            ticketSupportRoleId: null,
            ticketLogChannelId: null,
            ticketCounter: 0,
            levelsEnabled: false,
            levelChannelId: null,
            levelRoles: {},
            welcomeChannelId: null,
            welcomeType: 'embed',
            welcomeColor: BOT_COLOR,
            welcomeThumbnail: 'user',
            welcomeBanner: null,
            welcomeMessage: 'Welcome {user} to **{server}**!',
            dmWelcomeEnabled: false,
            dmWelcomeMessage: 'Welcome {user} to **{server}**! Enjoy your stay.',
            boostChannelId: null,
            boostRoleId: null,
            boostGifUrl: 'https://cdn.discordapp.com/emojis/1106253726921400330.gif?size=128',
            boostMessage: null,
            tempVoiceCreatorId: null,
            tempVoiceCategoryId: null,
            voice247ChannelId: null,
            autoReplies: {},
            securityMaster: true,
            antiLinks: false,
            antiSpam: false,
            antiBadWords: false,
            antiNuke: false,
            badWords: ['fuck', 'bitch', 'shit']
        };
        saveJSON(SETTINGS_FILE, a);
    }
    if (!a[id].logs) a[id].logs = { messages: null, members: null, voice: null, server: null, boosts: null, security: null };
    if (!Array.isArray(a[id].autoRoleIds)) a[id].autoRoleIds = [];
    if (!Array.isArray(a[id].botAutoRoleIds)) a[id].botAutoRoleIds = [];
    if (!a[id].levelRoles) a[id].levelRoles = {};
    if (a[id].levelsEnabled === undefined) a[id].levelsEnabled = false;
    if (a[id].levelChannelId === undefined) a[id].levelChannelId = null;
    if (a[id].ticketCounter === undefined) a[id].ticketCounter = 0;
    if (a[id].securityMaster === undefined) a[id].securityMaster = true;
    if (!a[id].autoReplies) a[id].autoReplies = {};
    return a[id];
}

function updateGuildSettings(id, u) {
    const a = loadJSON(SETTINGS_FILE);
    a[id] = { ...getGuildSettings(id), ...u };
    saveJSON(SETTINGS_FILE, a);
}

async function sendLog(g, category, t, d, c = BOT_COLOR) {
    if (!g) return;
    const s = getGuildSettings(g.id);
    const channelId = s.logs?.[category] || s.logChannelId;
    if (!channelId) return;
    const ch = g.channels.cache.get(channelId);
    if (ch) {
        ch.send({
            embeds: [new EmbedBuilder().setColor(c).setTitle(t).setDescription(d).setTimestamp()]
        }).catch(() => {});
    }
}

async function finishGiveaway(messageId, forceReroll = false) {
    const allG = loadJSON(GIVEAWAYS_FILE);
    const gw = allG[messageId];
    if (!gw) return null;
    if (gw.ended && !forceReroll) return null;

    const guild = await client.guilds.fetch(gw.guildId).catch(() => null);
    if (!guild) return null;
    const ch = await guild.channels.fetch(gw.channelId).catch(() => null);
    if (!ch) return null;
    const msg = await ch.messages.fetch(messageId).catch(() => null);
    if (!msg) return null;

    gw.ended = true;
    allG[messageId] = gw;
    saveJSON(GIVEAWAYS_FILE, allG);

    const participants = [...new Set(gw.participants)];
    if (participants.length === 0) {
        const emptyEmb = new EmbedBuilder()
            .setColor('#ff3b3b')
            .setTitle(`Giveaway Ended: ${gw.prize}`)
            .setDescription('No valid participants entered this giveaway.')
            .setTimestamp();
        await msg.edit({ embeds: [emptyEmb], components: [] }).catch(() => {});
        return [];
    }

    const winners = [];
    const pool = [...participants];
    const count = Math.min(gw.winnerCount, pool.length);
    for (let idx = 0; idx < count; idx++) {
        const rand = Math.floor(Math.random() * pool.length);
        winners.push(pool.splice(rand, 1)[0]);
    }

    const winnerMentions = winners.map(id => `<@${id}>`).join(', ');
    const endEmb = new EmbedBuilder()
        .setColor(BOT_COLOR)
        .setTitle(`Giveaway Ended: ${gw.prize}`)
        .setDescription(
            `**Winner(s):** ${winnerMentions}\n` +
            `**Hosted by:** <@${gw.hostId}>\n` +
            `**Total Entries:** ${participants.length}`
        )
        .setTimestamp();

    await msg.edit({ embeds: [endEmb], components: [] }).catch(() => {});
    await ch.send({
        content: winnerMentions,
        embeds: [embedMsg(`Congratulations ${winnerMentions}! You won **${gw.prize}**!`)]
    }).catch(() => {});
    return winners;
}

function buildBoostEmbed(member, s) {
    const roleMention = s.boostRoleId ? `<@&${s.boostRoleId}>` : '**Booster**';
    const defaultDesc =
        `<@${member.id}> ✨\n\n` +
        `**Booster**\n` +
        `• شكراً لـ دعمك لـ سيرفر **${member.guild.name}** لقد حصلت على رتبة [ ${roleMention} ]\n` +
        `• Thank you for boosting **${member.guild.name}**! You have received the [ ${roleMention} ] role.\n\n` +
        `• **مميزات الرتبة | Role Perks:**\n` +
        `• 1 - استخدام ايموجيات وستكرات من خارج السيرفر | Use external emojis & stickers\n` +
        `• 2 - ايموجيات للـ رسائل | Add reactions to messages\n` +
        `• 3 - فتح شات وروم الداعمين | Access to Boosters chat & voice channel`;

    const desc = s.boostMessage
        ? s.boostMessage
            .replace(/{user}/g, `<@${member.id}>`)
            .replace(/{server}/g, member.guild.name)
            .replace(/{role}/g, roleMention)
        : defaultDesc;

    const emb = new EmbedBuilder()
        .setColor(BOOST_COLOR)
        .setTitle('Server Boosted!')
        .setDescription(desc)
        .setTimestamp();

    if (s.boostGifUrl) emb.setThumbnail(s.boostGifUrl);
    return emb;
}

function buildTempVoiceInterface() {
    const emb = new EmbedBuilder()
        .setColor(DARK_COLOR)
        .setTitle('TempVoice Control Interface')
        .setDescription(
            'Use the buttons below to manage your temporary voice channel:\n\n' +
            '✏️ **Name** | 👥 **Limit** | 🔒 **Privacy** | ⏳ **Waiting** | 💬 **Chat**\n' +
            '✅ **Trust** | ❌ **Untrust** | 📩 **Invite** | 👢 **Kick** | 🌐 **Region**\n' +
            '🚫 **Block** | 🔓 **Unblock** | 👑 **Claim** | 🔁 **Transfer** | 🗑️ **Delete**'
        );

    const rows = [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('tv_name').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_limit').setEmoji('👥').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_privacy').setEmoji('🔒').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_waiting').setEmoji('⏳').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_chat').setEmoji('💬').setStyle(ButtonStyle.Secondary)
        ),
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('tv_trust').setEmoji('✅').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_untrust').setEmoji('❌').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_invite').setEmoji('📩').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_kick').setEmoji('👢').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_region').setEmoji('🌐').setStyle(ButtonStyle.Secondary)
        ),
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('tv_block').setEmoji('🚫').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_unblock').setEmoji('🔓').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_claim').setEmoji('👑').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_transfer').setEmoji('🔁').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('tv_delete').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
        )
    ];
    return { embeds: [emb], components: rows };
}

function buildNowPlayingEmbed(q) {
    const s = q.songs[0], vol = Math.round(q.volume * 100), upcoming = q.songs.slice(1);
    let queueText = 'No upcoming tracks';
    if (upcoming.length > 0) {
        const lines = upcoming.slice(0, 5).map((item, idx) => `${idx + 1}. ${item.title}`);
        if (upcoming.length > 5) lines.push(`... and ${upcoming.length - 5} more`);
        queueText = lines.join('\n');
    }
    const emb = new EmbedBuilder()
        .setColor(BOT_COLOR)
        .setTitle('Now Playing')
        .setDescription(`[${s.title}](${s.url})`)
        .addFields(
            { name: 'Channel', value: s.channel || 'Unknown', inline: true },
            { name: 'Duration', value: s.duration || 'Live', inline: true },
            { name: 'Volume', value: `${vol}%`, inline: true },
            { name: 'Published', value: s.published || 'Unknown', inline: false },
            { name: `Queue (${upcoming.length})`, value: queueText, inline: false }
        )
        .setTimestamp();
    if (s.thumbnail) emb.setImage(s.thumbnail);
    return emb;
}

function getControlRows(p = false, l = 'off', v = 50) {
    const lbl = { off: 'Loop: Off', track: 'Loop: Track', queue: 'Loop: Queue' };
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('music_back').setLabel('Back').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('music_pause').setLabel(p ? 'Resume' : 'Pause').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('music_stop').setLabel('Stop').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId('music_skip').setLabel('Next').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('music_disconnect').setLabel('Disconnect').setStyle(ButtonStyle.Danger)
        ),
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('music_loop').setLabel(lbl[l]).setStyle(l === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success),
            new ButtonBuilder().setCustomId('music_seek_btn').setLabel('Seek').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('music_vol_btn').setLabel(`Vol: ${v}%`).setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('music_fav_btn').setLabel('Save').setStyle(ButtonStyle.Secondary)
        )
    ];
}

async function updatePlayerMessage(q) {
    if (!q || !q.panelMessage || !q.songs.length) return;
    await q.panelMessage.edit({
        embeds: [buildNowPlayingEmbed(q)],
        components: getControlRows(q.paused, q.loopMode, Math.round(q.volume * 100))
    }).catch(() => {});
}

function playNextTrack(gid, sec = 0) {
    const q = queues.get(gid);
    if (!q || !q.songs.length) return;
    const t = q.songs[0];
    q.isSeeking = false;
    q.seekOffset = sec;
    q.startedAt = Date.now();
    let res;
    if (t.isRadio) res = createAudioResource(t.url, { inlineVolume: true });
    else {
        const opts = { output: '-', quiet: true, format: 'bestaudio[ext=webm]/bestaudio', limitRate: '1M' };
        if (sec > 0) opts.postprocessorArgs = `ffmpeg:-ss ${sec}`;
        res = createAudioResource(ytdlp.exec(t.url, opts, { stdio: ['ignore', 'pipe', 'ignore'] }).stdout, { inlineVolume: true });
    }
    res.volume.setVolume(q.volume);
    q.resource = res;
    q.paused = false;
    q.player.play(res);
    updatePlayerMessage(q);
}

function getOrCreateQueue(g, vc, tc) {
    if (!queues.has(g.id)) {
        const player = createAudioPlayer();
        const q = {
            voiceChannel: vc,
            textChannel: tc,
            connection: null,
            player,
            resource: null,
            panelMessage: null,
            songs: [],
            history: [],
            volume: 0.5,
            paused: false,
            loopMode: 'off',
            isSeeking: false,
            seekOffset: 0,
            startedAt: 0
        };
        player.on(AudioPlayerStatus.Idle, () => {
            if (q.isSeeking) return;
            if (q.loopMode === 'queue') {
                const f = q.songs.shift();
                if (f) { q.history.push(f); q.songs.push(f); }
            } else if (q.loopMode !== 'track') {
                const finished = q.songs.shift();
                if (finished) q.history.push(finished);
            }
            if (q.songs.length) playNextTrack(g.id, 0);
        });
        queues.set(g.id, q);
    }
    const q = queues.get(g.id);
    q.voiceChannel = vc;
    q.textChannel = tc;
    if (!q.connection || q.connection.state.status === 'destroyed') {
        q.connection = joinVoiceChannel({
            channelId: vc.id,
            guildId: g.id,
            adapterCreator: g.voiceAdapterCreator,
            selfDeaf: true
        });
        q.connection.subscribe(q.player);
    }
    return q;
}

async function checkAntiNuke(guild, executorId, actionName) {
    const s = getGuildSettings(guild.id);
    if (!s.securityMaster || !s.antiNuke) return;
    if (!executorId || executorId === client.user.id || executorId === guild.ownerId) return;

    const key = `${guild.id}-${executorId}`;
    const now = Date.now();
    const actions = (nukeTracker.get(key) || []).filter(t => now - t < 15000);
    actions.push(now);
    nukeTracker.set(key, actions);

    if (actions.length >= 2) {
        nukeTracker.delete(key);
        const member = await guild.members.fetch(executorId).catch(() => null);
        if (member && member.kickable) {
            await member.kick(`Anti-Nuke Protection: Unauthorized ${actionName}`).catch(() => {});
            sendLog(guild, 'security', 'Anti-Nuke Triggered', `Kicked **${member.user.tag}** (<@${executorId}>) for excessive **${actionName}**.`, '#ff3b3b');
        }
    }
}

const commands = [
    new SlashCommandBuilder().setName('help').setDescription('Show all commands'),
    new SlashCommandBuilder().setName('ping').setDescription('Bot latency'),
    new SlashCommandBuilder().setName('developer').setDescription('View information about the bot developer'),
    new SlashCommandBuilder().setName('ai').setDescription('Ask AI anything (with conversation memory)')
        .addStringOption(o => o.setName('prompt').setDescription('Your question or message').setRequired(true)),
    new SlashCommandBuilder().setName('resetai').setDescription('Clear your personal AI conversation memory'),
    new SlashCommandBuilder().setName('setaichannel').setDescription('Set or disable a dedicated AI auto-reply channel (Admin)')
        .addChannelOption(o => o.setName('channel').setDescription('Leave empty to disable dedicated AI channel').addChannelTypes(ChannelType.GuildText)),
    new SlashCommandBuilder().setName('ticketsetup').setDescription('Setup the Ticket Support Panel (Admin)')
        .addChannelOption(o => o.setName('channel').setDescription('Channel to send the ticket panel').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addRoleOption(o => o.setName('support_role').setDescription('Staff role that can view tickets').setRequired(true))
        .addChannelOption(o => o.setName('category').setDescription('Category to open tickets inside').addChannelTypes(ChannelType.GuildCategory))
        .addChannelOption(o => o.setName('transcript_channel').setDescription('Channel to save closed ticket transcripts').addChannelTypes(ChannelType.GuildText))
        .addStringOption(o => o.setName('title').setDescription('Panel title'))
        .addStringOption(o => o.setName('description').setDescription('Panel description')),
    new SlashCommandBuilder().setName('giveaway').setDescription('Manage Giveaways (Admin)')
        .addSubcommand(s => s.setName('start').setDescription('Start a new giveaway')
            .addStringOption(o => o.setName('duration').setDescription('Duration (e.g. 10m, 2h, 1d)').setRequired(true))
            .addIntegerOption(o => o.setName('winners').setDescription('Number of winners').setRequired(true))
            .addStringOption(o => o.setName('prize').setDescription('Prize name').setRequired(true))
            .addChannelOption(o => o.setName('channel').setDescription('Target channel (Default: current)').addChannelTypes(ChannelType.GuildText)))
        .addSubcommand(s => s.setName('end').setDescription('End a giveaway immediately')
            .addStringOption(o => o.setName('message_id').setDescription('Giveaway message ID').setRequired(true)))
        .addSubcommand(s => s.setName('reroll').setDescription('Pick new winner(s) for an ended giveaway')
            .addStringOption(o => o.setName('message_id').setDescription('Giveaway message ID').setRequired(true))),
    new SlashCommandBuilder().setName('levelsystem').setDescription('Enable/Disable Levels & set dedicated Level-Up channel (Admin)')
        .addSubcommand(s => s.setName('toggle').setDescription('Turn the Levels & XP system ON or OFF')
            .addBooleanOption(o => o.setName('enabled').setDescription('True = Enable, False = Disable').setRequired(true)))
        .addSubcommand(s => s.setName('channel').setDescription('Set dedicated channel for level-up announcements')
            .addChannelOption(o => o.setName('channel').setDescription('Target text channel (leave empty to announce in active chat)').addChannelTypes(ChannelType.GuildText)))
        .addSubcommand(s => s.setName('status').setDescription('Check Levels system status and channel')),
    new SlashCommandBuilder().setName('rank').setDescription('Check your current level and XP')
        .addUserOption(o => o.setName('user').setDescription('Target member')),
    new SlashCommandBuilder().setName('leaderboard').setDescription('View top 10 active members in the server'),
    new SlashCommandBuilder().setName('levelrole').setDescription('Configure automatic role rewards for levels (Admin)')
        .addSubcommand(s => s.setName('add').setDescription('Assign a role to a level')
            .addIntegerOption(o => o.setName('level').setDescription('Required level').setRequired(true))
            .addRoleOption(o => o.setName('role').setDescription('Role reward').setRequired(true)))
        .addSubcommand(s => s.setName('remove').setDescription('Remove role reward from a level')
            .addIntegerOption(o => o.setName('level').setDescription('Level number').setRequired(true)))
        .addSubcommand(s => s.setName('list').setDescription('List all level rewards')),
    new SlashCommandBuilder().setName('autorole').setDescription('Manage automatic roles for new members & bots (Admin)')
        .addSubcommand(s => s.setName('add').setDescription('Add an auto-role on join')
            .addRoleOption(o => o.setName('role').setDescription('Role to give automatically').setRequired(true))
            .addStringOption(o => o.setName('target').setDescription('Who gets this role? (Default: Members)').addChoices(
                { name: 'Members (Humans)', value: 'members' },
                { name: 'Bots', value: 'bots' }
            )))
        .addSubcommand(s => s.setName('remove').setDescription('Remove an auto-role')
            .addRoleOption(o => o.setName('role').setDescription('Role to remove').setRequired(true))
            .addStringOption(o => o.setName('target').setDescription('Target list (Default: Both)').addChoices(
                { name: 'Members (Humans)', value: 'members' },
                { name: 'Bots', value: 'bots' },
                { name: 'Both', value: 'both' }
            )))
        .addSubcommand(s => s.setName('list').setDescription('View all active auto-roles for members & bots'))
        .addSubcommand(s => s.setName('clear').setDescription('Disable and clear auto-roles')
            .addStringOption(o => o.setName('target').setDescription('Which list to clear (Default: All)').addChoices(
                { name: 'All (Members & Bots)', value: 'all' },
                { name: 'Members Only', value: 'members' },
                { name: 'Bots Only', value: 'bots' }
            ))),
    new SlashCommandBuilder().setName('rolemenu').setDescription('Create an interactive self-role button menu (Admin)')
        .addChannelOption(o => o.setName('channel').setDescription('Channel to send the role menu').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption(o => o.setName('title').setDescription('Menu title').setRequired(true))
        .addRoleOption(o => o.setName('role1').setDescription('First role button').setRequired(true))
        .addRoleOption(o => o.setName('role2').setDescription('Second role button'))
        .addRoleOption(o => o.setName('role3').setDescription('Third role button'))
        .addRoleOption(o => o.setName('role4').setDescription('Fourth role button'))
        .addRoleOption(o => o.setName('role5').setDescription('Fifth role button'))
        .addStringOption(o => o.setName('description').setDescription('Custom menu description'))
        .addStringOption(o => o.setName('color').setDescription('Embed color').addChoices({ name: 'Gray', value: '#2b2d31' }, { name: 'Black', value: '#0b0c0e' }, { name: 'Blue', value: '#2b7fff' }, { name: 'White', value: '#ffffff' }, { name: 'Gold', value: '#f1c40f' }, { name: 'Green', value: '#2ecc71' }, { name: 'Red', value: '#ff3b3b' })),
    new SlashCommandBuilder().setName('setboost').setDescription('Configure Server Boost thank-you message')
        .addChannelOption(o => o.setName('channel').setDescription('Boost channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addRoleOption(o => o.setName('role').setDescription('Booster role to mention'))
        .addStringOption(o => o.setName('gif_url').setDescription('Custom GIF URL for thumbnail'))
        .addStringOption(o => o.setName('message').setDescription('Custom message (use {user}, {server}, {role})')),
    new SlashCommandBuilder().setName('testboost').setDescription('Test the Server Boost message immediately'),
    new SlashCommandBuilder().setName('settempvoice').setDescription('Setup TempVoice creator & interface')
        .addChannelOption(o => o.setName('creator').setDescription('Join-to-Create voice channel').addChannelTypes(ChannelType.GuildVoice).setRequired(true))
        .addChannelOption(o => o.setName('interface_channel').setDescription('Text channel to send the interface').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addChannelOption(o => o.setName('category').setDescription('Category for temporary rooms').addChannelTypes(ChannelType.GuildCategory)),
    new SlashCommandBuilder().setName('voice').setDescription('Manage your temporary voice channel')
        .addSubcommand(s => s.setName('name').setDescription('Rename room').addStringOption(o => o.setName('text').setDescription('New name').setRequired(true)))
        .addSubcommand(s => s.setName('limit').setDescription('User limit (0-99)').addIntegerOption(o => o.setName('count').setDescription('Limit').setRequired(true)))
        .addSubcommand(s => s.setName('lock').setDescription('Lock room'))
        .addSubcommand(s => s.setName('unlock').setDescription('Unlock room'))
        .addSubcommand(s => s.setName('claim').setDescription('Claim abandoned room')),
    new SlashCommandBuilder().setName('setwelcome').setDescription('Configure server welcome message')
        .addChannelOption(o => o.setName('channel').setDescription('Welcome channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption(o => o.setName('type').setDescription('Message style').setRequired(true).addChoices({ name: 'Embed', value: 'embed' }, { name: 'Normal Text', value: 'normal' }))
        .addStringOption(o => o.setName('message').setDescription('Use {user} and {server}'))
        .addStringOption(o => o.setName('color').setDescription('Embed color').addChoices({ name: 'Gray', value: '#2b2d31' }, { name: 'Black', value: '#0b0c0e' }, { name: 'Blue', value: '#2b7fff' }, { name: 'White', value: '#ffffff' }, { name: 'Gold', value: '#f1c40f' }, { name: 'Green', value: '#2ecc71' }, { name: 'Red', value: '#ff3b3b' }))
        .addStringOption(o => o.setName('thumbnail').setDescription('Side thumbnail image').addChoices({ name: 'User Avatar', value: 'user' }, { name: 'Server Icon', value: 'server' }, { name: 'None', value: 'none' }))
        .addStringOption(o => o.setName('image_url').setDescription('Main banner image URL inside embed')),
    new SlashCommandBuilder().setName('setdmwelcome').setDescription('Configure private DM welcome')
        .addBooleanOption(o => o.setName('enabled').setDescription('On/Off').setRequired(true))
        .addStringOption(o => o.setName('message').setDescription('Use {user} and {server}')),
    new SlashCommandBuilder().setName('autoreply').setDescription('Manage auto-replies')
        .addSubcommand(s => s.setName('add').setDescription('Add reply').addStringOption(o => o.setName('trigger').setDescription('Trigger').setRequired(true)).addStringOption(o => o.setName('response').setDescription('Response').setRequired(true)))
        .addSubcommand(s => s.setName('remove').setDescription('Remove reply').addStringOption(o => o.setName('trigger').setDescription('Trigger').setRequired(true)))
        .addSubcommand(s => s.setName('list').setDescription('List replies')),
    new SlashCommandBuilder().setName('announce').setDescription('Send custom message')
        .addStringOption(o => o.setName('type').setDescription('Type').setRequired(true).addChoices({ name: 'Embed', value: 'embed' }, { name: 'Normal', value: 'normal' }))
        .addStringOption(o => o.setName('message').setDescription('Message').setRequired(true))
        .addStringOption(o => o.setName('title').setDescription('Title'))
        .addStringOption(o => o.setName('color').setDescription('Color').addChoices({ name: 'Gray', value: '#2b2d31' }, { name: 'Black', value: '#0b0c0e' }, { name: 'Blue', value: '#2b7fff' }, { name: 'White', value: '#ffffff' }, { name: 'Red', value: '#ff3b3b' }, { name: 'Green', value: '#2ecc71' }, { name: 'Gold', value: '#f1c40f' }))
        .addChannelOption(o => o.setName('channel').setDescription('Channel')),
    new SlashCommandBuilder().setName('security').setDescription('Auto-protection & Anti-Nuke system')
        .addSubcommand(s => s.setName('master').setDescription('Enable or Disable ALL security systems at once').addBooleanOption(o => o.setName('enabled').setDescription('On/Off').setRequired(true)))
        .addSubcommand(s => s.setName('antinuke').setDescription('Auto-kick staff/bots that delete channels or ban members').addBooleanOption(o => o.setName('enabled').setDescription('On/Off').setRequired(true)))
        .addSubcommand(s => s.setName('antilinks').setDescription('Anti-Links').addBooleanOption(o => o.setName('enabled').setDescription('On/Off').setRequired(true)))
        .addSubcommand(s => s.setName('antispam').setDescription('Anti-Spam').addBooleanOption(o => o.setName('enabled').setDescription('On/Off').setRequired(true)))
        .addSubcommand(s => s.setName('antibadwords').setDescription('Anti-BadWords').addBooleanOption(o => o.setName('enabled').setDescription('On/Off').setRequired(true)))
        .addSubcommand(s => s.setName('status').setDescription('View security status')),
    new SlashCommandBuilder().setName('setlog').setDescription('Set specific log channel for each event type')
        .addStringOption(o => o.setName('type').setDescription('Log event category').setRequired(true).addChoices(
            { name: 'All Logs (Set all to this channel)', value: 'all' },
            { name: 'Messages (Delete & Edit)', value: 'messages' },
            { name: 'Members (Join & Leave)', value: 'members' },
            { name: 'Voice (Join, Leave & Move)', value: 'voice' },
            { name: 'Server (Channels & Bans)', value: 'server' },
            { name: 'Boosts', value: 'boosts' },
            { name: 'Security & Anti-Nuke', value: 'security' }
        ))
        .addChannelOption(o => o.setName('channel').setDescription('Target log channel').addChannelTypes(ChannelType.GuildText).setRequired(true)),
    new SlashCommandBuilder().setName('removelog').setDescription('Disable a specific log type')
        .addStringOption(o => o.setName('type').setDescription('Log event category').setRequired(true).addChoices(
            { name: 'All Logs', value: 'all' },
            { name: 'Messages', value: 'messages' },
            { name: 'Members', value: 'members' },
            { name: 'Voice', value: 'voice' },
            { name: 'Server', value: 'server' },
            { name: 'Boosts', value: 'boosts' },
            { name: 'Security', value: 'security' }
        )),
    new SlashCommandBuilder().setName('clear').setDescription('Delete messages').addIntegerOption(o => o.setName('amount').setDescription('1-100').setRequired(true)),
    new SlashCommandBuilder().setName('kick').setDescription('Kick member').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason')),
    new SlashCommandBuilder().setName('ban').setDescription('Ban member').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason')),
    new SlashCommandBuilder().setName('unban').setDescription('Unban user').addStringOption(o => o.setName('userid').setDescription('ID').setRequired(true)),
    new SlashCommandBuilder().setName('timeout').setDescription('Mute member').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)).addIntegerOption(o => o.setName('minutes').setDescription('Minutes').setRequired(true)),
    new SlashCommandBuilder().setName('unmute').setDescription('Unmute member').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)),
    new SlashCommandBuilder().setName('warn').setDescription('Warn member').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)).addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true)),
    new SlashCommandBuilder().setName('warnings').setDescription('View warnings').addUserOption(o => o.setName('user').setDescription('User')),
    new SlashCommandBuilder().setName('role').setDescription('Toggle role').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)).addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true)),
    new SlashCommandBuilder().setName('nick').setDescription('Change nickname').addUserOption(o => o.setName('user').setDescription('User').setRequired(true)).addStringOption(o => o.setName('name').setDescription('Name').setRequired(true)),
    new SlashCommandBuilder().setName('lock').setDescription('Lock channel (Admin)'),
    new SlashCommandBuilder().setName('unlock').setDescription('Unlock channel (Admin)'),
    new SlashCommandBuilder().setName('hide').setDescription('Hide channel (Admin)'),
    new SlashCommandBuilder().setName('show').setDescription('Show channel (Admin)'),
    new SlashCommandBuilder().setName('slowmode').setDescription('Set slowmode (Admin)').addIntegerOption(o => o.setName('seconds').setDescription('Seconds').setRequired(true)),
    new SlashCommandBuilder().setName('server').setDescription('Server info'),
    new SlashCommandBuilder().setName('user').setDescription('User info').addUserOption(o => o.setName('user').setDescription('User')),
    new SlashCommandBuilder().setName('avatar').setDescription('User avatar').addUserOption(o => o.setName('user').setDescription('User')),
    new SlashCommandBuilder().setName('join').setDescription('Join a voice channel temporarily without saving (Admin)')
        .addChannelOption(o => o.setName('channel').setDescription('Target voice channel (optional if you are in one)').addChannelTypes(ChannelType.GuildVoice)),
    new SlashCommandBuilder().setName('247').setDescription('Stay & save current voice channel 24/7 (Admin)'),
    new SlashCommandBuilder().setName('play').setDescription('Play song').addStringOption(o => o.setName('song').setDescription('Name/URL').setRequired(true)),
    new SlashCommandBuilder().setName('seek').setDescription('Seek seconds').addIntegerOption(o => o.setName('seconds').setDescription('Seconds').setRequired(true)),
    new SlashCommandBuilder().setName('loop').setDescription('Loop mode').addStringOption(o => o.setName('mode').setDescription('Mode').setRequired(true).addChoices({ name: 'Off', value: 'off' }, { name: 'Track', value: 'track' }, { name: 'Queue', value: 'queue' })),
    new SlashCommandBuilder().setName('favorites').setDescription('Manage favorites')
        .addSubcommand(s => s.setName('list').setDescription('List favorites'))
        .addSubcommand(s => s.setName('play').setDescription('Play favorite').addIntegerOption(o => o.setName('number').setDescription('Number').setRequired(true)))
        .addSubcommand(s => s.setName('remove').setDescription('Remove favorite').addIntegerOption(o => o.setName('number').setDescription('Number').setRequired(true))),
    new SlashCommandBuilder().setName('skip').setDescription('Skip song'),
    new SlashCommandBuilder().setName('volume').setDescription('Volume 10-500%').addIntegerOption(o => o.setName('level').setDescription('10-500').setRequired(true)),
    new SlashCommandBuilder().setName('stop').setDescription('Stop playback'),
    new SlashCommandBuilder().setName('leave').setDescription('Leave & unpin voice channel (Admin)')
].map(c => c.toJSON());

client.once('clientReady', async () => {
    console.log(`Logged in as ${client.user.tag}`);
    client.user.setPresence({
        activities: [{ name: '/help | System, AI & Music', type: ActivityType.Streaming, url: 'https://www.twitch.tv/discord' }],
        status: 'online'
    });

    const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
    console.log('Global Slash Commands (/) Registered Successfully!');

    setInterval(async () => {
        const allG = loadJSON(GIVEAWAYS_FILE);
        const now = Date.now();
        for (const [msgId, gw] of Object.entries(allG)) {
            if (!gw.ended && now >= gw.endTime) {
                await finishGiveaway(msgId, false);
            }
        }
    }, 5000);

    setTimeout(async () => {
        const allSettings = loadJSON(SETTINGS_FILE);
        for (const [guildId, s] of Object.entries(allSettings)) {
            if (s.voice247ChannelId) {
                try {
                    const guild = await client.guilds.fetch(guildId).catch(() => null);
                    if (!guild) continue;
                    const vc = await guild.channels.fetch(s.voice247ChannelId).catch(() => null);
                    if (vc && vc.isVoiceBased()) {
                        stay247.set(guildId, vc.id);
                        joinVoiceChannel({
                            channelId: vc.id,
                            guildId: guild.id,
                            adapterCreator: guild.voiceAdapterCreator,
                            selfDeaf: true
                        });
                        console.log(`Rejoined saved 24/7 voice channel: ${vc.name} (${guild.name})`);
                    }
                } catch (err) {
                    console.error(`Failed to rejoin 24/7 in guild ${guildId}:`, err.message);
                }
            }
        }
    }, 3000);
});

client.on('messageCreate', async (m) => {
    if (m.author.bot) return;

    // Direct Messages (DM) AI Chat
    if (!m.guild) {
        const cleanPrompt = m.content.trim();
        if (!cleanPrompt) return;
        if (cleanPrompt.toLowerCase() === 'reset' || cleanPrompt.toLowerCase() === '/resetai') {
            aiMemory.delete(m.author.id);
            return m.channel.send('تم مسح ذاكرة محادثتك بنجاح.').catch(() => {});
        }
        await m.channel.sendTyping().catch(() => {});
        try {
            const replyText = await askGemini(cleanPrompt, m.author.username, m.author.id);
            const chunks = replyText.match(/[\s\S]{1,1950}/g) || ['No response.'];
            for (const chunk of chunks) {
                await m.channel.send(chunk).catch(() => {});
            }
        } catch (err) {
            await m.channel.send('تعذر الاتصال بالذكاء الاصطناعي حالياً، حاول مرة أخرى.').catch(() => {});
        }
        return;
    }

    const s = getGuildSettings(m.guild.id), low = m.content.trim().toLowerCase();

    // Auto-Reply (Plain Text without Embed)
    if (s.autoReplies?.[low]) {
        return m.reply(s.autoReplies[low]).catch(() => {});
    }

    if (s.securityMaster && !m.member?.permissions.has(PermissionsBitField.Flags.Administrator)) {
        if (s.antiLinks && /(https?:\/\/[^\s]+|discord\.gg\/[^\s]+)/i.test(m.content)) {
            await m.delete().catch(() => {});
            return sendLog(m.guild, 'security', 'Link Blocked', `User: ${m.author.tag} (<@${m.author.id}>)`, '#ff3b3b');
        }
        if (s.antiBadWords && s.badWords.some(w => low.includes(w))) {
            await m.delete().catch(() => {});
            return sendLog(m.guild, 'security', 'Bad Word Blocked', `User: ${m.author.tag} (<@${m.author.id}>)`, '#ff3b3b');
        }
        if (s.antiSpam) {
            const k = `${m.guild.id}-${m.author.id}`, now = Date.now(), ts = (spamMap.get(k) || []).filter(t => now - t < 5000);
            ts.push(now);
            spamMap.set(k, ts);
            if (ts.length >= 5) {
                spamMap.delete(k);
                await m.member.timeout(60000).catch(() => {});
                return sendLog(m.guild, 'security', 'Anti-Spam Mute', `Muted ${m.author.tag} (<@${m.author.id}>) for 1 minute.`, '#ff3b3b');
            }
        }
    }

    // Levels & XP System (ONLY runs when levelsEnabled is true)
    if (s.levelsEnabled) {
        const xpKey = `${m.guild.id}-${m.author.id}`;
        const nowTime = Date.now();
        if (!xpCooldown.has(xpKey) || nowTime - xpCooldown.get(xpKey) >= 30000) {
            xpCooldown.set(xpKey, nowTime);
            const lvData = loadJSON(LEVELS_FILE);
            if (!lvData[m.guild.id]) lvData[m.guild.id] = {};
            if (!lvData[m.guild.id][m.author.id]) lvData[m.guild.id][m.author.id] = { xp: 0, level: 0 };

            const userStat = lvData[m.guild.id][m.author.id];
            userStat.xp += Math.floor(Math.random() * 15) + 15;
            const neededXp = (userStat.level + 1) * 100;

            if (userStat.xp >= neededXp) {
                userStat.level += 1;
                userStat.xp -= neededXp;
                let rewardText = '';
                const rewardRoleId = s.levelRoles?.[String(userStat.level)];
                if (rewardRoleId) {
                    const rObj = m.guild.roles.cache.get(rewardRoleId);
                    if (rObj && m.member) {
                        await m.member.roles.add(rObj).catch(() => {});
                        rewardText = ` وحصلت على رتبة <@&${rObj.id}>!`;
                    }
                }
                const targetLevelCh = s.levelChannelId ? m.guild.channels.cache.get(s.levelChannelId) : m.channel;
                if (targetLevelCh) {
                    targetLevelCh.send({
                        content: `🎉 مبروك <@${m.author.id}> وصلت إلى **Level ${userStat.level}**!${rewardText}`,
                        allowedMentions: { users: [m.author.id] }
                    }).catch(() => {});
                }
            }
            saveJSON(LEVELS_FILE, lvData);
        }
    }

    // AI Reply (Plain Text without Embed)
    const isDedicatedAiChannel = s.aiChannelId && m.channel.id === s.aiChannelId;
    const isMentioned = m.mentions.has(client.user) && !m.mentions.everyone;

    if (isMentioned || isDedicatedAiChannel) {
        const cleanPrompt = m.content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
        if (!cleanPrompt) {
            if (isMentioned) {
                return m.reply('كيف أقدر أساعدك؟ اكتب سؤالك مع المنشن أو استخدم أمر `/ai`.').catch(() => {});
            }
            return;
        }
        await m.channel.sendTyping().catch(() => {});
        try {
            const replyText = await askGemini(cleanPrompt, m.author.username, m.author.id);
            const chunks = replyText.match(/[\s\S]{1,1950}/g) || ['No response.'];
            await m.reply({ content: chunks[0], allowedMentions: { repliedUser: true } }).catch(() => {});
            for (let idx = 1; idx < chunks.length; idx++) {
                await m.channel.send(chunks[idx]).catch(() => {});
            }
        } catch (err) {
            await m.reply('تعذر الاتصال بالذكاء الاصطناعي حالياً، حاول مرة أخرى.').catch(() => {});
        }
    }
});

client.on('messageDelete', m => {
    if (m.guild && !m.author?.bot) {
        sendLog(m.guild, 'messages', 'Message Deleted', `Author: ${m.author?.tag} (<@${m.author?.id}>)\nChannel: <#${m.channel.id}>\nContent: ${m.content || '[File/Embed]'}`, '#ff3b3b');
    }
});

client.on('messageUpdate', (o, n) => {
    if (o.guild && !o.author?.bot && o.content !== n.content) {
        sendLog(o.guild, 'messages', 'Message Edited', `Author: ${o.author.tag} (<@${o.author.id}>)\nChannel: <#${o.channel.id}>\nBefore: ${o.content}\nAfter: ${n.content}`, '#f1c40f');
    }
});

client.on('guildMemberUpdate', async (oldMember, newMember) => {
    const s = getGuildSettings(newMember.guild.id);
    const wasBoosting = Boolean(oldMember.premiumSince);
    const isBoosting = Boolean(newMember.premiumSince);
    const boostRoleAdded = s.boostRoleId && !oldMember.roles.cache.has(s.boostRoleId) && newMember.roles.cache.has(s.boostRoleId);

    if ((!wasBoosting && isBoosting) || (oldMember.premiumSinceTimestamp !== newMember.premiumSinceTimestamp && isBoosting) || boostRoleAdded) {
        sendLog(newMember.guild, 'boosts', 'Server Boosted', `${newMember.user.tag} (<@${newMember.id}>) boosted the server!`, BOOST_COLOR);
        if (s.boostChannelId) {
            const ch = newMember.guild.channels.cache.get(s.boostChannelId);
            if (ch) {
                ch.send({ content: `<@${newMember.id}>`, embeds: [buildBoostEmbed(newMember, s)] }).catch(() => {});
            }
        }
    }
});

client.on('guildMemberAdd', async m => {
    sendLog(m.guild, 'members', 'Member Joined', `${m.user.tag} (<@${m.id}>)${m.user.bot ? ' [BOT]' : ''}`, '#2ecc71');
    const s = getGuildSettings(m.guild.id);

    if (m.user.bot) {
        if (s.botAutoRoleIds && s.botAutoRoleIds.length > 0) {
            for (const roleId of s.botAutoRoleIds) {
                const role = m.guild.roles.cache.get(roleId);
                if (role) await m.roles.add(role).catch(() => {});
            }
        }
    } else {
        if (s.autoRoleIds && s.autoRoleIds.length > 0) {
            for (const roleId of s.autoRoleIds) {
                const role = m.guild.roles.cache.get(roleId);
                if (role) await m.roles.add(role).catch(() => {});
            }
        }
    }

    if (s.welcomeChannelId) {
        const ch = m.guild.channels.cache.get(s.welcomeChannelId);
        if (ch) {
            const txt = (s.welcomeMessage || 'Welcome {user} to **{server}**!')
                .replace(/{user}/g, `<@${m.id}>`)
                .replace(/{server}/g, m.guild.name);

            if (s.welcomeType === 'normal') {
                ch.send({ content: txt }).catch(() => {});
            } else {
                const emb = new EmbedBuilder()
                    .setColor(s.welcomeColor || BOT_COLOR)
                    .setTitle(`Welcome to ${m.guild.name}!`)
                    .setDescription(txt)
                    .setTimestamp();

                if (s.welcomeThumbnail === 'server' && m.guild.iconURL()) {
                    emb.setThumbnail(m.guild.iconURL({ dynamic: true, size: 256 }));
                } else if (s.welcomeThumbnail !== 'none') {
                    emb.setThumbnail(m.user.displayAvatarURL({ dynamic: true, size: 256 }));
                }

                if (s.welcomeBanner) {
                    emb.setImage(s.welcomeBanner);
                }

                ch.send({ content: `<@${m.id}>`, embeds: [emb] }).catch(() => {});
            }
        }
    }
    if (s.dmWelcomeEnabled && !m.user.bot) {
        const dmTxt = (s.dmWelcomeMessage || 'Welcome {user} to **{server}**!')
            .replace(/{user}/g, `<@${m.id}>`)
            .replace(/{server}/g, m.guild.name);
        m.send({
            embeds: [new EmbedBuilder()
                .setColor(s.welcomeColor || BOT_COLOR)
                .setTitle(`Welcome to ${m.guild.name}!`)
                .setDescription(dmTxt)
                .setThumbnail(m.guild.iconURL({ dynamic: true }) || m.user.displayAvatarURL({ dynamic: true }))
                .setTimestamp()]
        }).catch(() => {});
    }
});

client.on('guildMemberRemove', async m => {
    sendLog(m.guild, 'members', 'Member Left', `${m.user.tag} (<@${m.id}>)`, '#ff3b3b');
    const logs = await m.guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberKick }).catch(() => null);
    const entry = logs?.entries.first();
    if (entry && entry.target?.id === m.id && Date.now() - entry.createdTimestamp < 5000) {
        await checkAntiNuke(m.guild, entry.executor?.id, 'Member Kick');
    }
});

client.on('guildBanAdd', async b => {
    sendLog(b.guild, 'server', 'Member Banned', `${b.user.tag} (<@${b.user.id}>)`, '#ff3b3b');
    const logs = await b.guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberBanAdd }).catch(() => null);
    const entry = logs?.entries.first();
    if (entry && entry.target?.id === b.user.id && Date.now() - entry.createdTimestamp < 5000) {
        await checkAntiNuke(b.guild, entry.executor?.id, 'Member Ban');
    }
});

client.on('guildBanRemove', b => sendLog(b.guild, 'server', 'Member Unbanned', `${b.user.tag} (<@${b.user.id}>)`, '#2ecc71'));

client.on('channelCreate', c => {
    if (c.guild) sendLog(c.guild, 'server', 'Channel Created', `#${c.name}`, '#2ecc71');
});

client.on('channelDelete', async c => {
    if (!c.guild) return;
    sendLog(c.guild, 'server', 'Channel Deleted', `#${c.name}`, '#ff3b3b');
    const logs = await c.guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.ChannelDelete }).catch(() => null);
    const entry = logs?.entries.first();
    if (entry && Date.now() - entry.createdTimestamp < 5000) {
        await checkAntiNuke(c.guild, entry.executor?.id, 'Channel Delete');
    }
});

client.on('voiceStateUpdate', async (o, n) => {
    const s = getGuildSettings(n.guild.id);

    if (n.channelId && n.channelId === s.tempVoiceCreatorId && n.member && !n.member.user.bot) {
        try {
            const parent = s.tempVoiceCategoryId || n.channel?.parentId || null;
            const vc = await n.guild.channels.create({
                name: `${n.member.user.username}'s Room`,
                type: ChannelType.GuildVoice,
                parent,
                permissionOverwrites: [
                    { id: n.member.id, allow: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.ManageChannels, PermissionsBitField.Flags.MoveMembers] }
                ]
            });
            tempChannels.set(vc.id, { ownerId: n.member.id, waitingRoomId: null });
            await n.member.voice.setChannel(vc).catch(() => {});
        } catch (e) {}
    }

    if (n.channelId && waitingChannels.has(n.channelId) && n.member && !n.member.user.bot) {
        const mainVcId = waitingChannels.get(n.channelId);
        const mainVc = n.guild.channels.cache.get(mainVcId);
        const tv = tempChannels.get(mainVcId);
        if (mainVc && tv) {
            const owner = await n.guild.members.fetch(tv.ownerId).catch(() => null);
            if (owner) {
                owner.send({ embeds: [embedMsg(`**${n.member.user.tag}** is waiting in **${n.channel.name}** to join your room **${mainVc.name}**.`)] }).catch(() => {});
            }
        }
    }

    if (o.channelId && tempChannels.has(o.channelId)) {
        const oldCh = o.guild.channels.cache.get(o.channelId);
        if (oldCh && oldCh.members.filter(m => !m.user.bot).size === 0) {
            const data = tempChannels.get(o.channelId);
            if (data?.waitingRoomId) {
                const wr = o.guild.channels.cache.get(data.waitingRoomId);
                if (wr) wr.delete().catch(() => {});
                waitingChannels.delete(data.waitingRoomId);
            }
            tempChannels.delete(o.channelId);
            oldCh.delete().catch(() => {});
        }
    }

    if (o.member.id === client.user.id && !n.channelId && stay247.get(o.guild.id)) {
        const ch = o.guild.channels.cache.get(stay247.get(o.guild.id));
        if (ch) {
            setTimeout(() => {
                joinVoiceChannel({ channelId: ch.id, guildId: ch.guild.id, adapterCreator: ch.guild.voiceAdapterCreator, selfDeaf: true });
            }, 2000);
        }
    }

    const m = n.member || o.member;
    if (!m || m.user.bot) return;
    if (!o.channelId && n.channelId) sendLog(n.guild, 'voice', 'Joined Voice', `${m.user.tag} -> <#${n.channelId}>`, '#2ecc71');
    else if (o.channelId && !n.channelId) sendLog(n.guild, 'voice', 'Left Voice', `${m.user.tag} <- <#${o.channelId}>`, '#ff3b3b');
    else if (o.channelId !== n.channelId) sendLog(n.guild, 'voice', 'Moved Voice', `${m.user.tag}: <#${o.channelId}> -> <#${n.channelId}>`, '#f1c40f');
});

client.on('interactionCreate', async (i) => {
    if (i.isModalSubmit()) {
        if (i.customId === 'music_seek_modal') {
            const q = queues.get(i.guild.id);
            if (!q?.songs.length || q.songs[0].isRadio) return i.reply({ embeds: [embedMsg('Cannot seek right now.')], ephemeral: true });
            const sec = parseInt(i.fields.getTextInputValue('seek_seconds'));
            if (isNaN(sec) || sec < 0) return i.reply({ embeds: [embedMsg('Enter a valid number.')], ephemeral: true });
            q.isSeeking = true;
            playNextTrack(i.guild.id, sec);
            return i.reply({ embeds: [embedMsg(`Jumped to **${sec}s**`)], ephemeral: true });
        }
        const vc = i.member?.voice?.channel;
        const tv = vc ? tempChannels.get(vc.id) : null;
        if (!tv || tv.ownerId !== i.user.id) return i.reply({ embeds: [embedMsg('You do not own a temporary voice channel.')], ephemeral: true });

        if (i.customId === 'tv_name_modal') {
            const newName = i.fields.getTextInputValue('tv_name_input').slice(0, 50);
            await vc.setName(newName).catch(() => {});
            return i.reply({ embeds: [embedMsg(`Channel renamed to **${newName}**.`)], ephemeral: true });
        }
        if (i.customId === 'tv_limit_modal') {
            const lim = parseInt(i.fields.getTextInputValue('tv_limit_input'));
            if (isNaN(lim) || lim < 0 || lim > 99) return i.reply({ embeds: [embedMsg('Enter a number between 0 and 99.')], ephemeral: true });
            await vc.setUserLimit(lim).catch(() => {});
            return i.reply({ embeds: [embedMsg(`User limit set to **${lim === 0 ? 'Unlimited' : lim}**.`)], ephemeral: true });
        }
    }

    if (i.isUserSelectMenu() && i.customId.startsWith('tv_user_')) {
        const vc = i.member?.voice?.channel;
        const tv = vc ? tempChannels.get(vc.id) : null;
        if (!tv || tv.ownerId !== i.user.id) return i.reply({ embeds: [embedMsg('You do not own a temporary voice channel.')], ephemeral: true });
        const targetId = i.values[0];
        const targetMember = await i.guild.members.fetch(targetId).catch(() => null);
        if (!targetMember) return i.reply({ embeds: [embedMsg('User not found.')], ephemeral: true });

        if (i.customId === 'tv_user_trust') { await vc.permissionOverwrites.edit(targetId, { Connect: true, ViewChannel: true }); return i.update({ embeds: [embedMsg(`Trusted <@${targetId}>.`)], components: [] }); }
        if (i.customId === 'tv_user_untrust') { await vc.permissionOverwrites.delete(targetId).catch(() => {}); return i.update({ embeds: [embedMsg(`Removed trust from <@${targetId}>.`)], components: [] }); }
        if (i.customId === 'tv_user_invite') {
            const inv = await vc.createInvite({ maxAge: 3600, maxUses: 1 }).catch(() => null);
            if (inv) await targetMember.send({ embeds: [embedMsg(`You were invited to join **${vc.name}** in **${i.guild.name}**: ${inv.url}`)] }).catch(() => {});
            return i.update({ embeds: [embedMsg(`Invite sent to <@${targetId}>.`)], components: [] });
        }
        if (i.customId === 'tv_user_kick') { if (targetMember.voice.channelId === vc.id) await targetMember.voice.disconnect().catch(() => {}); return i.update({ embeds: [embedMsg(`Disconnected <@${targetId}>.`)], components: [] }); }
        if (i.customId === 'tv_user_block') {
            await vc.permissionOverwrites.edit(targetId, { Connect: false });
            if (targetMember.voice.channelId === vc.id) await targetMember.voice.disconnect().catch(() => {});
            return i.update({ embeds: [embedMsg(`Blocked <@${targetId}>.`)], components: [] });
        }
        if (i.customId === 'tv_user_unblock') { await vc.permissionOverwrites.delete(targetId).catch(() => {}); return i.update({ embeds: [embedMsg(`Unblocked <@${targetId}>.`)], components: [] }); }
        if (i.customId === 'tv_user_transfer') {
            tv.ownerId = targetId;
            await vc.permissionOverwrites.edit(targetId, { Connect: true, ManageChannels: true, MoveMembers: true });
            return i.update({ embeds: [embedMsg(`Ownership transferred to <@${targetId}>.`)], components: [] });
        }
    }

    if (i.isStringSelectMenu()) {
        if (i.customId === 'music_vol_menu') {
            const q = queues.get(i.guild.id);
            if (!q?.songs.length) return i.reply({ embeds: [embedMsg('Nothing playing.')], ephemeral: true });
            const v = parseInt(i.values[0]);
            q.volume = v / 100;
            if (q.resource?.volume) q.resource.volume.setVolume(q.volume);
            await updatePlayerMessage(q);
            return i.update({ embeds: [embedMsg(`Volume set to **${v}%**`)], components: [] });
        }
        if (i.customId === 'tv_region_menu') {
            const vc = i.member?.voice?.channel;
            const tv = vc ? tempChannels.get(vc.id) : null;
            if (!tv || tv.ownerId !== i.user.id) return i.reply({ embeds: [embedMsg('Not your room.')], ephemeral: true });
            await vc.setRTCRegion(i.values[0] === 'auto' ? null : i.values[0]).catch(() => {});
            return i.update({ embeds: [embedMsg(`Region updated to **${i.values[0]}**.`)], components: [] });
        }
    }

    // Ticket System Buttons
    if (i.isButton() && i.customId === 'ticket_open') {
        const s = getGuildSettings(i.guild.id);
        const existing = i.guild.channels.cache.find(c => c.topic === `ticket-owner:${i.user.id}`);
        if (existing) {
            return i.reply({ embeds: [embedMsg(`You already have an open ticket: <#${existing.id}>`)], ephemeral: true });
        }
        const ticketNum = (s.ticketCounter || 0) + 1;
        updateGuildSettings(i.guild.id, { ticketCounter: ticketNum });

        const perms = [
            { id: i.guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
            { id: i.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AttachFiles] },
            { id: client.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ManageChannels] }
        ];
        if (s.ticketSupportRoleId) {
            perms.push({ id: s.ticketSupportRoleId, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.AttachFiles] });
        }

        const ticketChannel = await i.guild.channels.create({
            name: `ticket-${String(ticketNum).padStart(4, '0')}`,
            type: ChannelType.GuildText,
            parent: s.ticketCategoryId || null,
            topic: `ticket-owner:${i.user.id}`,
            permissionOverwrites: perms
        }).catch(() => null);

        if (!ticketChannel) return i.reply({ embeds: [embedMsg('Failed to create ticket channel. Check bot permissions.')], ephemeral: true });

        const ticketEmb = new EmbedBuilder()
            .setColor(BOT_COLOR)
            .setTitle(`Support Ticket #${String(ticketNum).padStart(4, '0')}`)
            .setDescription(`Welcome <@${i.user.id}>!\nPlease explain your issue clearly and our support team will assist you shortly.`)
            .setTimestamp();

        const ticketRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('ticket_claim').setLabel('Claim Ticket').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId('ticket_close').setLabel('Close Ticket').setStyle(ButtonStyle.Danger)
        );

        await ticketChannel.send({
            content: `<@${i.user.id}> ${s.ticketSupportRoleId ? `<@&${s.ticketSupportRoleId}>` : ''}`,
            embeds: [ticketEmb],
            components: [ticketRow]
        });

        return i.reply({ embeds: [embedMsg(`Your ticket has been created: <#${ticketChannel.id}>`)], ephemeral: true });
    }

    if (i.isButton() && i.customId === 'ticket_claim') {
        const s = getGuildSettings(i.guild.id);
        const isStaff = i.member.permissions.has(PermissionsBitField.Flags.ManageChannels) || (s.ticketSupportRoleId && i.member.roles.cache.has(s.ticketSupportRoleId));
        if (!isStaff) return i.reply({ embeds: [embedMsg('Only support staff can claim tickets.')], ephemeral: true });
        return i.reply({ embeds: [embedMsg(`✅ Ticket claimed by <@${i.user.id}>.`)] });
    }

    if (i.isButton() && i.customId === 'ticket_close') {
        if (!i.channel.topic || !i.channel.topic.startsWith('ticket-owner:')) {
            return i.reply({ embeds: [embedMsg('This is not a valid ticket channel.')], ephemeral: true });
        }
        await i.reply({ embeds: [embedMsg('Saving transcript and closing ticket in 4 seconds...')] });

        const s = getGuildSettings(i.guild.id);
        if (s.ticketLogChannelId) {
            const logCh = i.guild.channels.cache.get(s.ticketLogChannelId);
            if (logCh) {
                const fetched = await i.channel.messages.fetch({ limit: 100 }).catch(() => null);
                const lines = fetched
                    ? [...fetched.values()].reverse().map(m => `[${new Date(m.createdTimestamp).toLocaleString()}] ${m.author.tag}: ${m.content || '[Embed/File]'}`)
                    : ['No messages recorded.'];
                const transcriptFile = new AttachmentBuilder(Buffer.from(lines.join('\n'), 'utf8'), { name: `${i.channel.name}-transcript.txt` });
                const ownerId = i.channel.topic.replace('ticket-owner:', '');
                await logCh.send({
                    embeds: [embedMsg(`**Ticket Closed:** #${i.channel.name}\n**Owner:** <@${ownerId}>\n**Closed by:** <@${i.user.id}>`)],
                    files: [transcriptFile]
                }).catch(() => {});
            }
        }
        setTimeout(() => i.channel.delete().catch(() => {}), 4000);
        return;
    }

    // Giveaway Join Button
    if (i.isButton() && i.customId === 'gw_join') {
        const allG = loadJSON(GIVEAWAYS_FILE);
        const gw = allG[i.message.id];
        if (!gw || gw.ended) {
            return i.reply({ embeds: [embedMsg('This giveaway has already ended.')], ephemeral: true });
        }
        if (gw.participants.includes(i.user.id)) {
            gw.participants = gw.participants.filter(id => id !== i.user.id);
            allG[i.message.id] = gw;
            saveJSON(GIVEAWAYS_FILE, allG);
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('gw_join').setEmoji('🎉').setLabel(`Join Giveaway (${gw.participants.length})`).setStyle(ButtonStyle.Secondary)
            );
            await i.message.edit({ components: [row] }).catch(() => {});
            return i.reply({ embeds: [embedMsg('You left the giveaway.')], ephemeral: true });
        } else {
            gw.participants.push(i.user.id);
            allG[i.message.id] = gw;
            saveJSON(GIVEAWAYS_FILE, allG);
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('gw_join').setEmoji('🎉').setLabel(`Join Giveaway (${gw.participants.length})`).setStyle(ButtonStyle.Secondary)
            );
            await i.message.edit({ components: [row] }).catch(() => {});
            return i.reply({ embeds: [embedMsg(`You entered the giveaway for **${gw.prize}**!`)], ephemeral: true });
        }
    }

    if (i.isButton() && i.customId.startsWith('selfrole_')) {
        const roleId = i.customId.replace('selfrole_', '');
        const role = i.guild.roles.cache.get(roleId);
        if (!role) return i.reply({ embeds: [embedMsg('This role no longer exists.')], ephemeral: true });

        if (i.member.roles.cache.has(roleId)) {
            await i.member.roles.remove(role).catch(() => null);
            return i.reply({ embeds: [embedMsg(`Removed the **${role.name}** role from you.`)], ephemeral: true });
        } else {
            await i.member.roles.add(role).catch(() => null);
            return i.reply({ embeds: [embedMsg(`You have been given the **${role.name}** role!`)], ephemeral: true });
        }
    }

    if (i.isButton() && i.customId.startsWith('tv_')) {
        const vc = i.member?.voice?.channel;
        if (!vc || !tempChannels.has(vc.id)) return i.reply({ embeds: [embedMsg('Join your temporary voice channel first.')], ephemeral: true });
        const tv = tempChannels.get(vc.id);

        if (i.customId === 'tv_claim') {
            if (vc.members.has(tv.ownerId)) return i.reply({ embeds: [embedMsg('Current owner is still in the channel.')], ephemeral: true });
            tv.ownerId = i.user.id;
            await vc.permissionOverwrites.edit(i.user.id, { Connect: true, ManageChannels: true, MoveMembers: true });
            return i.reply({ embeds: [embedMsg('You are now the owner of this room.')], ephemeral: true });
        }
        if (tv.ownerId !== i.user.id) return i.reply({ embeds: [embedMsg('Only the room owner can use this button.')], ephemeral: true });

        if (i.customId === 'tv_name') {
            const modal = new ModalBuilder().setCustomId('tv_name_modal').setTitle('Rename Voice Channel');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tv_name_input').setLabel('New channel name').setStyle(TextInputStyle.Short).setRequired(true)));
            return i.showModal(modal);
        }
        if (i.customId === 'tv_limit') {
            const modal = new ModalBuilder().setCustomId('tv_limit_modal').setTitle('Set User Limit');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tv_limit_input').setLabel('Enter limit (0 = unlimited, max 99)').setStyle(TextInputStyle.Short).setRequired(true)));
            return i.showModal(modal);
        }
        if (i.customId === 'tv_privacy') {
            const isLocked = vc.permissionOverwrites.cache.get(i.guild.roles.everyone.id)?.deny.has(PermissionsBitField.Flags.Connect);
            await vc.permissionOverwrites.edit(i.guild.roles.everyone, { Connect: isLocked ? true : false });
            return i.reply({ embeds: [embedMsg(isLocked ? 'Channel Unlocked (Public).' : 'Channel Locked (Private).')], ephemeral: true });
        }
        if (i.customId === 'tv_waiting') {
            if (tv.waitingRoomId) {
                const wr = i.guild.channels.cache.get(tv.waitingRoomId);
                if (wr) await wr.delete().catch(() => {});
                waitingChannels.delete(tv.waitingRoomId);
                tv.waitingRoomId = null;
                return i.reply({ embeds: [embedMsg('Waiting room closed.')], ephemeral: true });
            } else {
                const wr = await i.guild.channels.create({
                    name: `⏳ Waiting - ${vc.name}`,
                    type: ChannelType.GuildVoice,
                    parent: vc.parentId
                }).catch(() => null);
                if (wr) {
                    tv.waitingRoomId = wr.id;
                    waitingChannels.set(wr.id, vc.id);
                    await vc.permissionOverwrites.edit(i.guild.roles.everyone, { Connect: false }).catch(() => {});
                }
                return i.reply({ embeds: [embedMsg('Waiting room created & main room locked.')], ephemeral: true });
            }
        }
        if (i.customId === 'tv_chat') {
            const isHidden = vc.permissionOverwrites.cache.get(i.guild.roles.everyone.id)?.deny.has(PermissionsBitField.Flags.SendMessages);
            await vc.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: isHidden ? true : false });
            return i.reply({ embeds: [embedMsg(isHidden ? 'Voice text chat enabled.' : 'Voice text chat disabled.')], ephemeral: true });
        }
        if (['tv_trust', 'tv_untrust', 'tv_invite', 'tv_kick', 'tv_block', 'tv_unblock', 'tv_transfer'].includes(i.customId)) {
            const action = i.customId.replace('tv_', '');
            const row = new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`tv_user_${action}`).setPlaceholder('Select a member'));
            return i.reply({ embeds: [embedMsg(`Select user to **${action}**:`)], components: [row], ephemeral: true });
        }
        if (i.customId === 'tv_region') {
            const row = new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder().setCustomId('tv_region_menu').setPlaceholder('Select Voice Region').addOptions([
                    { label: 'Automatic', value: 'auto' }, { label: 'Rotterdam (Europe)', value: 'rotterdam' },
                    { label: 'Frankfurt (Europe)', value: 'frankfurt' }, { label: 'Dubai (Middle East)', value: 'dubai' },
                    { label: 'US East', value: 'us-east' }, { label: 'Singapore', value: 'singapore' }
                ])
            );
            return i.reply({ embeds: [embedMsg('Choose RTC Region:')], components: [row], ephemeral: true });
        }
        if (i.customId === 'tv_delete') {
            if (tv.waitingRoomId) {
                const wr = i.guild.channels.cache.get(tv.waitingRoomId);
                if (wr) wr.delete().catch(() => {});
                waitingChannels.delete(tv.waitingRoomId);
            }
            tempChannels.delete(vc.id);
            await i.reply({ embeds: [embedMsg('Deleting room...')], ephemeral: true });
            return vc.delete().catch(() => {});
        }
    }

    if (i.isButton() && i.customId.startsWith('music_')) {
        const q = queues.get(i.guild.id);
        if (!q?.songs.length && i.customId !== 'music_disconnect') return i.reply({ embeds: [embedMsg('Nothing playing.')], ephemeral: true });
        const v = Math.round(q.volume * 100);
        if (i.customId === 'music_back') {
            if (q.history.length > 0) { const prev = q.history.pop(); q.songs.unshift(prev); }
            q.isSeeking = true;
            playNextTrack(i.guild.id, 0);
            return i.deferUpdate();
        }
        if (i.customId === 'music_pause') {
            q.paused ? q.player.unpause() : q.player.pause();
            q.paused = !q.paused;
            return i.update({ embeds: [buildNowPlayingEmbed(q)], components: getControlRows(q.paused, q.loopMode, v) });
        }
        if (i.customId === 'music_stop') {
            q.songs = [];
            q.loopMode = 'off';
            q.player.stop();
            return i.update({ embeds: [embedMsg('Playback stopped.')], components: [] });
        }
        if (i.customId === 'music_skip') {
            if (q.loopMode === 'track') q.loopMode = 'off';
            q.player.stop();
            return i.deferUpdate();
        }
        if (i.customId === 'music_disconnect') {
            if (!i.member.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
                return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission to disconnect the bot.')], ephemeral: true });
            }
            stay247.delete(i.guild.id);
            updateGuildSettings(i.guild.id, { voice247ChannelId: null });
            queues.delete(i.guild.id);
            const c = getVoiceConnection(i.guild.id);
            if (c) c.destroy();
            return i.update({ embeds: [embedMsg('Disconnected from voice channel.')], components: [] });
        }
        if (i.customId === 'music_loop') {
            const m = ['off', 'track', 'queue'];
            q.loopMode = m[(m.indexOf(q.loopMode) + 1) % 3];
            return i.update({ embeds: [buildNowPlayingEmbed(q)], components: getControlRows(q.paused, q.loopMode, v) });
        }
        if (i.customId === 'music_seek_btn') {
            if (q.songs[0].isRadio) return i.reply({ embeds: [embedMsg('Cannot seek live radio.')], ephemeral: true });
            const modal = new ModalBuilder().setCustomId('music_seek_modal').setTitle('Seek Position');
            modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('seek_seconds').setLabel('Enter position in seconds (e.g. 60)').setStyle(TextInputStyle.Short).setRequired(true)));
            return i.showModal(modal);
        }
        if (i.customId === 'music_vol_btn') {
            const menu = new ActionRowBuilder().addComponents(
                new StringSelectMenuBuilder().setCustomId('music_vol_menu').setPlaceholder(`Current Volume: ${v}%`).addOptions([
                    { label: '25%', value: '25' }, { label: '50% (Default)', value: '50' }, { label: '100%', value: '100' },
                    { label: '150%', value: '150' }, { label: '200%', value: '200' }, { label: '300%', value: '300' },
                    { label: '400%', value: '400' }, { label: '500% (Max)', value: '500' }
                ])
            );
            return i.reply({ embeds: [embedMsg('Select Volume (up to 500%):')], components: [menu], ephemeral: true });
        }
        if (i.customId === 'music_fav_btn') {
            const curr = q.songs[0];
            if (!curr || curr.isRadio) return i.reply({ embeds: [embedMsg('Cannot save live radio to favorites.')], ephemeral: true });
            const favs = loadJSON(FAV_FILE);
            if (!favs[i.user.id]) favs[i.user.id] = [];
            if (favs[i.user.id].some(x => x.url === curr.url)) {
                return i.reply({ embeds: [embedMsg(`**${curr.title}** is already in your favorites!`)], ephemeral: true });
            }
            favs[i.user.id].push({ title: curr.title, url: curr.url, duration: curr.duration, thumbnail: curr.thumbnail });
            saveJSON(FAV_FILE, favs);
            return i.reply({ embeds: [embedMsg(`Saved **${curr.title}** to your favorites!`)], ephemeral: true });
        }
    }

    if (!i.isChatInputCommand() || !i.guild) return;
    const { commandName: cmd, options: opt, member, guild, channel, user } = i;

    // 1. AI Commands (Plain Text without Embed)
    if (cmd === 'ai') {
        const prompt = opt.getString('prompt');
        await i.deferReply();
        try {
            const replyText = await askGemini(prompt, user.username, user.id);
            const chunks = replyText.match(/[\s\S]{1,1950}/g) || ['No response.'];
            await i.editReply(chunks[0]);
            for (let idx = 1; idx < chunks.length; idx++) {
                await channel.send(chunks[idx]).catch(() => {});
            }
            return;
        } catch (err) {
            return i.editReply('تعذر الاتصال بالذكاء الاصطناعي حالياً، حاول مرة أخرى.');
        }
    }

    if (cmd === 'resetai') {
        aiMemory.delete(user.id);
        return i.reply({ embeds: [embedMsg('تم مسح ذاكرة محادثتك السابقة مع الذكاء الاصطناعي بنجاح.')], ephemeral: true });
    }

    if (cmd === 'setaichannel') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const targetCh = opt.getChannel('channel');
        if (!targetCh) {
            updateGuildSettings(guild.id, { aiChannelId: null });
            return i.reply({ embeds: [embedMsg('Dedicated AI channel has been **DISABLED**.')], ephemeral: true });
        }
        updateGuildSettings(guild.id, { aiChannelId: targetCh.id });
        return i.reply({ embeds: [embedMsg(`AI Assistant will now automatically reply to messages in <#${targetCh.id}>!`)], ephemeral: true });
    }

    // 2. Ticket System Setup
    if (cmd === 'ticketsetup') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const targetCh = opt.getChannel('channel');
        const supportRole = opt.getRole('support_role');
        const category = opt.getChannel('category');
        const logCh = opt.getChannel('transcript_channel');
        const title = opt.getString('title') || 'Support Tickets';
        const desc = opt.getString('description') || 'Need help or have a question?\nClick the button below to open a private ticket with our staff team.';

        updateGuildSettings(guild.id, {
            ticketSupportRoleId: supportRole.id,
            ticketCategoryId: category ? category.id : null,
            ticketLogChannelId: logCh ? logCh.id : null
        });

        const panelEmb = new EmbedBuilder()
            .setColor(DARK_COLOR)
            .setTitle(title)
            .setDescription(desc)
            .setFooter({ text: guild.name, iconURL: guild.iconURL() || undefined })
            .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('ticket_open').setEmoji('🎫').setLabel('Open Ticket').setStyle(ButtonStyle.Secondary)
        );

        await targetCh.send({ embeds: [panelEmb], components: [row] });
        return i.reply({ embeds: [embedMsg(`Ticket panel sent to <#${targetCh.id}>!`)], ephemeral: true });
    }

    // 3. Giveaway System
    if (cmd === 'giveaway') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const sub = opt.getSubcommand();

        if (sub === 'start') {
            const durStr = opt.getString('duration');
            const ms = parseDuration(durStr);
            if (!ms) return i.reply({ embeds: [embedMsg('Invalid duration format. Use `10m`, `2h`, or `1d`.')], ephemeral: true });

            const winners = Math.max(1, opt.getInteger('winners'));
            const prize = opt.getString('prize');
            const targetCh = opt.getChannel('channel') || channel;
            const endTime = Date.now() + ms;

            const gwEmb = new EmbedBuilder()
                .setColor(BOT_COLOR)
                .setTitle(`🎉 ${prize}`)
                .setDescription(
                    `Click the button below to enter!\n\n` +
                    `**Ends:** <t:${Math.floor(endTime / 1000)}:R> (<t:${Math.floor(endTime / 1000)}:f>)\n` +
                    `**Winners:** ${winners}\n` +
                    `**Hosted by:** <@${user.id}>`
                )
                .setTimestamp(endTime);

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('gw_join').setEmoji('🎉').setLabel('Join Giveaway (0)').setStyle(ButtonStyle.Secondary)
            );

            const sentMsg = await targetCh.send({ embeds: [gwEmb], components: [row] });
            const allG = loadJSON(GIVEAWAYS_FILE);
            allG[sentMsg.id] = {
                guildId: guild.id,
                channelId: targetCh.id,
                prize,
                winnerCount: winners,
                hostId: user.id,
                endTime,
                participants: [],
                ended: false
            };
            saveJSON(GIVEAWAYS_FILE, allG);
            return i.reply({ embeds: [embedMsg(`Giveaway started in <#${targetCh.id}>!`)], ephemeral: true });
        }

        if (sub === 'end') {
            const msgId = opt.getString('message_id');
            const res = await finishGiveaway(msgId, false);
            if (!res) return i.reply({ embeds: [embedMsg('Giveaway not found or already ended.')], ephemeral: true });
            return i.reply({ embeds: [embedMsg('Giveaway ended!')], ephemeral: true });
        }

        if (sub === 'reroll') {
            const msgId = opt.getString('message_id');
            const res = await finishGiveaway(msgId, true);
            if (!res) return i.reply({ embeds: [embedMsg('Giveaway not found.')], ephemeral: true });
            return i.reply({ embeds: [embedMsg('Giveaway rerolled!')], ephemeral: true });
        }
    }

    // 4. Levels & XP System Control & Commands
    if (cmd === 'levelsystem') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const sub = opt.getSubcommand(), s = getGuildSettings(guild.id);

        if (sub === 'toggle') {
            const en = opt.getBoolean('enabled');
            updateGuildSettings(guild.id, { levelsEnabled: en });
            return i.reply({ embeds: [embedMsg(`Levels & XP system is now **${en ? 'ENABLED' : 'DISABLED'}**.`)], ephemeral: true });
        }

        if (sub === 'channel') {
            const targetCh = opt.getChannel('channel');
            if (!targetCh) {
                updateGuildSettings(guild.id, { levelChannelId: null });
                return i.reply({ embeds: [embedMsg('Dedicated Level-Up channel cleared (will announce in the active chat when enabled).')], ephemeral: true });
            }
            updateGuildSettings(guild.id, { levelChannelId: targetCh.id });
            return i.reply({ embeds: [embedMsg(`Level-Up announcements will now be sent to <#${targetCh.id}>!`)], ephemeral: true });
        }

        if (sub === 'status') {
            return i.reply({
                embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle('Levels System Status').addFields(
                    { name: 'System State', value: s.levelsEnabled ? 'ENABLED' : 'DISABLED', inline: true },
                    { name: 'Announcement Channel', value: s.levelChannelId ? `<#${s.levelChannelId}>` : 'Active Chat (Default)', inline: true }
                )],
                ephemeral: true
            });
        }
    }

    if (cmd === 'rank') {
        const s = getGuildSettings(guild.id);
        if (!s.levelsEnabled) return i.reply({ embeds: [embedMsg('The Levels system is currently disabled by the server admins.')], ephemeral: true });
        const target = opt.getUser('user') || user;
        const lvData = loadJSON(LEVELS_FILE);
        const stat = lvData[guild.id]?.[target.id] || { xp: 0, level: 0 };
        const needed = (stat.level + 1) * 100;

        const rankEmb = new EmbedBuilder()
            .setColor(BOT_COLOR)
            .setAuthor({ name: target.username, iconURL: target.displayAvatarURL() })
            .addFields(
                { name: 'Level', value: `**${stat.level}**`, inline: true },
                { name: 'XP Progress', value: `**${stat.xp} / ${needed} XP**`, inline: true }
            )
            .setTimestamp();
        return i.reply({ embeds: [rankEmb] });
    }

    if (cmd === 'leaderboard') {
        const s = getGuildSettings(guild.id);
        if (!s.levelsEnabled) return i.reply({ embeds: [embedMsg('The Levels system is currently disabled by the server admins.')], ephemeral: true });
        const lvData = loadJSON(LEVELS_FILE)[guild.id] || {};
        const sorted = Object.entries(lvData)
            .sort(([, a], [, b]) => (b.level * 10000 + b.xp) - (a.level * 10000 + a.xp))
            .slice(0, 10);

        const desc = sorted.length
            ? sorted.map(([uid, st], idx) => `**${idx + 1}.** <@${uid}> — Level **${st.level}** (${st.xp} XP)`).join('\n')
            : 'No XP recorded yet.';

        return i.reply({
            embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle(`${guild.name} Leaderboard`).setDescription(desc).setTimestamp()]
        });
    }

    if (cmd === 'levelrole') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const sub = opt.getSubcommand(), s = getGuildSettings(guild.id);
        if (sub === 'add') {
            const lv = opt.getInteger('level');
            const role = opt.getRole('role');
            s.levelRoles[String(lv)] = role.id;
            updateGuildSettings(guild.id, { levelRoles: s.levelRoles });
            return i.reply({ embeds: [embedMsg(`Members reaching **Level ${lv}** will now receive <@&${role.id}>!`)], ephemeral: true });
        }
        if (sub === 'remove') {
            const lv = opt.getInteger('level');
            delete s.levelRoles[String(lv)];
            updateGuildSettings(guild.id, { levelRoles: s.levelRoles });
            return i.reply({ embeds: [embedMsg(`Removed reward for **Level ${lv}**.`)], ephemeral: true });
        }
        if (sub === 'list') {
            const entries = Object.entries(s.levelRoles);
            const desc = entries.length ? entries.map(([lv, rId]) => `• **Level ${lv}** -> <@&${rId}>`).join('\n') : 'No level roles configured.';
            return i.reply({ embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle('Level Role Rewards').setDescription(desc)], ephemeral: true });
        }
    }

    if (cmd === 'developer') {
        const devEmbed = new EmbedBuilder()
            .setColor(DARK_COLOR)
            .setTitle('Bot Developer')
            .setDescription(
                'تم تطوير وبرمجة هذا البوت بالكامل لتقديم تجربة متكاملة، سريعة، وآمنة لإدارة السيرفرات.\n' +
                'Designed and engineered to deliver a fast, clean, and reliable Discord experience.'
            )
            .addFields(
                { name: 'Developer Name', value: '**3mora**', inline: true },
                { name: 'Discord Username', value: '`a.m.i00`', inline: true },
                { name: 'Official Website', value: '[3moragg.github.io](https://3moragg.github.io/)', inline: false }
            )
            .setFooter({ text: 'Developed by 3mora | a.m.i00' })
            .setTimestamp();

        const webRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setLabel('Visit Website')
                .setStyle(ButtonStyle.Link)
                .setURL('https://3moragg.github.io/')
        );

        return i.reply({ embeds: [devEmbed], components: [webRow] });
    }

    if (cmd === 'autorole') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const sub = opt.getSubcommand(), s = getGuildSettings(guild.id);
        if (sub === 'add') {
            const role = opt.getRole('role');
            const target = opt.getString('target') || 'members';
            if (target === 'bots') {
                if (!s.botAutoRoleIds.includes(role.id)) s.botAutoRoleIds.push(role.id);
                updateGuildSettings(guild.id, { botAutoRoleIds: s.botAutoRoleIds });
                return i.reply({ embeds: [embedMsg(`Added <@&${role.id}> to **Bots** Auto-Roles!`)], ephemeral: true });
            } else {
                if (!s.autoRoleIds.includes(role.id)) s.autoRoleIds.push(role.id);
                updateGuildSettings(guild.id, { autoRoleIds: s.autoRoleIds });
                return i.reply({ embeds: [embedMsg(`Added <@&${role.id}> to **Members** Auto-Roles!`)], ephemeral: true });
            }
        }
        if (sub === 'remove') {
            const role = opt.getRole('role');
            const target = opt.getString('target') || 'both';
            if (target === 'members' || target === 'both') s.autoRoleIds = s.autoRoleIds.filter(id => id !== role.id);
            if (target === 'bots' || target === 'both') s.botAutoRoleIds = s.botAutoRoleIds.filter(id => id !== role.id);
            updateGuildSettings(guild.id, { autoRoleIds: s.autoRoleIds, botAutoRoleIds: s.botAutoRoleIds });
            return i.reply({ embeds: [embedMsg(`Removed <@&${role.id}> from Auto-Roles.`)], ephemeral: true });
        }
        if (sub === 'list') {
            const validMembers = s.autoRoleIds.filter(id => guild.roles.cache.has(id));
            const validBots = s.botAutoRoleIds.filter(id => guild.roles.cache.has(id));
            const memberText = validMembers.length ? validMembers.map((id, idx) => `${idx + 1}. <@&${id}>`).join('\n') : 'None';
            const botText = validBots.length ? validBots.map((id, idx) => `${idx + 1}. <@&${id}>`).join('\n') : 'None';
            return i.reply({
                embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle('Active Auto-Roles on Join').addFields(
                    { name: 'Members (Humans)', value: memberText, inline: true },
                    { name: 'Bots', value: botText, inline: true }
                )],
                ephemeral: true
            });
        }
        if (sub === 'clear') {
            const target = opt.getString('target') || 'all';
            if (target === 'members') {
                updateGuildSettings(guild.id, { autoRoleIds: [] });
                return i.reply({ embeds: [embedMsg('Cleared all **Members** Auto-Roles.')], ephemeral: true });
            } else if (target === 'bots') {
                updateGuildSettings(guild.id, { botAutoRoleIds: [] });
                return i.reply({ embeds: [embedMsg('Cleared all **Bots** Auto-Roles.')], ephemeral: true });
            } else {
                updateGuildSettings(guild.id, { autoRoleIds: [], botAutoRoleIds: [] });
                return i.reply({ embeds: [embedMsg('Cleared all Auto-Roles for both **Members** and **Bots**.')], ephemeral: true });
            }
        }
    }

    if (cmd === 'rolemenu') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const targetCh = opt.getChannel('channel');
        const title = opt.getString('title');
        const color = opt.getString('color') || DARK_COLOR;
        const roles = [
            opt.getRole('role1'),
            opt.getRole('role2'),
            opt.getRole('role3'),
            opt.getRole('role4'),
            opt.getRole('role5')
        ].filter(Boolean);

        const defaultDesc =
            'Click the buttons below to receive or remove your roles:\n\n' +
            roles.map(r => `• <@&${r.id}>`).join('\n');

        const emb = new EmbedBuilder()
            .setColor(color)
            .setTitle(title)
            .setDescription(opt.getString('description') || defaultDesc)
            .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
            roles.map(r =>
                new ButtonBuilder()
                    .setCustomId(`selfrole_${r.id}`)
                    .setLabel(r.name)
                    .setStyle(ButtonStyle.Secondary)
            )
        );

        await targetCh.send({ embeds: [emb], components: [row] });
        return i.reply({ embeds: [embedMsg(`Role menu created in <#${targetCh.id}>!`)], ephemeral: true });
    }

    if (cmd === 'setboost') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const ch = opt.getChannel('channel'), role = opt.getRole('role'), gif = opt.getString('gif_url'), msg = opt.getString('message');
        const upd = { boostChannelId: ch.id };
        if (role) upd.boostRoleId = role.id;
        if (gif) upd.boostGifUrl = gif;
        if (msg) upd.boostMessage = msg;
        updateGuildSettings(guild.id, upd);
        return i.reply({ embeds: [embedMsg(`Boost thank-you message set to <#${ch.id}>! Use \`/testboost\` to preview.`), buildBoostEmbed(member, getGuildSettings(guild.id))], ephemeral: true });
    }

    if (cmd === 'testboost') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const s = getGuildSettings(guild.id);
        if (!s.boostChannelId) return i.reply({ embeds: [embedMsg('Please configure `/setboost` first.')], ephemeral: true });
        const ch = guild.channels.cache.get(s.boostChannelId);
        if (!ch) return i.reply({ embeds: [embedMsg('Configured boost channel not found.')], ephemeral: true });
        await ch.send({ content: `<@${member.id}>`, embeds: [buildBoostEmbed(member, s)] });
        return i.reply({ embeds: [embedMsg(`Test boost message sent to <#${ch.id}>!`)], ephemeral: true });
    }

    if (cmd === 'settempvoice') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const creator = opt.getChannel('creator'), iface = opt.getChannel('interface_channel'), cat = opt.getChannel('category');
        updateGuildSettings(guild.id, { tempVoiceCreatorId: creator.id, tempVoiceCategoryId: cat ? cat.id : creator.parentId });
        await iface.send(buildTempVoiceInterface());
        return i.reply({ embeds: [embedMsg(`TempVoice configured! Creator: <#${creator.id}> | Interface sent to <#${iface.id}>`)], ephemeral: true });
    }

    if (cmd === 'voice') {
        const vc = member.voice?.channel;
        if (!vc || !tempChannels.has(vc.id)) return i.reply({ embeds: [embedMsg('Join your temporary voice channel first.')], ephemeral: true });
        const tv = tempChannels.get(vc.id), sub = opt.getSubcommand();
        if (sub === 'claim') { if (vc.members.has(tv.ownerId)) return i.reply({ embeds: [embedMsg('Owner is still here.')], ephemeral: true }); tv.ownerId = user.id; return i.reply({ embeds: [embedMsg('Claimed!')] }); }
        if (tv.ownerId !== user.id) return i.reply({ embeds: [embedMsg('Not your room.')], ephemeral: true });
        if (sub === 'name') { await vc.setName(opt.getString('text')); return i.reply({ embeds: [embedMsg('Renamed.')] }); }
        if (sub === 'limit') { await vc.setUserLimit(opt.getInteger('count')); return i.reply({ embeds: [embedMsg('Limit updated.')] }); }
        if (sub === 'lock') { await vc.permissionOverwrites.edit(guild.roles.everyone, { Connect: false }); return i.reply({ embeds: [embedMsg('Locked.')] }); }
        if (sub === 'unlock') { await vc.permissionOverwrites.edit(guild.roles.everyone, { Connect: true }); return i.reply({ embeds: [embedMsg('Unlocked.')] }); }
    }

    if (cmd === 'help') {
        return i.reply({
            embeds: [new EmbedBuilder().setColor(DARK_COLOR).setTitle('Bot Commands (/)').addFields(
                { name: 'AI Assistant & Memory', value: '/ai, /resetai, /setaichannel (or DM/mention the bot)' },
                { name: 'Tickets & Giveaways (Admin)', value: '/ticketsetup, /giveaway' },
                { name: 'Levels & XP System', value: '/levelsystem, /rank, /leaderboard, /levelrole' },
                { name: 'Auto-Roles & Role Menu (Admin)', value: '/autorole, /rolemenu' },
                { name: 'Boost & TempVoice', value: '/setboost, /testboost, /settempvoice, /voice' },
                { name: 'Welcome & Auto-Reply', value: '/setwelcome, /setdmwelcome, /autoreply' },
                { name: 'Logs & Security (Admin)', value: '/setlog, /removelog, /security, /announce' },
                { name: 'Moderation (Staff)', value: '/clear, /kick, /ban, /unban, /timeout, /unmute, /warn, /warnings, /role, /nick' },
                { name: 'Channels & Voice Control (Admin)', value: '/lock, /unlock, /hide, /show, /slowmode, /join, /247, /leave' },
                { name: 'Music & Info', value: '/play, /seek, /loop, /favorites, /skip, /volume, /stop, /developer, /server, /user, /avatar, /ping' }
            )]
        });
    }

    if (cmd === 'ping') return i.reply({ embeds: [embedMsg(`Pong: **${client.ws.ping}ms**`)] });

    if (cmd === 'setwelcome') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const ch = opt.getChannel('channel');
        const type = opt.getString('type');
        const msg = opt.getString('message') || 'Welcome {user} to **{server}**!';
        const color = opt.getString('color') || BOT_COLOR;
        const thumb = opt.getString('thumbnail') || 'user';
        const img = opt.getString('image_url') || null;

        updateGuildSettings(guild.id, {
            welcomeChannelId: ch.id,
            welcomeType: type,
            welcomeMessage: msg,
            welcomeColor: color,
            welcomeThumbnail: thumb,
            welcomeBanner: img
        });
        return i.reply({ embeds: [embedMsg(`Welcome configured in <#${ch.id}> as **${type.toUpperCase()}**!`)], ephemeral: true });
    }

    if (cmd === 'setdmwelcome') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const enabled = opt.getBoolean('enabled'), msg = opt.getString('message') || getGuildSettings(guild.id).dmWelcomeMessage || 'Welcome {user} to **{server}**!';
        updateGuildSettings(guild.id, { dmWelcomeEnabled: enabled, dmWelcomeMessage: msg });
        return i.reply({ embeds: [embedMsg(`Private DM Welcome is now **${enabled ? 'ENABLED' : 'DISABLED'}**.\nMessage: > ${msg}`)] });
    }

    if (cmd === 'autoreply') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageMessages)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true });
        const sub = opt.getSubcommand(), s = getGuildSettings(guild.id);
        if (sub === 'add') { const tr = opt.getString('trigger').trim().toLowerCase(); s.autoReplies[tr] = opt.getString('response'); updateGuildSettings(guild.id, { autoReplies: s.autoReplies }); return i.reply({ embeds: [embedMsg(`Added reply for **"${tr}"**`)] }); }
        if (sub === 'remove') { const tr = opt.getString('trigger').trim().toLowerCase(); delete s.autoReplies[tr]; updateGuildSettings(guild.id, { autoReplies: s.autoReplies }); return i.reply({ embeds: [embedMsg(`Removed **"${tr}"**`)] }); }
        if (sub === 'list') { const e = Object.entries(s.autoReplies); return i.reply({ embeds: [embedMsg(e.length ? e.map(([k, v]) => `\`${k}\` -> ${v}`).join('\n') : 'Empty.')], ephemeral: true }); }
    }

    if (cmd === 'announce') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageMessages)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true });
        const ch = opt.getChannel('channel') || channel, msg = opt.getString('message');
        if (opt.getString('type') === 'normal') await ch.send(msg);
        else {
            const e = new EmbedBuilder().setColor(opt.getString('color') || DARK_COLOR).setDescription(msg).setTimestamp();
            if (opt.getString('title')) e.setTitle(opt.getString('title'));
            await ch.send({ embeds: [e] });
        }
        return i.reply({ embeds: [embedMsg('Sent!')], ephemeral: true });
    }

    if (cmd === 'security') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const sub = opt.getSubcommand(), s = getGuildSettings(guild.id);
        if (sub === 'status') {
            return i.reply({
                embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle('Security System Status').addFields(
                    { name: 'Master Protection', value: s.securityMaster ? 'ENABLED' : 'DISABLED', inline: true },
                    { name: 'Anti-Nuke (Auto-Kick)', value: s.antiNuke ? 'ON' : 'OFF', inline: true },
                    { name: 'Anti-Links', value: s.antiLinks ? 'ON' : 'OFF', inline: true },
                    { name: 'Anti-Spam', value: s.antiSpam ? 'ON' : 'OFF', inline: true },
                    { name: 'Anti-BadWords', value: s.antiBadWords ? 'ON' : 'OFF', inline: true }
                )]
            });
        }
        const en = opt.getBoolean('enabled');
        if (sub === 'master') updateGuildSettings(guild.id, { securityMaster: en });
        if (sub === 'antinuke') updateGuildSettings(guild.id, { antiNuke: en });
        if (sub === 'antilinks') updateGuildSettings(guild.id, { antiLinks: en });
        if (sub === 'antispam') updateGuildSettings(guild.id, { antiSpam: en });
        if (sub === 'antibadwords') updateGuildSettings(guild.id, { antiBadWords: en });
        return i.reply({ embeds: [embedMsg(`Security **${sub}** is now **${en ? 'ENABLED' : 'DISABLED'}**.`)] });
    }

    if (cmd === 'setlog') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const type = opt.getString('type'), ch = opt.getChannel('channel'), s = getGuildSettings(guild.id);
        if (type === 'all') {
            s.logs = { messages: ch.id, members: ch.id, voice: ch.id, server: ch.id, boosts: ch.id, security: ch.id };
        } else {
            s.logs[type] = ch.id;
        }
        updateGuildSettings(guild.id, { logs: s.logs });
        return i.reply({ embeds: [embedMsg(`Log category **${type.toUpperCase()}** set to <#${ch.id}>.`)] });
    }

    if (cmd === 'removelog') {
        if (!member.permissions.has(PermissionsBitField.Flags.Administrator)) return i.reply({ embeds: [embedMsg('Admin only.')], ephemeral: true });
        const type = opt.getString('type'), s = getGuildSettings(guild.id);
        if (type === 'all') {
            s.logs = { messages: null, members: null, voice: null, server: null, boosts: null, security: null };
        } else {
            s.logs[type] = null;
        }
        updateGuildSettings(guild.id, { logs: s.logs });
        return i.reply({ embeds: [embedMsg(`Disabled **${type.toUpperCase()}** logs.`)] });
    }

    if (cmd === 'clear') { if (!member.permissions.has(PermissionsBitField.Flags.ManageMessages)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); await channel.bulkDelete(opt.getInteger('amount'), true).catch(() => {}); return i.reply({ embeds: [embedMsg('Deleted.')], ephemeral: true }); }
    if (cmd === 'kick') { if (!member.permissions.has(PermissionsBitField.Flags.KickMembers)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); const t = opt.getMember('user'); if (!t?.kickable) return i.reply({ embeds: [embedMsg('Cannot kick.')], ephemeral: true }); await t.kick(opt.getString('reason') || 'No reason'); return i.reply({ embeds: [embedMsg(`Kicked **${t.user.tag}**`)] }); }
    if (cmd === 'ban') { if (!member.permissions.has(PermissionsBitField.Flags.BanMembers)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); const t = opt.getMember('user'); if (!t?.bannable) return i.reply({ embeds: [embedMsg('Cannot ban.')], ephemeral: true }); await t.ban({ reason: opt.getString('reason') || 'No reason' }); return i.reply({ embeds: [embedMsg(`Banned **${t.user.tag}**`)] }); }
    if (cmd === 'unban') { if (!member.permissions.has(PermissionsBitField.Flags.BanMembers)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); await guild.members.unban(opt.getString('userid')).then(() => i.reply({ embeds: [embedMsg('Unbanned.')] })).catch(() => i.reply({ embeds: [embedMsg('Invalid ID.')], ephemeral: true })); return; }
    if (cmd === 'timeout') { if (!member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); const t = opt.getMember('user'); await t.timeout(opt.getInteger('minutes') * 60000); return i.reply({ embeds: [embedMsg(`Muted **${t.user.tag}**`)] }); }
    if (cmd === 'unmute') { if (!member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); const t = opt.getMember('user'); await t.timeout(null); return i.reply({ embeds: [embedMsg(`Unmuted **${t.user.tag}**`)] }); }
    if (cmd === 'warn') { if (!member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); const t = opt.getMember('user'), k = `${guild.id}-${t.id}`, l = warnings.get(k) || []; l.push(opt.getString('reason')); warnings.set(k, l); return i.reply({ embeds: [embedMsg(`Warned **${t.user.tag}** (${l.length})`)] }); }
    if (cmd === 'warnings') { const t = opt.getMember('user') || member, l = warnings.get(`${guild.id}-${t.id}`) || []; return i.reply({ embeds: [embedMsg(`Warnings: ${l.length ? l.join(', ') : 'None'}`)] }); }
    if (cmd === 'role') { if (!member.permissions.has(PermissionsBitField.Flags.ManageRoles)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); const t = opt.getMember('user'), r = opt.getRole('role'); t.roles.cache.has(r.id) ? await t.roles.remove(r) : await t.roles.add(r); return i.reply({ embeds: [embedMsg(`Updated role for **${t.user.tag}**`)] }); }
    if (cmd === 'nick') { if (!member.permissions.has(PermissionsBitField.Flags.ManageNicknames)) return i.reply({ embeds: [embedMsg('No permission.')], ephemeral: true }); await opt.getMember('user').setNickname(opt.getString('name')).then(() => i.reply({ embeds: [embedMsg('Nickname updated.')] })).catch(() => i.reply({ embeds: [embedMsg('Failed.')], ephemeral: true })); return; }

    if (cmd === 'lock') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission.')], ephemeral: true });
        await channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: false });
        return i.reply({ embeds: [embedMsg('Channel locked.')] });
    }
    if (cmd === 'unlock') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission.')], ephemeral: true });
        await channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: true });
        return i.reply({ embeds: [embedMsg('Channel unlocked.')] });
    }
    if (cmd === 'hide') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission.')], ephemeral: true });
        await channel.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false });
        return i.reply({ embeds: [embedMsg('Channel hidden.')] });
    }
    if (cmd === 'show') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission.')], ephemeral: true });
        await channel.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: true });
        return i.reply({ embeds: [embedMsg('Channel visible.')] });
    }
    if (cmd === 'slowmode') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission.')], ephemeral: true });
        await channel.setRateLimitPerUser(opt.getInteger('seconds'));
        return i.reply({ embeds: [embedMsg('Slowmode updated.')] });
    }

    if (cmd === 'server') return i.reply({ embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle(guild.name).addFields({ name: 'Members', value: `${guild.memberCount}`, inline: true }, { name: 'Channels', value: `${guild.channels.cache.size}`, inline: true })] });
    if (cmd === 'user') { const t = opt.getMember('user') || member; return i.reply({ embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle(t.user.username).setThumbnail(t.user.displayAvatarURL()).addFields({ name: 'Joined', value: `<t:${Math.floor(t.joinedTimestamp / 1000)}:R>` })] }); }
    if (cmd === 'avatar') { const t = opt.getUser('user') || user; return i.reply({ embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle(t.username).setImage(t.displayAvatarURL({ size: 1024 }))] }); }

    if (cmd === 'join') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission.')], ephemeral: true });
        const vc = opt.getChannel('channel') || member.voice.channel;
        if (!vc) return i.reply({ embeds: [embedMsg('Select a voice channel or join one first.')], ephemeral: true });
        joinVoiceChannel({ channelId: vc.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
        return i.reply({ embeds: [embedMsg(`Joined <#${vc.id}>.`)] });
    }

    if (cmd === '247') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission.')], ephemeral: true });
        const vc = member.voice.channel;
        if (!vc) return i.reply({ embeds: [embedMsg('Join voice first.')], ephemeral: true });
        stay247.set(guild.id, vc.id);
        updateGuildSettings(guild.id, { voice247ChannelId: vc.id });
        joinVoiceChannel({ channelId: vc.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
        return i.reply({ embeds: [embedMsg(`24/7 enabled & saved in <#${vc.id}>.`)] });
    }

    if (cmd === 'leave') {
        if (!member.permissions.has(PermissionsBitField.Flags.ManageChannels)) return i.reply({ embeds: [embedMsg('You need **Manage Channels** permission.')], ephemeral: true });
        stay247.delete(guild.id);
        updateGuildSettings(guild.id, { voice247ChannelId: null });
        queues.delete(guild.id);
        const c = getVoiceConnection(guild.id);
        if (c) c.destroy();
        return i.reply({ embeds: [embedMsg('Disconnected & unpinned.')] });
    }

    if (cmd === 'play') {
        const vc = member.voice.channel;
        if (!vc) return i.reply({ embeds: [embedMsg('Join voice first.')], ephemeral: true });
        await i.deferReply();
        try {
            const res = await yts(opt.getString('song')), v = res.videos[0];
            if (!v) return i.editReply({ embeds: [embedMsg('No results.')] });
            const q = getOrCreateQueue(guild, vc, channel);
            const s = { title: v.title, url: v.url, channel: v.author?.name || 'YouTube', duration: v.timestamp || 'Live', published: v.ago || 'YouTube', thumbnail: v.thumbnail, isRadio: false };
            q.songs.push(s);
            if (q.songs.length === 1) {
                playNextTrack(guild.id, 0);
                const msg = await i.editReply({ embeds: [buildNowPlayingEmbed(q)], components: getControlRows(false, q.loopMode, Math.round(q.volume * 100)) });
                q.panelMessage = msg;
                return;
            }
            await updatePlayerMessage(q);
            return i.editReply({ embeds: [embedMsg(`Added to queue: **${s.title}**`)] });
        } catch (e) {
            return i.editReply({ embeds: [embedMsg('Failed to play track.')] });
        }
    }

    if (cmd === 'seek') { const q = queues.get(guild.id); if (!q?.songs.length || q.songs[0].isRadio) return i.reply({ embeds: [embedMsg('Cannot seek.')], ephemeral: true }); const sec = Math.max(0, opt.getInteger('seconds')); q.isSeeking = true; playNextTrack(guild.id, sec); return i.reply({ embeds: [embedMsg(`Jumped to **${sec}s**`)] }); }
    if (cmd === 'loop') { const q = queues.get(guild.id); if (!q) return i.reply({ embeds: [embedMsg('Nothing playing.')], ephemeral: true }); q.loopMode = opt.getString('mode'); await updatePlayerMessage(q); return i.reply({ embeds: [embedMsg(`Loop: **${q.loopMode}**`)] }); }

    if (cmd === 'favorites') {
        const sub = opt.getSubcommand(), favs = loadJSON(FAV_FILE), uf = favs[user.id] || [];
        if (sub === 'list') return i.reply({ embeds: [new EmbedBuilder().setColor(BOT_COLOR).setTitle('Your Favorites').setDescription(uf.length ? uf.map((x, idx) => `${idx + 1}. [${x.title}](${x.url})`).join('\n') : 'Empty.')], ephemeral: true });
        if (sub === 'remove') { const idx = opt.getInteger('number') - 1; if (!uf[idx]) return i.reply({ embeds: [embedMsg('Invalid number.')], ephemeral: true }); uf.splice(idx, 1); favs[user.id] = uf; saveJSON(FAV_FILE, favs); return i.reply({ embeds: [embedMsg('Removed.')], ephemeral: true }); }
        if (sub === 'play') {
            const vc = member.voice.channel;
            if (!vc) return i.reply({ embeds: [embedMsg('Join voice first.')], ephemeral: true });
            const s = uf[opt.getInteger('number') - 1];
            if (!s) return i.reply({ embeds: [embedMsg('Invalid number.')], ephemeral: true });
            const q = getOrCreateQueue(guild, vc, channel);
            q.songs.push({ channel: 'Favorite', published: 'Saved', ...s, isRadio: false });
            if (q.songs.length === 1) {
                playNextTrack(guild.id, 0);
                const msg = await i.reply({ embeds: [buildNowPlayingEmbed(q)], components: getControlRows(false, q.loopMode, Math.round(q.volume * 100)), fetchReply: true });
                q.panelMessage = msg;
                return;
            }
            await updatePlayerMessage(q);
            return i.reply({ embeds: [embedMsg(`Added to queue: **${s.title}**`)] });
        }
    }

    if (cmd === 'skip') { const q = queues.get(guild.id); if (q) { if (q.loopMode === 'track') q.loopMode = 'off'; q.player.stop(); } return i.reply({ embeds: [embedMsg('Skipped.')] }); }
    if (cmd === 'volume') { const q = queues.get(guild.id), lv = opt.getInteger('level'); if (!q || lv < 10 || lv > 500) return i.reply({ embeds: [embedMsg('Enter 10-500.')], ephemeral: true }); q.volume = lv / 100; if (q.resource?.volume) q.resource.volume.setVolume(q.volume); await updatePlayerMessage(q); return i.reply({ embeds: [embedMsg(`Volume: **${lv}%**`)] }); }
    if (cmd === 'stop') { const q = queues.get(guild.id); if (q) { q.songs = []; q.loopMode = 'off'; q.player.stop(); } return i.reply({ embeds: [embedMsg('Stopped.')] }); }
});

client.login(process.env.TOKEN);