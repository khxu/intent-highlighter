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
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'INTENT_SEARCH') {
    searchWithIntent(message.query, message.pageText)
      .then((matches) => sendResponse({ matches }))
      .catch((err) => sendResponse({ error: err.message }));
    return true; // Keep the message channel open for the async response
  }
});

/**
 * Calls the apfel OpenAI-compatible API to identify text passages that match
 * the user's search intent. apfel wraps Apple's on-device FoundationModels
 * framework so all inference runs locally — no data leaves the machine.
 *
 * @param {string} query - The user's intent/search phrase
 * @param {string} pageText - Extracted visible text from the current page
 * @returns {Promise<string[]>} Array of verbatim text phrases to highlight
 */
async function searchWithIntent(query, pageText) {
  // Trim to stay within the model's 4096-token context window
  const truncated = pageText.substring(0, 2500);

  const systemPrompt =
    'You are a precise text analysis assistant. When given a search intent and ' +
    'webpage text, you identify verbatim text passages from the webpage that match ' +
    'the intent. You always respond with valid JSON only, no markdown, no explanation.';

  const userPrompt =
    `Find text in the following webpage content that matches this search intent: "${query}"\n\n` +
    `Webpage content:\n${truncated}\n\n` +
    'Return a JSON object with a "matches" array containing 1–5 short, exact verbatim ' +
    'phrases (5–80 characters each) from the content above that best match the intent. ' +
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

  // Extract the JSON object, handling potential markdown code-fence wrapping
  const jsonMatch = content.match(/\{[\s\S]*?\}/);
  if (!jsonMatch) {
    throw new Error('LLM returned an unexpected format — no JSON object found');
  }

  const parsed = JSON.parse(jsonMatch[0]);
  return Array.isArray(parsed.matches)
    ? parsed.matches.filter((m) => typeof m === 'string' && m.length > 0)
    : [];
}
