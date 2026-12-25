import i18n from 'i18next';
import type { SessionMessageEntry, SessionMeta } from '@renderer/store/useSessionStore';
import { isAvatarInteraction } from '../../../preload/avatar-interaction';

function label(target: unknown, fallback: string): string {
  return isAvatarInteraction(target) ? i18n.t(`history:interaction.${target}`) : fallback;
}

export function messageLabel(message: SessionMessageEntry): string {
  return label(message.interaction, message.content);
}

export function sessionTitle(meta: SessionMeta): string {
  return label(meta.titleInteraction, meta.title);
}

export function sessionPreview(meta: SessionMeta): string {
  return label(meta.lastInteraction, meta.lastMessage);
}
