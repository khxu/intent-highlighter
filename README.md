# Intent Highlighter

A browser extension that replaces Ctrl+F text search with **intent-based
search** — highlight page content based on what you're *looking for*, not
exact keyword matches.

Powered by [apfel](https://github.com/Arthur-Ficial/apfel), which wraps
Apple's on-device FoundationModels framework so all inference runs locally on
your Mac — no API keys, no cloud, no subscriptions.

## Demo

Type *"pricing information"* and the extension highlights relevant passages
about prices, costs, and plans — even if those exact words don't appear on the
page.

## Requirements

- **macOS 26+** with Apple Silicon and [Apple Intelligence
  enabled](https://support.apple.com/en-us/121115)
- **apfel** installed and running locally (see below)
- Chrome, Brave, or any Chromium-based browser

## Setup

### 1 — Install and start apfel

```bash
brew tap Arthur-Ficial/tap
brew install Arthur-Ficial/tap/apfel

# Start the local LLM server (keep this running while using the extension)
apfel --serve
```

apfel runs an OpenAI-compatible server at `http://localhost:11434` using
Apple's on-device foundation model.

### 2 — Load the extension in Chrome

1. Clone or download this repository.
2. Open Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the repository folder.
5. The ✦ Intent Highlighter icon appears in your toolbar.

## Usage

1. Make sure `apfel --serve` is running in a terminal.
2. Open any webpage.
3. Press **⌘⇧F** (Mac) or **Ctrl+Shift+F** (Windows/Linux) to open the
   intent search overlay.
4. Type what you're looking for, e.g. *"contact information"*,
   *"installation steps"*, *"known limitations"*.
5. Press **Enter** — matching passages are highlighted in yellow.
6. Press **Escape** (or click ✕) to close and clear highlights.

You can also click the extension icon in the toolbar and press **Open Intent
Search**.

## How It Works

1. When you trigger a search the extension extracts the visible text content
   of the current page (up to 3,000 characters).
2. The query and page text are sent to the local apfel server on
   `localhost:11434`.
3. Apple's on-device LLM identifies verbatim phrases that semantically match
   your intent and returns them as JSON.
4. The extension highlights those phrases directly in the page DOM.

All inference runs **100 % on-device** — your browsing data never leaves your
machine.

## Privacy

- No data is sent to any cloud service.
- The apfel server runs only on `localhost:11434`.
- Only visible page text is processed; cookies, credentials, and form data
  are never read.

## Limitations

- Requires macOS 26+ with Apple Silicon and Apple Intelligence enabled.
- Page text is currently capped at ~3,000 characters to fit within the LLM's
  4,096-token context window; very long pages are truncated.
- The extension is in early development; complex or heavily JavaScript-driven
  layouts may affect text extraction accuracy.

## Project Structure

```
intent-highlighter/
├── manifest.json   # Extension manifest (Manifest V3)
├── background.js   # Service worker: command handling & apfel API calls
├── content.js      # Content script: overlay UI & DOM highlighting
├── content.css     # Styles for the search overlay and highlight marks
├── popup.html      # Toolbar popup
├── popup.css       # Popup styles
├── popup.js        # Popup script
└── icons/          # Extension icons (16 × 16, 48 × 48, 128 × 128)
```

## License

MIT