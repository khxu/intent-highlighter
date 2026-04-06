// Content script for Intent Highlighter

const HIGHLIGHT_CLASS = 'intent-hl-mark';
const OVERLAY_ID = 'intent-highlighter-overlay';

let isSearching = false;
let currentHighlightIndex = -1;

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
        <button id="intent-hl-prev" aria-label="Previous match" disabled>▲</button>
        <button id="intent-hl-next" aria-label="Next match" disabled>▼</button>
        <button id="intent-hl-close" aria-label="Close intent search">&times;</button>
      </div>
      <div id="intent-hl-progress-bar"><div id="intent-hl-progress-fill"></div></div>
      <div id="intent-hl-coverage" aria-live="polite"></div>
      <div id="intent-hl-hint">Press Enter to search · ▲▼ navigate · Esc to close</div>
    </div>
  `;

  document.body.appendChild(overlay);

  const input = document.getElementById('intent-hl-input');
  input.focus();
  input.addEventListener('keydown', handleInputKeydown);
  document.getElementById('intent-hl-close').addEventListener('click', closeOverlay);
  document.getElementById('intent-hl-prev').addEventListener('click', () => navigateHighlight(-1));
  document.getElementById('intent-hl-next').addEventListener('click', () => navigateHighlight(1));

  // Click outside the panel to dismiss
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) closeOverlay();
  });
}

function closeOverlay() {
  document.getElementById(OVERLAY_ID)?.remove();
  clearHighlights();
  isSearching = false;
  currentHighlightIndex = -1;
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

function setCoverage(text) {
  const el = document.getElementById('intent-hl-coverage');
  if (!el) return;
  el.textContent = text;
}

function enableNavButtons(enabled) {
  const prev = document.getElementById('intent-hl-prev');
  const next = document.getElementById('intent-hl-next');
  if (prev) prev.disabled = !enabled;
  if (next) next.disabled = !enabled;
}

function setProgress(current, total) {
  const bar = document.getElementById('intent-hl-progress-bar');
  const fill = document.getElementById('intent-hl-progress-fill');
  if (!bar || !fill) return;
  if (total <= 1) {
    bar.style.display = 'none';
    return;
  }
  bar.style.display = 'block';
  fill.style.width = `${Math.round((current / total) * 100)}%`;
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
  currentHighlightIndex = -1;
  setCoverage('');
  setProgress(0, 0);
  setStatus('Thinking…', 'loading');

  const pageText = extractPageText();

  try {
    // The background worker sends SEARCH_PROGRESS and SEARCH_CHUNK_MATCHES
    // messages during processing — handled in the message listener below.
    // This awaits the final aggregated response.
    const response = await chrome.runtime.sendMessage({
      type: 'INTENT_SEARCH',
      query,
      pageText,
    });

    // Hide progress bar now that we're done
    setProgress(0, 0);

    if (response.error) {
      setStatus('⚠ ' + response.error, 'error');
      return;
    }

    if (response.coverage) {
      const cov = response.coverage;
      const pct = cov.totalChars > 0
        ? Math.round((cov.analyzedChars / cov.totalChars) * 100)
        : 0;
      const label = pct < 100
        ? `Analyzed ${cov.analyzedChars.toLocaleString()} of ${cov.totalChars.toLocaleString()} chars (${pct}%)`
        : `Analyzed full page (${cov.totalChars.toLocaleString()} chars)`;
      setCoverage(label);
    }

    // Final highlight pass — applyHighlights skips already-highlighted
    // phrases, so this just catches anything the incremental pass missed
    const matches = response.matches ?? [];
    const { highlighted, failed } = applyHighlights(matches);
    const totalMarks = document.querySelectorAll(`.${HIGHLIGHT_CLASS}`).length;

    if (totalMarks === 0) {
      setStatus('No matches found', 'empty');
    } else {
      let statusText = `${totalMarks} match${totalMarks !== 1 ? 'es' : ''}`;
      if (failed > 0) {
        statusText += ` (${failed} couldn't be highlighted)`;
      }
      setStatus(statusText, 'success');
      enableNavButtons(true);
      if (currentHighlightIndex < 0) navigateHighlight(1);
    }
  } catch {
    setProgress(0, 0);
    setStatus(
      `⚠ Cannot connect to apfel. Run: apfel --serve --allowed-origins "chrome-extension://${chrome.runtime.id}"`,
      'error',
    );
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
 * The background service worker handles chunking for long pages.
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
  return parts.join(' ').replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------------------
// Highlighting
// ---------------------------------------------------------------------------

function clearHighlights() {
  hideRationaleTooltip();
  document.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  });
}

function applyHighlights(matches) {
  let highlighted = 0;
  let failed = 0;
  for (const match of matches) {
    const text = typeof match === 'string' ? match : match.text;
    const rationale = typeof match === 'string' ? '' : (match.rationale || '');
    if (typeof text === 'string' && text.trim().length >= 3) {
      const result = highlightPhrase(document.body, text.trim(), rationale);
      highlighted += result.highlighted;
      failed += result.failed;
    }
  }
  return { highlighted, failed };
}

