import type { ProviderKind } from '../types';
import type { ProviderFormProps } from './shared';
import { OpenAICompatibleForm } from './OpenAICompatibleForm';
import { OpenRouterForm } from './OpenRouterForm';
import { LocalForm } from './LocalForm';
import { ElevenLabsForm } from './ElevenLabsForm';
import { GroqForm } from './GroqForm';
import { OllamaCloudForm } from './OllamaCloudForm';
import { OpenCodeForm } from './OpenCodeForm';
import { OllamaLmStudioForm } from './OllamaLmStudioForm';
import { MistralForm } from './MistralForm';
import { DeepSeekForm } from './DeepSeekForm';
import { ZaiForm } from './ZaiForm';
import { CerebrasForm } from './CerebrasForm';
import { NvidiaForm } from './NvidiaForm';
import { TogetherForm } from './TogetherForm';
import { FireworksForm } from './FireworksForm';
import { MoonshotForm } from './MoonshotForm';
import { MiniMaxForm } from './MiniMaxForm';
import { DeepgramForm } from './DeepgramForm';
import { XaiForm } from './XaiForm';
import { OpenAIForm } from './OpenAIForm';
import { GeminiForm } from './GeminiForm';
import { AlibabaForm } from './AlibabaForm';
import { FishAudioForm } from './FishAudioForm';

// Для каждого kind регистрируем отдельную форму, даже если API провайдеров
// похожи. Тогда изменение авторизации затрагивает только нужный провайдер.

export const PROVIDER_FORMS: Record<ProviderKind, (props: ProviderFormProps) => React.JSX.Element> =
  {
    'openai-compatible': OpenAICompatibleForm,
    openrouter: OpenRouterForm,
    local: LocalForm,
    elevenlabs: ElevenLabsForm,
    groq: GroqForm,
    'ollama-cloud': OllamaCloudForm,
    opencode: OpenCodeForm,
    'ollama-lmstudio': OllamaLmStudioForm,
    mistral: MistralForm,
    deepseek: DeepSeekForm,
    zai: ZaiForm,
    cerebras: CerebrasForm,
    nvidia: NvidiaForm,
    together: TogetherForm,
    fireworks: FireworksForm,
    moonshot: MoonshotForm,
    minimax: MiniMaxForm,
    deepgram: DeepgramForm,
    xai: XaiForm,
    openai: OpenAIForm,
    gemini: GeminiForm,
    alibaba: AlibabaForm,
    fishaudio: FishAudioForm,
  };
