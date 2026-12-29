import { service } from '../edge-functions/lib/level-up-entry.js';
import webPush from '../modern-runtime/vendor/web-push.bundle.cjs';

export const config = { schedule: '*/10 * * * *' };

export default async () => {
  if (process.env.CONTEXT !== 'production' || Date.now() > Date.parse('2027-02-15T00:00:00+10:00')) return;
  const worker = service({get:(key:string)=>process.env[key]});
  try {
    await worker.recover();
  } finally {
    globalThis.__PBB_WEB_PUSH_DEPENDENCY__ = webPush;
    const legacy = await import('../functions/send-dm-notification.js');
    await worker.notifyCoach(legacy.default.handler);
  }
};
