import { handleHedgeAction } from '../../../lib/handlers.mjs';
export const onRequest = ({ request, env }) => handleHedgeAction(request, env);
