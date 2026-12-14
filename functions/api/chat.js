import { handleChat } from '../../lib/chat.mjs';
export const onRequest = ({ request, env }) => handleChat(request, env);
