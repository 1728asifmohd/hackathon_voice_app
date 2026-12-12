// Vercel function: /api/transcribe. Logic lives in lib/api.js, shared with server.js.
import { handle, callerIp } from '../lib/api.js';

export const GET = request => handle('transcribe', request, callerIp(request));
export const POST = GET;
