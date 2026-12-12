// Vercel function: /api/translate. Logic lives in lib/api.js, shared with server.js.
import { handle, callerIp } from '../lib/api.js';

export const GET = request => handle('translate', request, callerIp(request));
export const POST = GET;