/**
 * Finds all occurrences of `phrase` (case-insensitive) inside `root` text
 * nodes and wraps each in a <mark> element.
 */
function highlightPhrase(root, phrase, rationale) {
  const phraseLower = phrase.toLowerCase().replace(/\s+/g, ' ');
  if (!phraseLower) return { highlighted: 0, failed: 0 };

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

  let highlighted = 0;
  let failed = 0;
  for (const textNode of textNodes) {
    const result = highlightInNode(textNode, phraseLower, rationale);
    highlighted += result.highlighted;
    failed += result.failed;
  }
  return { highlighted, failed };
}

/**
 * Highlights all occurrences of `phraseLower` within a single text node,
 * processing positions in reverse order to preserve earlier indices after
 * the DOM is modified by surroundContents().
 */
function highlightInNode(textNode, phraseLower, rationale) {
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

  if (positions.length === 0) return { highlighted: 0, failed: 0 };

  let highlighted = 0;
  let failed = 0;
  for (let i = positions.length - 1; i >= 0; i--) {
    const start = positions[i];
    const end = start + phraseLower.length;
    try {
      const range = document.createRange();
      range.setStart(textNode, start);
      range.setEnd(textNode, end);
      const mark = document.createElement('mark');
      mark.className = HIGHLIGHT_CLASS;
      if (rationale) {
        mark.dataset.rationale = rationale;
        mark.addEventListener('mouseenter', showRationaleTooltip);
        mark.addEventListener('mouseleave', hideRationaleTooltip);
      }
      range.surroundContents(mark);
      highlighted++;
    } catch {
      failed++;
    }
  }

  return { highlighted, failed };
}

// ---------------------------------------------------------------------------
// Rationale tooltip
// ---------------------------------------------------------------------------

const TOOLTIP_ID = 'intent-hl-rationale-tooltip';

function showRationaleTooltip(e) {
  hideRationaleTooltip();
  const mark = e.currentTarget;
  const rationale = mark.dataset.rationale;
  if (!rationale) return;

  const tooltip = document.createElement('div');
  tooltip.id = TOOLTIP_ID;
  tooltip.textContent = rationale;

  document.body.appendChild(tooltip);

  const rect = mark.getBoundingClientRect();
  const tooltipRect = tooltip.getBoundingClientRect();

  let top = rect.bottom + window.scrollY + 6;
  let left = rect.left + window.scrollX + (rect.width / 2) - (tooltipRect.width / 2);

  // Keep within viewport horizontally
  left = Math.max(8, Math.min(left, window.innerWidth - tooltipRect.width - 8 + window.scrollX));

  // If tooltip would go below viewport, show above the highlight
  if (rect.bottom + tooltipRect.height + 6 > window.innerHeight) {
    top = rect.top + window.scrollY - tooltipRect.height - 6;
  }

  tooltip.style.top = `${top}px`;
  tooltip.style.left = `${left}px`;
  tooltip.style.opacity = '1';
}

function hideRationaleTooltip() {
  document.getElementById(TOOLTIP_ID)?.remove();
}

// ---------------------------------------------------------------------------
// Highlight navigation
// ---------------------------------------------------------------------------

function navigateHighlight(direction) {
  const marks = document.querySelectorAll(`.${HIGHLIGHT_CLASS}`);
  if (marks.length === 0) return;

  // Remove active styling from current
  marks.forEach((m) => m.classList.remove('intent-hl-active'));

  currentHighlightIndex += direction;
  if (currentHighlightIndex >= marks.length) currentHighlightIndex = 0;
  if (currentHighlightIndex < 0) currentHighlightIndex = marks.length - 1;

  const target = marks[currentHighlightIndex];
  target.classList.add('intent-hl-active');
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });

  setStatus(
    `${currentHighlightIndex + 1} of ${marks.length}`,
    'success',
  );
}

// ---------------------------------------------------------------------------
// Message listener (from background service worker)
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'TOGGLE_SEARCH') {
    toggleOverlay();
  }

  // Chunk-by-chunk progress from the background worker
  if (message.type === 'SEARCH_PROGRESS') {
    setStatus(`Analyzing section ${message.current} of ${message.total}…`, 'loading');
    setProgress(message.current - 1, message.total);
  }

  // Incremental matches — highlight them as they arrive so the user
  // sees results building up rather than waiting for the full scan
  if (message.type === 'SEARCH_CHUNK_MATCHES') {
    applyHighlights(message.matches);
    const totalMarks = document.querySelectorAll(`.${HIGHLIGHT_CLASS}`).length;
    if (totalMarks > 0) {
      setStatus(
        `${totalMarks} match${totalMarks !== 1 ? 'es' : ''} so far (section ${message.current}/${message.total})…`,
        'loading',
      );
      enableNavButtons(true);
    }
    setProgress(message.current, message.total);
  }
});
