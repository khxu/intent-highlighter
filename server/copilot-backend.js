import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CopilotClient } from '@github/copilot-sdk';

const SYSTEM_PROMPT =
  'You are a precise text analysis assistant. When given a search intent and ' +
  'webpage text, identify verbatim text passages from the webpage that match ' +
  'the intent. Respond with valid JSON only, without markdown or explanation.';

export class CopilotBackend {
  #client;
  #clientPromise;
  #baseDirectory;

  constructor(baseDirectory = join(homedir(), '.intent-highlighter-copilot')) {
    this.#baseDirectory = baseDirectory;
  }

  async #getClient() {
    if (!this.#clientPromise) {
      this.#clientPromise = this.#startClient();
    }

    try {
      return await this.#clientPromise;
    } catch (error) {
      this.#clientPromise = undefined;
      throw error;
    }
  }

  async #startClient() {
    await mkdir(this.#baseDirectory, { recursive: true });
    const client = new CopilotClient({
      mode: 'empty',
      baseDirectory: this.#baseDirectory,
      logLevel: 'error',
    });
    await client.start();
    this.#client = client;
    return client;
  }

  async listModels() {
    const client = await this.#getClient();
    const models = await client.listModels();
    return models.map(({ id, name }) => ({ id, name }));
  }

  async complete({ model, query, pageText }) {
    const client = await this.#getClient();
    const session = await client.createSession({
      model,
      availableTools: [],
      onPermissionRequest: () => ({ kind: 'reject' }),
      systemMessage: {
        mode: 'replace',
        content: SYSTEM_PROMPT,
      },
    });

    try {
      const prompt =
        `Find text in the following webpage content that matches this search intent: "${query}"\n\n` +
        `Webpage content:\n${pageText}\n\n` +
        'Return a JSON object with a "matches" array containing 1-5 objects. ' +
        'Each object has "text" (an exact verbatim phrase from the content above) ' +
        'and "rationale" (one sentence explaining why this text matches the intent). ' +
        'Each "text" value must appear exactly as written in the content.\n\n' +
        'Respond with ONLY this JSON format:\n' +
        '{"matches": [{"text": "exact phrase 1", "rationale": "Why it matches."}, ' +
        '{"text": "exact phrase 2", "rationale": "Why it matches."}]}';
      const response = await session.sendAndWait({ prompt }, 120_000);
      return response?.data.content?.trim() ?? '';
    } finally {
      await session.disconnect();
    }
  }

  async stop() {
    if (!this.#client) return;
    const client = this.#client;
    this.#client = undefined;
    this.#clientPromise = undefined;
    await client.stop();
  }
}
