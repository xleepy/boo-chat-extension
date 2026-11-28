import { startTwitchChat } from '@/pages/twitch-chat';

void startTwitchChat().catch((error) => console.warn('Boo Chat Extension:', error));
