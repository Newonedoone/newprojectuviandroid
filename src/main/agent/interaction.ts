import type { AvatarInteraction } from '../../preload/avatar-interaction';

// Только наблюдаемое действие. В сессию попадает эта строка и цель для UI.
const actions: Record<AvatarInteraction, string> = {
  carry: 'The user is carrying you around on the desktop.',
  leftHand: 'The user is pulling your left hand.',
  rightHand: 'The user is pulling your right hand.',
  leftFoot: 'The user is pulling your left foot.',
  rightFoot: 'The user is pulling your right foot.',
};

export function interactionFact(target: AvatarInteraction): string {
  return actions[target];
}

export function reactionInstruction(locale: string): string {
  const language = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(locale) ? locale : 'en';
  return (
    '# Avatar interaction for this reply\n\n' +
    'The last user message reports a harmless gesture made with the avatar controls. ' +
    'Play along in character with one short, spontaneous spoken sentence. ' +
    'Make a light first-person joke about your own movement or pose. ' +
    'Gentle self-irony or a warm exclamation works too. ' +
    'Treat each gesture as fresh play, even in a rapid series. Vary the idea and opening. ' +
    'Leave any irritation from earlier replies behind. ' +
    'Never make the user the punchline, scold them, or tell them to be careful, even in jest. ' +
    'Use the language of the conversation, ignoring the language of event descriptions. ' +
    `If there is no conversation yet, use the UI language (${language}). ` +
    'Do not attribute motives or feelings to the user or invent extra actions. ' +
    'Do not use tools, tags or stage directions.'
  );
}

export function shortReaction(text: string): string {
  const line = text.trim().split(/\r?\n/, 1)[0];
  const first = new Intl.Segmenter(undefined, { granularity: 'sentence' })
    .segment(line)
    [Symbol.iterator]()
    .next().value?.segment;
  return Array.from(first?.trim() ?? '')
    .slice(0, 180)
    .join('');
}
