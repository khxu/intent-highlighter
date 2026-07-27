// Popup script for Intent Highlighter

const apfelCommand =
  `apfel --serve --allowed-origins "chrome-extension://${chrome.runtime.id}"`;
const copilotCommand = 'npm run copilot-server';

async function copyCommand(button) {
  const originalLabel = button.textContent;
  const command = document.getElementById(button.dataset.target).textContent;

  try {
    await navigator.clipboard.writeText(command);
    button.textContent = 'Copied!';
  } catch {
    const fallbackInput = document.createElement('textarea');
    fallbackInput.value = command;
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

const DEFAULT_SETTINGS = {
  provider: 'apfel',
  copilotModel: '',
};

const providerSelect = document.getElementById('provider-select');
const copilotModelField = document.getElementById('copilot-model-field');
const copilotModelSelect = document.getElementById('copilot-model-select');
const refreshModelsButton = document.getElementById('refresh-models-btn');
const modelStatus = document.getElementById('model-status');
const apfelInstructions = document.getElementById('apfel-instructions');
const copilotInstructions = document.getElementById('copilot-instructions');
const serverStatus = document.getElementById('server-status');
const serverStatusMessage = document.getElementById('server-status-msg');
const serverStatusCommand = document.getElementById('server-status-cmd');

let settings = { ...DEFAULT_SETTINGS };

function showProvider(provider) {
  const isCopilot = provider === 'copilot';
  copilotModelField.hidden = !isCopilot;
  apfelInstructions.hidden = isCopilot;
  copilotInstructions.hidden = !isCopilot;
}

async function checkProviderServer(provider) {
  const isCopilot = provider === 'copilot';
  const endpoint = isCopilot
    ? 'http://127.0.0.1:3030/health'
    : 'http://localhost:11434/v1/models';
  serverStatus.hidden = true;

  try {
    const response = await fetch(endpoint);
    if (!response.ok) throw new Error(`Server responded with ${response.status}`);
  } catch {
    serverStatusMessage.textContent =
      `⚠ Cannot reach ${isCopilot ? 'Copilot companion' : 'apfel'} server. Start it with:`;
    serverStatusCommand.textContent = isCopilot ? copilotCommand : apfelCommand;
    serverStatus.hidden = false;
  }
}

async function loadCopilotModels() {
  copilotModelSelect.disabled = true;
  refreshModelsButton.disabled = true;
  modelStatus.textContent = 'Loading available models…';

  try {
    const response = await fetch('http://127.0.0.1:3030/models');
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || `Server responded with ${response.status}`);
    }
    if (!Array.isArray(data.models) || data.models.length === 0) {
      throw new Error('No models are available for this Copilot account.');
    }

    copilotModelSelect.replaceChildren();
    for (const model of data.models) {
      const option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.name && model.name !== model.id
        ? `${model.name} (${model.id})`
        : model.id;
      copilotModelSelect.appendChild(option);
    }

    const selectedModel = data.models.some((model) => model.id === settings.copilotModel)
      ? settings.copilotModel
      : data.models[0].id;
    copilotModelSelect.value = selectedModel;
    settings.copilotModel = selectedModel;
    await chrome.storage.local.set({ copilotModel: selectedModel });
    copilotModelSelect.disabled = false;
    modelStatus.textContent = `${data.models.length} model${data.models.length === 1 ? '' : 's'} available`;
  } catch (error) {
    copilotModelSelect.replaceChildren();
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Models unavailable';
    copilotModelSelect.appendChild(option);
    modelStatus.textContent = error.message;
  } finally {
    refreshModelsButton.disabled = false;
  }
}

async function initializeSettings() {
  settings = await chrome.storage.local.get(DEFAULT_SETTINGS);
  if (settings.provider !== 'copilot') settings.provider = 'apfel';
  providerSelect.value = settings.provider;
  showProvider(settings.provider);
  document.getElementById('apfel-footer-cmd').textContent = apfelCommand;
  await checkProviderServer(settings.provider);
  if (settings.provider === 'copilot') {
    await loadCopilotModels();
  }
}

providerSelect.addEventListener('change', async () => {
  settings.provider = providerSelect.value;
  await chrome.storage.local.set({ provider: settings.provider });
  showProvider(settings.provider);
  await checkProviderServer(settings.provider);
  if (settings.provider === 'copilot') {
    await loadCopilotModels();
  }
});

copilotModelSelect.addEventListener('change', async () => {
  settings.copilotModel = copilotModelSelect.value;
  await chrome.storage.local.set({ copilotModel: settings.copilotModel });
});

refreshModelsButton.addEventListener('click', loadCopilotModels);

document.getElementById('open-search-btn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_SEARCH' });
    window.close();
  }
});

initializeSettings();
