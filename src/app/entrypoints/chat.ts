import { startTwitchChat } from '@/pages/twitch-chat';

async function start(): Promise<void> {
  try {
    await startTwitchChat();
  } catch (error) {
    console.warn('Boo Chat Extension:', error);
  }
}

void start();
