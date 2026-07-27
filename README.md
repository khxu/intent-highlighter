# Intent Highlighter

A Chromium extension that replaces exact-text Ctrl+F searches with
**intent-based search**. Describe what you are looking for and the extension
highlights matching passages, even when they use different words.

Intent Highlighter supports two model providers:

- [apfel](https://github.com/Arthur-Ficial/apfel) for on-device inference with
  Apple's Foundation Models framework.
- [GitHub Copilot](https://github.com/github/copilot-sdk) through a local
  companion server, with model selection based on the models available to your
  Copilot account.

## Requirements

- Chrome, Brave, or another Chromium-based browser.
- One configured model provider:
  - **apfel:** macOS 26+, Apple Silicon, and Apple Intelligence enabled.
  - **GitHub Copilot:** Node.js 20.19+ or 22.12+ and a GitHub Copilot
    subscription (including an eligible free tier).

## Install the extension

1. Clone or download this repository.
2. Open `chrome://extensions/`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository folder.
5. Optionally configure the shortcut at `chrome://extensions/shortcuts`.

The default provider is apfel. Click the extension icon to change providers or
select a Copilot model.

## Configure apfel

Install and start apfel:

```bash
brew tap Arthur-Ficial/tap
brew install Arthur-Ficial/tap/apfel
apfel --serve --allowed-origins "chrome-extension://<your-extension-id>"
```

Copy `<your-extension-id>` from the extension card at
`chrome://extensions/`. apfel exposes its OpenAI-compatible API at
`http://localhost:11434`.

## Configure GitHub Copilot

Install the companion server dependency and authenticate the bundled Copilot
CLI:

```bash
npm install
npx copilot auth login
npm run copilot-server
```

Keep the server running while using the extension. It listens only on
`127.0.0.1:3030`.

Then click the extension icon:

1. Choose **GitHub Copilot** under **Model provider**.
2. Wait for the server to return the models available to your account.
3. Choose a model and click **Open Intent Search**.

You can also authenticate with the environment variables supported by Copilot
CLI, including `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, or `GITHUB_TOKEN`, before
starting the server.

### Companion server logging

The companion server prints each request and response with a request ID,
timestamp, HTTP status, and duration. Request and response bodies are included
by default, so intent queries and page-text chunks will be visible in the
terminal.

To keep request metadata while hiding bodies:

```bash
INTENT_HIGHLIGHTER_LOG_BODIES=0 npm run copilot-server
```

## Usage

1. Start the server for the selected provider.
2. Open a webpage.
3. Press **Command+Shift+F** on macOS or **Ctrl+Shift+F** on Windows/Linux,
   or click **Open Intent Search** in the extension popup.
4. Enter an intent such as *"pricing information"* or *"known limitations"*.
5. Press **Enter**. Matching passages appear as each page section finishes.
6. Use the up/down controls to navigate matches and **Escape** to close.

## How it works

The content script extracts visible page text, excluding scripts, styles,
hidden content, form fields, and the extension UI. The service worker splits
the text into overlapping chunks of about 2,500 characters and sends them
sequentially to the selected provider.

For Copilot, the extension talks only to the local companion server. The server
uses `@github/copilot-sdk` in `empty` mode, creates a short-lived session for
the selected model, exposes no tools, rejects every permission request, and
returns the model response to the extension. The server also discovers models
at runtime instead of hard-coding a model list.

## Privacy

Provider selection changes where page text is processed:

- **apfel:** the search query and visible page text stay on the device.
- **GitHub Copilot:** the local companion server sends the search query and
  visible page-text chunks to the selected Copilot model. Requests count
  toward the authenticated account's Copilot usage.

The extension does not read cookies, credentials, or form values. The Copilot
server accepts requests only from Chromium extension origins (or local
non-browser clients), limits request sizes, binds to loopback, and does not
expose Copilot tools to the model.

## Development

Run the companion server tests:

```bash
npm test
```

Project layout:

```text
intent-highlighter/
├── manifest.json
├── background.js
├── content.js
├── content.css
├── popup.html
├── popup.css
├── popup.js
├── server/
│   ├── copilot-backend.js
│   └── copilot-server.js
└── test/
    └── copilot-server.test.js
```

## Limitations

- apfel requires macOS 26+, Apple Silicon, and Apple Intelligence enabled.
- Long pages require one model request per chunk and can consume significant
  Copilot usage when GitHub Copilot is selected.
- Dynamic page layouts and text split across DOM nodes can reduce highlighting
  accuracy.
- The companion server is intended for local, single-user use. It is not a
  remotely deployable multi-user API.

## Updating the Extension

After pulling new changes or editing files locally:

1. Open `chrome://extensions/`.
2. Find **Intent Highlighter** and click the **⟳** (reload) button on its card.
3. Reload any open tabs where you want to use the updated extension.

> **Tip:** The popup and background service worker pick up changes on reload.
> Content scripts, however, are only re-injected when a page is refreshed — so
> always reload the target tab after updating.

## License

MIT
