import { getStore } from '@netlify/blobs';
import { createPdfHandler } from '../functions/_lib/private-dm-pdf.mjs';

const env = name => process.env[name];
export default request => createPdfHandler({
    supabaseUrl: (env('SUPABASE_URL') || env('VITE_SUPABASE_URL') || 'https://hzapaorxqboevxnumxkv.supabase.co').replace(/\/+$/, ''),
    // The Authorization header always carries the authenticated user's token.
    apiKey: env('SUPABASE_ANON_KEY') || env('VITE_SUPABASE_ANON_KEY') || env('SUPABASE_SERVICE_ROLE_KEY') || env('SUPABASE_SERVICE_KEY'),
    allowedHosts: new Set(['balanceneurosciencefitness.com', 'www.balanceneurosciencefitness.com', 'plantbased-balance.org', 'www.plantbased-balance.org']),
    getStore: () => getStore({ name: 'private-dm-pdfs-v1', consistency: 'strong', region: 'ap-southeast-2' })
})(request);

export const config = { path: '/api/private-dm-pdf' };
