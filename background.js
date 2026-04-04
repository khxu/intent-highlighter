// Background service worker for Intent Highlighter

// Handle keyboard commands from the browser
chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'toggle-intent-search') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_SEARCH' });
    }
  }
});

// Handle messages from the content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'INTENT_SEARCH') {
    const tabId = sender.tab?.id;
    searchWithIntent(message.query, message.pageText, tabId)
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ error: err.message }));
    return true; // Keep the message channel open for the async response
  }
});

const CHUNK_SIZE = 2500;
const CHUNK_OVERLAP = 200;

/**
 * Splits page text into overlapping chunks and runs intent search on each,
 * so long documents aren't silently truncated. Returns matches plus coverage
 * metadata so the UI can tell the user how much of the page was analyzed.
 */
async function searchWithIntent(query, pageText, tabId) {
  const totalChars = pageText.length;

  const chunks = [];
  for (let i = 0; i < pageText.length; i += CHUNK_SIZE - CHUNK_OVERLAP) {
    chunks.push(pageText.substring(i, i + CHUNK_SIZE));
  }

  const allMatches = [];

  for (let i = 0; i < chunks.length; i++) {
    // Notify content script that we're starting this chunk
    if (tabId) {
      chrome.tabs.sendMessage(tabId, {
        type: 'SEARCH_PROGRESS',
        current: i + 1,
        total: chunks.length,
      }).catch(() => {});
    }

    const matches = await searchChunk(query, chunks[i]);

    // Send newly-discovered matches so the content script can highlight
    // them immediately rather than waiting for all chunks to finish
    const newMatches = matches.filter((m) => !allMatches.includes(m));
    if (newMatches.length > 0 && tabId) {
      chrome.tabs.sendMessage(tabId, {
        type: 'SEARCH_CHUNK_MATCHES',
        matches: newMatches,
        current: i + 1,
        total: chunks.length,
      }).catch(() => {});
    }

    allMatches.push(...matches);
  }

  const unique = [...new Set(allMatches)];

  return {
    matches: unique,
    coverage: {
      totalChars,
      analyzedChars: Math.min(totalChars, chunks.length > 0
        ? (chunks.length - 1) * (CHUNK_SIZE - CHUNK_OVERLAP) + chunks[chunks.length - 1].length
        : 0),
      chunks: chunks.length,
    },
  };
}

/**
 * Runs a single intent search against one chunk of page text via apfel.
 */
async function searchChunk(query, chunkText) {
  const systemPrompt =
    'You are a precise text analysis assistant. When given a search intent and ' +
    'webpage text, you identify verbatim text passages from the webpage that match ' +
    'the intent. You always respond with valid JSON only, no markdown, no explanation.';

  const userPrompt =
    `Find text in the following webpage content that matches this search intent: "${query}"\n\n` +
    `Webpage content:\n${chunkText}\n\n` +
    'Return a JSON object with a "matches" array containing 1–5 exact verbatim ' +
    'phrases from the content above that best match the intent. ' +
    'Each phrase must appear exactly as written in the content.\n\n' +
    'Respond with ONLY this JSON format:\n{"matches": ["exact phrase 1", "exact phrase 2"]}';

  const response = await fetch('http://localhost:11434/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'apple-foundationmodel',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 500,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`apfel server responded with ${response.status}${body ? ': ' + body : ''}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content?.trim() ?? '';

  const jsonMatch = content.match(/\{[\s\S]*?\}/);
  if (!jsonMatch) return [];

  try {
    const parsed = JSON.parse(jsonMatch[0]);
    return Array.isArray(parsed.matches)
      ? parsed.matches.filter((m) => typeof m === 'string' && m.length > 0)
      : [];
  } catch {
    return [];
  }
}
