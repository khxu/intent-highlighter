// Popup script for Intent Highlighter

const apfelCommand =
  `apfel --serve --allowed-origins "chrome-extension://${chrome.runtime.id}"`;

// Populate the footer command with the real extension ID
document.getElementById('footer-cmd').textContent = apfelCommand;

// Check whether the apfel server is reachable
(async () => {
  try {
    await fetch('http://localhost:11434/v1/models', { method: 'GET' });
  } catch {
    const banner = document.getElementById('server-status');
    const cmd = document.getElementById('server-status-cmd');
    cmd.textContent = apfelCommand;
    banner.hidden = false;
  }
})();

document.getElementById('open-search-btn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_SEARCH' });
    window.close();
  }
});
