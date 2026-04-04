// Content script for Intent Highlighter

const HIGHLIGHT_CLASS = 'intent-hl-mark';
const OVERLAY_ID = 'intent-highlighter-overlay';

let isSearching = false;

// ---------------------------------------------------------------------------
// Overlay lifecycle
// ---------------------------------------------------------------------------

function toggleOverlay() {
  if (document.getElementById(OVERLAY_ID)) {
    closeOverlay();
  } else {
    openOverlay();
  }
}

function openOverlay() {
  if (document.getElementById(OVERLAY_ID)) return;

  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Intent search');
  overlay.innerHTML = `
    <div id="intent-hl-panel">
      <div id="intent-hl-header">
        <span id="intent-hl-icon" aria-hidden="true">✦</span>
        <input
          type="text"
          id="intent-hl-input"
          placeholder='Search by intent… e.g. "pricing information"'
          autocomplete="off"
          spellcheck="false"
          aria-label="Intent search query"
        />
        <span id="intent-hl-status" aria-live="polite"></span>
        <button id="intent-hl-close" aria-label="Close intent search">&times;</button>
      </div>
      <div id="intent-hl-hint">Press Enter to search · Esc to close</div>
    </div>
  `;

  document.body.appendChild(overlay);

  const input = document.getElementById('intent-hl-input');
  input.focus();
  input.addEventListener('keydown', handleInputKeydown);
  document.getElementById('intent-hl-close').addEventListener('click', closeOverlay);

  // Click outside the panel to dismiss
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) closeOverlay();
  });
}

function closeOverlay() {
  document.getElementById(OVERLAY_ID)?.remove();
  clearHighlights();
  isSearching = false;
}

// ---------------------------------------------------------------------------
// Status helpers
// ---------------------------------------------------------------------------

function setStatus(text, state = '') {
  const el = document.getElementById('intent-hl-status');
  if (!el) return;
  el.textContent = text;
  el.dataset.state = state;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

function handleInputKeydown(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    const query = e.target.value.trim();
    if (query && !isSearching) performSearch(query);
  } else if (e.key === 'Escape') {
    closeOverlay();
  }
}

async function performSearch(query) {
  isSearching = true;
  clearHighlights();
  setStatus('Thinking…', 'loading');

  const pageText = extractPageText();

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'INTENT_SEARCH',
      query,
      pageText,
    });

    if (response.error) {
      setStatus('⚠ ' + response.error, 'error');
      return;
    }

    const matches = response.matches ?? [];
    if (matches.length === 0) {
      setStatus('No matches found', 'empty');
      return;
    }

    const count = applyHighlights(matches);
    if (count === 0) {
      setStatus('No matches found', 'empty');
    } else {
      setStatus(`${count} match${count !== 1 ? 'es' : ''}`, 'success');
      scrollToFirstHighlight();
    }
  } catch {
    setStatus('⚠ Cannot connect to apfel. Run: apfel --serve', 'error');
  } finally {
    isSearching = false;
  }
}

// ---------------------------------------------------------------------------
// Text extraction
// ---------------------------------------------------------------------------

/**
 * Walks the live DOM and collects visible text content, skipping scripts,
 * styles, hidden elements, and the extension's own overlay.
 * Truncated to 3000 characters to fit within the LLM context window.
 */
function extractPageText() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName.toLowerCase();
      if (['script', 'style', 'noscript', 'textarea'].includes(tag)) {
        return NodeFilter.FILTER_REJECT;
      }
      const style = window.getComputedStyle(parent);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return NodeFilter.FILTER_REJECT;
      }
      if (parent.closest(`#${OVERLAY_ID}`)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const parts = [];
  let node;
  while ((node = walker.nextNode())) {
    const text = node.textContent.trim();
    if (text) parts.push(text);
  }
  return parts.join(' ').replace(/\s+/g, ' ').substring(0, 3000);
}

// ---------------------------------------------------------------------------
// Highlighting
// ---------------------------------------------------------------------------

function clearHighlights() {
  document.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  });
}

function applyHighlights(matches) {
  let total = 0;
  for (const phrase of matches) {
    if (typeof phrase === 'string' && phrase.trim().length >= 3) {
      total += highlightPhrase(document.body, phrase.trim());
    }
  }
  return total;
}

/**
 * Finds all occurrences of `phrase` (case-insensitive) inside `root` text
 * nodes and wraps each in a <mark> element.
 */
function highlightPhrase(root, phrase) {
  const phraseLower = phrase.toLowerCase().replace(/\s+/g, ' ');
  if (!phraseLower) return 0;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName.toLowerCase();
      if (['script', 'style', 'noscript'].includes(tag)) return NodeFilter.FILTER_REJECT;
      if (parent.closest(`#${OVERLAY_ID}`)) return NodeFilter.FILTER_REJECT;
      if (parent.classList.contains(HIGHLIGHT_CLASS)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) textNodes.push(node);

  let count = 0;
  for (const textNode of textNodes) {
    count += highlightInNode(textNode, phraseLower);
  }
  return count;
}

/**
 * Highlights all occurrences of `phraseLower` within a single text node,
 * processing positions in reverse order to preserve earlier indices after
 * the DOM is modified by surroundContents().
 */
function highlightInNode(textNode, phraseLower) {
  const text = textNode.textContent;
  const textLower = text.toLowerCase();

  const positions = [];
  let idx = 0;
  while (true) {
    const found = textLower.indexOf(phraseLower, idx);
    if (found === -1) break;
    positions.push(found);
    idx = found + phraseLower.length;
  }

  if (positions.length === 0) return 0;

  for (let i = positions.length - 1; i >= 0; i--) {
    const start = positions[i];
    const end = start + phraseLower.length;
    try {
      const range = document.createRange();
      range.setStart(textNode, start);
      range.setEnd(textNode, end);
      const mark = document.createElement('mark');
      mark.className = HIGHLIGHT_CLASS;
      range.surroundContents(mark);
    } catch {
      // Skip if the range spans multiple nodes (e.g. already-wrapped text)
    }
  }

  return positions.length;
}

function scrollToFirstHighlight() {
  document.querySelector(`.${HIGHLIGHT_CLASS}`)?.scrollIntoView({
    behavior: 'smooth',
    block: 'center',
  });
}

// ---------------------------------------------------------------------------
// Message listener (from background service worker)
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'TOGGLE_SEARCH') {
    toggleOverlay();
  }
});
