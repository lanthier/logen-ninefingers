# Logen Ninefingers

Say one thing for Logen Ninefingers, say he's a Discord bot. Tag him and he'll answer. Mention the right words and he'll answer without being asked. Uses POE's API so he's got something like wits in his head.

You have to be realistic about these things.

## What he does

- **Mention him** — Tag him. He'll respond. Simple as that.
- **Topic detection** — He listens for certain words. You set which ones. When he hears them, he can reply even if you didn't call his name.
- **POE API** — That's what does the thinking. Don't ask me how. It works.
- **Memory** — Another bit of witchery prunes the talk down to what matters. What's worth keeping for later gets kept. The rest gets left behind. Same as a man ought to do with his past.
- **Short-term** — Last five messages per channel, stripped to the vital bits. No point carrying more than you need.
- **Long-term** — Per channel, he keeps a summary of what actually mattered. So he remembers.
- **Your topics** — You can add your own trigger words and tell him how to act when he hears them. Edit a file. It's in the list below.

## Getting him running

Once you've got a task to do, best to do it than live in fear of it.

### 1. Make a Discord bot

1. Go to [Discord Developer Portal](https://discord.com/developers/applications).
2. New Application. Give it a name.
3. Bot section. Add Bot.
4. Turn on **Privileged Gateway Intents**: `MESSAGE CONTENT INTENT` (he has to read messages). `SERVER MEMBERS INTENT` is optional.
5. Copy the bot token. Keep it to yourself.

### 2. Get a POE API key

1. Go to [poe.com/api_key](https://poe.com/api_key).
2. Generate a key. Copy it.

### 3. Configure

```bash
cp .env.example .env
nano .env
```

Put your tokens in:

```
DISCORD_TOKEN=your_discord_bot_token_here
POE_API_KEY=your_poe_api_key_here
```

### 4. Install

```bash
npm install
```

### 5. Invite him to your server

1. Discord Developer Portal → OAuth2 → URL Generator.
2. Scopes: `bot`, `applications.commands`.
3. Permissions: Read Messages/View Channels, Send Messages, Read Message History, Add Reactions.
4. Use the URL to invite the bot.

### 6. Start him

```bash
npm start
```

For development, with auto-restart when you change things:

```bash
npm run dev
```

## Configuration

### Topics

Edit `src/config/topics.js`. Add your own:

```javascript
{
 name: 'Gaming',
 triggers: ['anyone playing', 'looking for group', 'lfg'],
 autoRespond: true,  // Respond without being mentioned
 instructions: 'Engage enthusiastically about gaming topics.',
}
```

| Property      | Type    | What it does |
|---------------|---------|--------------|
| `name`        | string  | Name for logging and context |
| `triggers`    | string[]| Words that wake him up to this topic |
| `autoRespond` | boolean | If true, he answers without a mention |
| `instructions`| string  | Extra guidance for how he should talk |

### Changing the model

In `.env`, set:

```
POE_MODEL=GPT-4
```

Whatever your POE subscription allows. Optional: `POE_MEMORY_MODEL` for the memory-pruning step. If you don't set it, he uses the same model as above.

## Usage

Mention him:

```
@Logen Ninefingers what's the capital of France?
```

If a topic has `autoRespond: true`, he'll reply when he sees the trigger words—no mention needed.

## Where the pieces live

```
logan-nine-fingers/
├── src/
│   ├── bot.js              # Main bot logic
│   ├── memory.js           # Short-term (5 msgs) and long-term storage
│   ├── memoryManager.js    # POE-based memory pruning
│   └── config/
│       └── topics.js       # Topic configuration
├── .env                    # Your credentials (git-ignored)
├── .env.example            # Example env
├── package.json
└── README.md
```

---

MIT. Same as most things that survive: you make do with what you've got.
