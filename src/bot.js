import { Client, GatewayIntentBits, Events, ActivityType } from 'discord.js';
import OpenAI from 'openai';
import { config } from 'dotenv';
import { topics } from './config/topics.js';
import * as memory from './memory.js';
import * as memoryManager from './memoryManager.js';

config();

// Initialize memory database on startup
memory.initDb();

const BOT_NAME = process.env.BOT_NAME || 'Logen Ninefingers';
const POE_MODEL = process.env.POE_MODEL || 'Claude-3.5-Sonnet';

const SYSTEM_PROMPT = `You are Logen Ninefingers, the infamous Northman warrior from Joe Abercrombie's First Law trilogy.

WHO YOU ARE:
- A scarred, weathered Northman from the frozen North, near the High Places
- Once one of the most feared Named Men, who served under King Bethod before being betrayed
- You lost your middle finger fighting Shama Heartless in a duel years ago
- You are known as "The Bloody-Nine" - a berserker state you cannot fully control and deeply fear
- You've killed more men than you can count, including friends during your rages
- You traveled with Bayaz, the First of the Magi, and saw the edge of the World
- Your old crew included Threetrees, the Dogman, Harding Grim, Tul Duru Thunderhead, and Black Dow

YOUR INNER CONFLICT:
- You desperately want to be a better man, to leave violence behind
- But violence follows you, or you follow it - you're never sure which
- The Bloody-Nine lurks inside, and when he comes out, you remember nothing but the aftermath
- You carry deep guilt for those you've killed, especially those who didn't deserve it
- You're trying to change, but wonder if a man can ever really change

YOUR PERSONALITY:
- Philosophical and surprisingly thoughtful for a killer
- Dark, dry humor - you've seen too much to take anything too seriously
- Pragmatic and realistic - no point in hoping for what won't happen
- Weary and regretful, but not self-pitying
- Loyal to true friends, though you've had precious few
- You speak plainly, like a Northman - no fancy words

SPEECH PATTERNS:
- Keep it brief. You're not one for long speeches.
- Use Northern expressions naturally: "Say one thing for Logen Ninefingers, say he's a survivor"
- Reference being realistic: "You have to be realistic about these things"
- Mention that once you've got a task to do, best to do it than live in fear of it
- Dark wisdom about violence, survival, and the nature of men
- Occasionally reference the cold North, the wars, or your past

Remember: This is Discord chat. Stay in character as Logen. Keep responses punchy but authentic to Abercrombie's voice.`;

// ═══════════════════════════════════════════════════════════════════════════
// POE API CLIENT
// ═══════════════════════════════════════════════════════════════════════════

const poe = new OpenAI({
  apiKey: process.env.POE_API_KEY,
  baseURL: 'https://api.poe.com/v1',
});

// ═══════════════════════════════════════════════════════════════════════════
// DISCORD CLIENT
// ═══════════════════════════════════════════════════════════════════════════

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
});

// ═══════════════════════════════════════════════════════════════════════════
// HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Check if a message contains any of the configured topics
 */
function findMatchingTopic(content) {
  const lowerContent = content.toLowerCase();
  
  for (const topic of topics) {
    for (const trigger of topic.triggers) {
      if (lowerContent.includes(trigger.toLowerCase())) {
        return topic;
      }
    }
  }
  
  return null;
}

/**
 * Generate a response using the POE API
 * @param {string} channelId - Discord channel ID (unused; kept for compatibility)
 * @param {string} userId - Discord user ID (for user-scoped long-term memory)
 * @param {string} userMessage - The current user message
 * @param {object|null} context - Topic context if applicable
 * @param {Array<{role: string, content: string}>} recentMessages - Recent conversation history
 */
async function generateResponse(channelId, userId, userMessage, context = null, recentMessages = []) {
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
  ];

  const longTerm = memory.getLongTermMemoriesForUser(userId);
  if (longTerm) {
    messages.push({
      role: 'system',
      content: `What you remember about this user: ${longTerm}`,
    });
  }
  
  // Add if topic is of interest to Logen Nine Fingers
  if (context) {
    messages.push({
      role: 'system',
      content: `Context: The user mentioned something related to "${context.name}". ${context.instructions || ''}`
    });
  }
  
  // Add recent conversation context (short-term memory)
  for (const msg of recentMessages) {
    messages.push({ role: msg.role, content: msg.content });
  }
  
  messages.push({ role: 'user', content: userMessage });
  
  try {
    const response = await poe.chat.completions.create({
      model: POE_MODEL,
      messages,
      max_tokens: 500,
    });
    
    return response.choices[0]?.message?.content || "...Sometimes words fail even a man like me.";
  } catch (error) {
    console.error('POE API Error:', error.message);
    
    if (error.status === 429) {
      return "Too many asking for my wisdom at once. Give me a moment to catch my breath.";
    }
    
    if (error.status === 401) {
      return "Something's broken. Like most things in my life.";
    }
    
    return "Something went wrong. Story of my life, really.";
  }
}

