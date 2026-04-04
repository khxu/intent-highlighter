// Popup script for Intent Highlighter

document.getElementById('open-search-btn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_SEARCH' });
    window.close();
  }
});
