import { service } from '../edge-functions/lib/level-up-entry.js';

export const config = { schedule: '*/10 * * * *' };

export default async () => {
  if (process.env.CONTEXT !== 'production' || Date.now() > Date.parse('2027-02-15T00:00:00+10:00')) return;
  await service({get:(key:string)=>process.env[key]}).recover();
};
