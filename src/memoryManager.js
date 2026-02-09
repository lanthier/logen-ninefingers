import OpenAI from 'openai';
import { config } from 'dotenv';
import * as memory from './memory.js';

config();

const POE_MEMORY_MODEL = process.env.POE_MEMORY_MODEL || process.env.POE_MODEL || 'Claude-3.5-Sonnet';

const poe = new OpenAI({
  apiKey: process.env.POE_API_KEY,
  baseURL: 'https://api.poe.com/v1',
});

const MEMORY_SYSTEM_PROMPT = `You are a memory manager. You receive (1) the CURRENT stored memories per user and (2) a short new conversation. Output exactly two things in valid JSON only, no other text.

IMPORTANT (for userSummaries only): Store only information ABOUT THE USERS (the people chatting). Remember: their name, preferences, things they said about themselves, decisions they made, important facts they shared. Do NOT store information about the assistant/bot character (e.g. Logen Ninefingers) or summaries of what the bot said. (shortTermMessages below should still include both user and assistant messages.)

1. userSummaries: For each user who appears in the conversation, output ONE consolidated summary that MERGES the current stored memory with any new facts from the new conversation. Deduplicate: do not repeat the same fact. Keep it concise (a few bullets or one short paragraph per user). Keys are the user IDs as given. If a user has no stored memory and said nothing new worth remembering, use "". You are outputting the FINAL summary to store (replacing what was there), not an addition.

2. shortTermMessages: An array with one object per input message, in the same order. Each object has "role" ("user" or "assistant") and "content". For each message, keep only VITAL content: strip greetings, filler, and non-essential chatter; keep intent, key facts, and anything needed for the next reply. Keep each content string brief but self-contained.

Output format (valid JSON only):
{"userSummaries":{"userId":"single consolidated summary for that user",...},"shortTermMessages":[{"role":"user","content":"..."},{"role":"assistant","content":"..."},...]}`;

/**
 * Process recent messages: extract per-user long-term summaries and vital-only short-term versions.
 * Persists long-term memories per user (indexed by user ID); returns short-term messages for the caller to store.
 * @param {Array<{role: string, content: string, userId?: string|null}>} messages - Recent messages, oldest to newest (user messages should include userId)
 * @returns {Promise<{ shortTermMessages: Array<{role: string, content: string}> } | null>} - Vital-only messages, or null on error
 */
export async function processMemories(messages) {
  if (!messages || messages.length === 0) return null;

  const userIds = [...new Set(messages.map((m) => m.userId).filter(Boolean))];
  const currentMemories = userIds.map((uid) => {
    const existing = memory.getLongTerm(`user:${uid}:critical`);
    return `User ${uid}: ${existing || '(nothing stored yet)'}`;
  }).join('\n');

  const userContent = messages
    .map((m) => {
      const who = m.role === 'user' && m.userId ? `user_${m.userId}` : m.role;
      return `${who}: ${m.content}`;
    })
    .join('\n');

  const userPrompt = currentMemories
    ? `Current stored memories (merge new conversation into these; output consolidated final summary per user):\n${currentMemories}\n\nNew conversation:\n${userContent}`
    : `Conversation:\n${userContent}`;

  try {
    const response = await poe.chat.completions.create({
      model: POE_MEMORY_MODEL,
      messages: [
        { role: 'system', content: MEMORY_SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 1000,
      response_format: { type: 'json_object' },
    });

    const raw = response.choices[0]?.message?.content?.trim();
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    const userSummaries =
      parsed.userSummaries && typeof parsed.userSummaries === 'object'
        ? parsed.userSummaries
        : {};
    const shortTermMessages = Array.isArray(parsed.shortTermMessages)
      ? parsed.shortTermMessages.filter(
          (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'
        )
      : [];

    for (const [userId, summary] of Object.entries(userSummaries)) {
      const text = typeof summary === 'string' ? summary.trim() : '';
      if (userId && text) {
        memory.setLongTermForUser(userId, 'critical', text, null, false);
      }
    }

    return { shortTermMessages };
  } catch (err) {
    console.error('Memory manager POE error:', err.message);
    return null;
  }
}
