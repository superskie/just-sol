import { handleAnalyze } from '../../lib/handlers.mjs';
export const onRequestGet = ({ request, env }) => handleAnalyze(request, env);
