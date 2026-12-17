# System-Bot

An all-in-one Discord server management bot built with **Node.js** and **discord.js v14**. It combines **Gemini AI**, **Tickets**, **Giveaways**, **Levels & XP**, **TempVoice**, **Security/Anti-Nuke**, **Logs**, **Auto-Roles**, **Welcome Messages**, **Moderation**, and **Music** with local JSON storage.

---

## Features

- **Gemini AI Assistant:** Smart chat via `/ai`, mentions, DMs, or a dedicated auto-reply channel, with per-user conversation memory (`/resetai`).
- **Ticket System:** Button-based support panel with ticket claiming and closing, including automatic `.txt` transcript logging.
- **Giveaways:** Interactive giveaways with a join button, instant ending, and rerolling.
- **Levels & XP:** Toggleable XP system with a dedicated level-up channel, leaderboard, and automatic role rewards.
- **TempVoice:** Join-to-create temporary voice channels with a full control panel (rename, limit, privacy, waiting room, chat toggle, trust/untrust, invite, kick, block/unblock, region, claim, transfer, and delete).
- **Auto-Roles & Role Menu:** Automatic roles on join for humans and bots (`/autorole`), plus interactive button-based self-role menus (`/rolemenu`).
- **Boost, Welcome & Auto-Reply:** Custom boost thank-you messages, embed or plain-text welcomes, DM welcomes, and custom keyword auto-replies.
- **Security & Logs:** Anti-Nuke, Anti-Links, Anti-Spam, Anti-BadWords, and separate log channels for messages, members, voice, server events, boosts, and security.
- **Music & 24/7 Voice:** YouTube playback via `yt-search` and `yt-dlp-exec` with interactive controls, loop modes (`off` / `track` / `queue`), seek, personal favorites, volume up to 500%, and persistent 24/7 voice reconnect.

---

## Slash Commands

| Category | Commands |
| :--- | :--- |
| **AI Assistant** | `/ai` • `/resetai` • `/setaichannel` |
| **Tickets & Giveaways** | `/ticketsetup` • `/giveaway` (`start` / `end` / `reroll`) |
| **Levels & XP** | `/levelsystem` • `/rank` • `/leaderboard` • `/levelrole` |
| **Roles** | `/autorole` (`add` / `remove` / `list` / `clear`) • `/rolemenu` |
| **Boost & TempVoice** | `/setboost` • `/testboost` • `/settempvoice` • `/voice` |
| **Welcome & Auto-Reply** | `/setwelcome` • `/setdmwelcome` • `/autoreply` • `/announce` |
| **Security & Logs** | `/security` (`master` / `antinuke` / `antilinks` / `antispam` / `antibadwords` / `status`) • `/setlog` • `/removelog` |
| **Moderation** | `/clear` • `/kick` • `/ban` • `/unban` • `/timeout` • `/unmute` • `/warn` • `/warnings` • `/role` • `/nick` |
| **Channels** | `/lock` • `/unlock` • `/hide` • `/show` • `/slowmode` |
| **Music & Voice** | `/play` • `/skip` • `/stop` • `/seek` • `/loop` • `/volume` • `/favorites` • `/join` • `/247` • `/leave` |
| **General & Info** | `/help` • `/ping` • `/server` • `/user` • `/avatar` • `/developer` |

---

## Requirements

- **Node.js** v18 or higher
- **FFmpeg** installed and added to your system `PATH` (for music playback)
- A `.env` file in the bot directory containing:


```env
TOKEN=YOUR_DISCORD_BOT_TOKEN
GEMINI_API_KEY=YOUR_GEMINI_API_KEY