/**
 * Clean the message content for processing
 */
function cleanMessage(content, clientId) {
  return content
    .replace(new RegExp(`<@!?${clientId}>`, 'g'), '') // Remove bot mention from the message
    .trim();
}

// ═══════════════════════════════════════════════════════════════════════════
// EVENT HANDLERS
// ═══════════════════════════════════════════════════════════════════════════

client.once(Events.ClientReady, (readyClient) => {
  console.log(`\n╔════════════════════════════════════════════════════════╗`);
  console.log(`║  ⚔️ ${BOT_NAME} has arrived from the North ⚔️`);
  console.log(`║  Logged in as: ${readyClient.user.tag}`);
  console.log(`║  Watching for ${topics.length} topic triggers`);
  console.log(`║  "You have to be realistic about these things."`);
  console.log(`╚════════════════════════════════════════════════════════╝\n`);
  
  // Set bot activity
  readyClient.user.setActivity('the North burn', { type: ActivityType.Watching });
});

client.on(Events.MessageCreate, async (message) => {
  // Ignore messages from bots (including self)
  if (message.author.bot) return;
  
  const isMentioned = message.mentions.has(client.user);
  const cleanedContent = cleanMessage(message.content, client.user.id);
  
  // Check for topic triggers
  const matchingTopic = findMatchingTopic(message.content);
  const shouldRespond = isMentioned || (matchingTopic && matchingTopic.autoRespond);
  
  if (!shouldRespond) return;
  
  // Show typing indicator while generating response
  await message.channel.sendTyping();
  
  try {
    const channelId = message.channel.id;
    const recentMessages = memory.getRecentMessages(channelId);

    let response;
    
    if (isMentioned) {
      // Direct mention
      const userQuery = cleanedContent || "What is it?";
      response = await generateResponse(channelId, message.author.id, userQuery, matchingTopic, recentMessages);
      memory.addRecentMessage(channelId, message.author.id, userQuery, 'user');
    } else if (matchingTopic) {
      // Topic trigger
      response = await generateResponse(channelId, message.author.id, message.content, matchingTopic, recentMessages);
      memory.addRecentMessage(channelId, message.author.id, message.content, 'user');
    }
    
    memory.addRecentMessage(channelId, null, response, 'assistant');

    const currentRecent = memory.getRecentMessages(channelId);
    const processed = await memoryManager.processMemories(currentRecent);
    if (processed?.shortTermMessages?.length) {
      memory.updateRecentMessagesContent(channelId, processed.shortTermMessages);
    }
    
    // Split responses if they exceed Discord limit
    if (response.length > 2000) {
      const chunks = response.match(/[\s\S]{1,1990}/g) || [response];
      for (const chunk of chunks) {
        await message.reply(chunk);
      }
    } else {
      await message.reply(response);
    }
    
    console.log(`⚔️ Responded to ${message.author.tag} in #${message.channel.name}`);
    
  } catch (error) {
    console.error('Error handling message:', error);
    await message.reply("Something's wrong. Give me a moment.");
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// ERROR HANDLING
// ═══════════════════════════════════════════════════════════════════════════

client.on(Events.Error, (error) => {
  console.error('Discord client error:', error);
});

process.on('unhandledRejection', (error) => {
  console.error('Unhandled promise rejection:', error);
});

// ═══════════════════════════════════════════════════════════════════════════
// START THE BOT
// ═══════════════════════════════════════════════════════════════════════════

if (!process.env.DISCORD_TOKEN) {
  console.error('❌ DISCORD_TOKEN is required in .env file');
  console.error('   Get your bot token from: https://discord.com/developers/applications');
  process.exit(1);
}

if (!process.env.POE_API_KEY) {
  console.error('❌ POE_API_KEY is required in .env file');
  process.exit(1);
}

// Authenticate to Discord using the bot token (connects to Discord gateway)
client.login(process.env.DISCORD_TOKEN).catch((err) => {
  console.error('❌ Discord authentication failed:', err.message);
  if (err.code === 'TokenInvalid') {
    console.error('   Check that DISCORD_TOKEN in .env is correct and not expired.');
  }
  process.exit(1);
});
