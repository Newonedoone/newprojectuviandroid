import { Autocomplete, Checkbox, Group, Select, Text, TextInput } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { ModuleId, TTSFormat } from '../types';
import {
  voiceAutocompleteData,
  voiceLabels,
  type ExtraValues,
  type VoiceSuggestionsData,
} from './shared';

// Доп-поля, зависящие от МОДУЛЯ (а не от kind): язык для STT, голос+формат для
// TTS, capability-флаги для LLM. Вынесено в общий компонент, чтобы каждая форма
// провайдера не дублировала эти поля (их набор одинаков для всех kind внутри модуля).
// Набор форматов TTS параметризуем (formatOptions): Groq поддерживает только wav —
// его форма передаёт единственный вариант, селект фактически фиксируется.
// Поле Voice: с voiceSuggestions — Autocomplete (группы
// Suggested/All voices; в значении живёт voice_id, имена рисует renderOption —
// у ElevenLabs id непрозрачные), без них — обычный инпут, как раньше.

interface Props {
  module: ModuleId;
  values: ExtraValues;
  onChange: (next: ExtraValues) => void;
  disabled?: boolean;
  /** TTS: допустимые форматы (дефолт pcm/mp3; Groq передаёт единственный wav). */
  formatOptions?: { value: TTSFormat; label: string }[];
  /** TTS: подсказки голосов — поле Voice становится Autocomplete. */
  voiceSuggestions?: VoiceSuggestionsData;
  /** TTS: идёт загрузка живого списка голосов (лоадер в поле Voice). */
  voicesLoading?: boolean;
  /** TTS: kind-специфичное описание поля Voice (под инпутом). */
  voiceDescription?: string;
}

function ModuleExtraFields({
  module,
  values,
  onChange,
  disabled,
  formatOptions,
  voiceSuggestions,
  voicesLoading,
  voiceDescription,
}: Props): React.JSX.Element | null {
  const { t } = useTranslation('modules');

  // Дефолтные форматы TTS (все kind, кроме тех, кто ограничивает сам — напр.
  // Groq): считаются в теле компонента из-за переведённых подписей.
  const effectiveFormatOptions: { value: TTSFormat; label: string }[] = formatOptions ?? [
    { value: 'pcm', label: t('form.formats.pcm') },
    { value: 'mp3', label: t('form.formats.mp3') },
  ];

  if (module === 'stt') {
    return (
      <TextInput
        label={t('form.extras.languageLabel')}
        description={t('form.extras.languageHint')}
        placeholder={t('form.extras.languagePlaceholder')}
        value={values.language}
        onChange={(e) => onChange({ ...values, language: e.currentTarget.value })}
        disabled={disabled}
      />
    );
  }

  if (module === 'tts') {
    const labels = voiceLabels(voiceSuggestions);
    return (
      <>
        {voiceSuggestions ? (
          <Autocomplete
            label={t('form.extras.voiceLabel')}
            description={voiceDescription}
            placeholder={t('form.extras.voicePlaceholder')}
            required
            value={values.voice}
            onChange={(value) => onChange({ ...values, voice: value })}
            data={voiceAutocompleteData(voiceSuggestions)}
            // Имя слева + приглушённый id, прижатый к правому краю опции
            // (flex:1 растягивает Group на всю ширину, id не сжимается);
            // значение (и хранимое поле) — id.
            renderOption={({ option }) =>
              labels[option.value] ? (
                <Group gap={8} wrap="nowrap" justify="space-between" flex={1}>
                  <Text size="sm">{labels[option.value]}</Text>
                  <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                    {option.value}
                  </Text>
                </Group>
              ) : (
                option.value
              )
            }
            clearable
            maxDropdownHeight={280}
            loading={voicesLoading}
            disabled={disabled}
          />
        ) : (
          <TextInput
            label={t('form.extras.voiceLabel')}
            description={voiceDescription}
            placeholder={t('form.extras.voicePlaceholder')}
            required
            value={values.voice}
            onChange={(e) => onChange({ ...values, voice: e.currentTarget.value })}
            disabled={disabled}
          />
        )}
        <Select
          label={t('form.extras.formatLabel')}
          description={t('form.extras.formatHint')}
          data={effectiveFormatOptions}
          value={values.format}
          onChange={(value) => {
            // Принимаем только значение из переданных вариантов (защита типа).
            const next = effectiveFormatOptions.find((o) => o.value === value);
            if (next) onChange({ ...values, format: next.value });
          }}
          allowDeselect={false}
          disabled={disabled || effectiveFormatOptions.length === 1}
        />
      </>
    );
  }

  if (module === 'llm') {
    return (
      <>
        <Checkbox
          label={t('form.extras.toolsLabel')}
          description={t('form.extras.toolsHint')}
          checked={values.supportsTools}
          onChange={(e) => onChange({ ...values, supportsTools: e.currentTarget.checked })}
          disabled={disabled}
        />
        <Checkbox
          label={t('form.extras.visionLabel')}
          description={t('form.extras.visionHint')}
          checked={values.supportsVision}
          onChange={(e) => onChange({ ...values, supportsVision: e.currentTarget.checked })}
          disabled={disabled}
        />
      </>
    );
  }

  return null;
}

export { ModuleExtraFields };
