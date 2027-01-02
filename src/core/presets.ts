// Fournisseurs et routeurs connus, déjà remplis : il ne reste que la clé à coller.
// Adresses et noms de modèles relevés le 31 décembre 2026 ; ils restent modifiables dans les réglages.
import type { Provider } from './providers'

export type Preset = { group: string } & Pick<Provider, 'label' | 'url' | 'agent' | 'models' | 'chat' | 'comfy'>
const R = 'Routeurs : un compte, beaucoup de modèles', M = 'Éditeurs de modèles', H = 'Hébergeurs', L = 'Sur cet ordinateur'
const p = (group: string, label: string, url: string, models: Preset['models'] = [], chat: string[] = []): Preset => ({ group, label, url, agent: true, models, chat })
export const PRESETS: Preset[] = [
  p(R, 'OpenRouter', 'https://openrouter.ai/api/v1', [
    { name: 'bytedance-seed/seedream-4.5', kind: 'image' },
    { name: 'google/veo-3.1-fast', kind: 'video', durations: [4, 6, 8], aspects: ['16:9', '9:16'] },
    { name: 'google/gemini-2.5-flash-tts', kind: 'voice', voices: ['Zephyr', 'Puck', 'Charon'] },
    { name: 'google/lyria-4', kind: 'music', usd: 0.1 },
    { name: 'google/lyria-3-clip-preview', kind: 'music', usd: 0.04 },
  ]),
  p(R, 'Vercel AI Gateway', 'https://ai-gateway.vercel.sh/v1'),
  p(R, 'Requesty', 'https://router.requesty.ai/v1'),
  p(R, 'Hugging Face', 'https://router.huggingface.co/v1'),
  p(M, 'OpenAI', 'https://api.openai.com/v1'),
  // La compatibilité OpenAI d'Anthropic ne documente pas la liste des modèles : elle est écrite ici.
  p(M, 'Anthropic', 'https://api.anthropic.com/v1', [], ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5']),
  p(M, 'Google (format OpenAI)', 'https://generativelanguage.googleapis.com/v1beta/openai'),
  p(M, 'Mistral', 'https://api.mistral.ai/v1'),
  p(M, 'xAI', 'https://api.x.ai/v1'),
  p(M, 'DeepSeek', 'https://api.deepseek.com/v1'),
  p(M, 'Moonshot (Kimi)', 'https://api.moonshot.ai/v1'),
  p(M, 'Alibaba (Qwen)', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'),
  p(M, 'Z.ai (GLM)', 'https://api.z.ai/api/paas/v4'),
  p(M, 'MiniMax', 'https://api.minimax.io/v1'),
  p(H, 'Groq', 'https://api.groq.com/openai/v1'),
  p(H, 'Together', 'https://api.together.ai/v1'),
  p(H, 'Fireworks', 'https://api.fireworks.ai/inference/v1'),
  p(H, 'Cerebras', 'https://api.cerebras.ai/v1'),
  p(H, 'DeepInfra', 'https://api.deepinfra.com/v1/openai'),
  p(H, 'SambaNova', 'https://api.sambanova.ai/v1'),
  p(H, 'NVIDIA', 'https://integrate.api.nvidia.com/v1'),
  { group: L, label: 'ComfyUI', url: 'http://127.0.0.1:8188', comfy: true, agent: false, models: [], chat: [] },
  p(L, 'vLLM', 'http://127.0.0.1:8000/v1'),
  p(L, 'LiteLLM', 'http://127.0.0.1:4000/v1'),
]
