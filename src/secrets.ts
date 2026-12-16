import * as vscode from "vscode";

export interface SecretKeySpec {
  envVar: string;
  label: string;
  providerId: string;
  placeholder: string;
}

export const SECRET_KEY_SPECS: SecretKeySpec[] = [
  { envVar: "OPENROUTER_API_KEY", label: "OpenRouter API Key", providerId: "openrouter", placeholder: "sk-or-v1-..." },
  { envVar: "GEMINI_API_KEY", label: "Google Gemini API Key", providerId: "gemini", placeholder: "AIza..." },
  { envVar: "ANTHROPIC_API_KEY", label: "Anthropic Claude API Key", providerId: "anthropic", placeholder: "sk-ant-..." },
  { envVar: "OPENAI_API_KEY", label: "OpenAI API Key", providerId: "openai", placeholder: "sk-..." },
  { envVar: "CUSTOM_API_KEY", label: "OpenAI-Compatible API Key", providerId: "custom", placeholder: "Bearer key (optional)" },
  { envVar: "LMSTUDIO_API_KEY", label: "LM Studio API Key (Optional)", providerId: "lmstudio", placeholder: "lm-studio (usually blank)" },
];

const STORAGE_KEY = "fondpeace.apiKeys.v1";
const LEGACY_STORAGE_KEY = "hellogemini.apiKeys.v1";

function maskSecret(val: string): string {
  const s = val.trim();
  if (!s) return "";
  if (s.length <= 8) return "***";
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export class SecretManager {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  async getAllKeys(): Promise<Record<string, string>> {
    try {
      const raw = (await this.secrets.get(STORAGE_KEY)) || (await this.secrets.get(LEGACY_STORAGE_KEY));
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "string" && v.trim()) {
            clean[k] = v.trim();
          }
        }
        return clean;
      }
    } catch {
      // Ignore corrupt secret payload and treat as empty
    }
    return {};
  }

  async setKey(envVar: string, value: string): Promise<void> {
    const keys = await this.getAllKeys();
    const trimmed = value.trim();
    if (trimmed) {
      keys[envVar] = trimmed;
    } else {
      delete keys[envVar];
    }
    await this.secrets.store(STORAGE_KEY, JSON.stringify(keys));
  }

  async deleteKey(envVar: string): Promise<void> {
    const keys = await this.getAllKeys();
    delete keys[envVar];
    await this.secrets.store(STORAGE_KEY, JSON.stringify(keys));
  }

  async clearAllKeys(): Promise<void> {
    await this.secrets.delete(STORAGE_KEY);
    await this.secrets.delete(LEGACY_STORAGE_KEY);
  }

  getEndpointEnv(): Record<string, string> {
    const cfg = vscode.workspace.getConfiguration("fondpeace");
    return {
      OPENROUTER_API_BASE: String(cfg.get<string>("openrouterBaseUrl") || "https://openrouter.ai/api/v1").trim(),
      LMSTUDIO_HOST: String(cfg.get<string>("lmstudioBaseUrl") || "http://localhost:1234").trim(),
      OLLAMA_HOST: String(cfg.get<string>("ollamaBaseUrl") || "http://localhost:11434").trim(),
      CUSTOM_API_BASE: String(cfg.get<string>("customBaseUrl") || "").trim(),
      CUSTOM_MODEL: String(cfg.get<string>("customModel") || "").trim(),
    };
  }

  async buildRuntimeEnv(): Promise<{ env: Record<string, string>; unset: string[] }> {
    const saved = await this.getAllKeys();
    const endpoints = this.getEndpointEnv();
    const env: Record<string, string> = {};
    const unset: string[] = [];

    for (const spec of SECRET_KEY_SPECS) {
      if (saved[spec.envVar]) {
        env[spec.envVar] = saved[spec.envVar];
      } else {
        unset.push(spec.envVar);
      }
    }
    for (const [k, v] of Object.entries(endpoints)) {
      if (v) {
        env[k] = v;
      } else {
        unset.push(k);
      }
    }
    return { env, unset };
  }

  async getKeyStatusForUi(): Promise<Array<{ envVar: string; label: string; providerId: string; set: boolean; masked: string }>> {
    const saved = await this.getAllKeys();
    return SECRET_KEY_SPECS.map((spec) => {
      const val = saved[spec.envVar] || "";
      return {
        envVar: spec.envVar,
        label: spec.label,
        providerId: spec.providerId,
        set: Boolean(val),
        masked: val ? "Saved" : "",
      };
    });
  }

  async promptAndSetKey(): Promise<boolean> {
    const status = await this.getKeyStatusForUi();
    const pick = await vscode.window.showQuickPick(
      status.map((s) => ({
        label: s.label,
        description: s.set ? `Saved (${s.masked})` : "Not set",
        envVar: s.envVar,
        placeholder: SECRET_KEY_SPECS.find((x) => x.envVar === s.envVar)?.placeholder || "",
      })),
      { placeHolder: "Select provider API key to save in Studio SecretStorage" }
    );
    if (!pick) return false;

    const entered = await vscode.window.showInputBox({
      prompt: `Enter ${pick.label} (stored in SecretStorage; leave blank to keep or use Clear to remove)`,
      placeHolder: pick.placeholder,
      password: true,
      ignoreFocusOut: true,
    });
    if (entered === undefined) return false;
    if (!entered.trim()) {
      const action = await vscode.window.showQuickPick(["Remove existing key", "Cancel"], {
        placeHolder: `Blank value entered for ${pick.label}`,
      });
      if (action === "Remove existing key") {
        await this.deleteKey(pick.envVar);
        return true;
      }
      return false;
    }
    await this.setKey(pick.envVar, entered);
    return true;
  }
}
