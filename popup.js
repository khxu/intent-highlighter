// Popup script for Intent Highlighter

const apfelCommand =
  `apfel --serve --allowed-origins "chrome-extension://${chrome.runtime.id}"`;

// Populate the footer command with the real extension ID
document.getElementById('footer-cmd').textContent = apfelCommand;

async function copyCommand(button) {
  const originalLabel = button.textContent;

  try {
    await navigator.clipboard.writeText(apfelCommand);
    button.textContent = 'Copied!';
  } catch {
    const fallbackInput = document.createElement('textarea');
    fallbackInput.value = apfelCommand;
    document.body.appendChild(fallbackInput);
    fallbackInput.select();
    document.execCommand('copy');
    fallbackInput.remove();
    button.textContent = 'Copied!';
  }

  button.disabled = true;
  window.setTimeout(() => {
    button.textContent = originalLabel;
    button.disabled = false;
  }, 1200);
}

document.querySelectorAll('.copy-cmd-btn').forEach((button) => {
  button.addEventListener('click', () => copyCommand(button));
});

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
