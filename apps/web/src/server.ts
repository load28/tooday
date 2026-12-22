import { createStartHandler, defaultStreamHandler, defineHandlerCallback } from '@tanstack/react-start/server';
import { createServerEntry } from '@tanstack/react-start/server-entry';
import { logRouteFailure } from '@/app/route-failure-log';

const streamHandler = defineHandlerCallback((context) => {
  logRouteFailure(context.router.state.matches);
  return defaultStreamHandler(context);
});

export default createServerEntry({ fetch: createStartHandler(streamHandler) });
