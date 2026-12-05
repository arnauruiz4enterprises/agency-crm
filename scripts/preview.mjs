import { writeFileSync } from 'node:fs';

const ref = 'wppsmecqsjiqflkuydcx';
const preview = process.env.VERCEL_ENV === 'preview' &&
  process.env.VERCEL_GIT_COMMIT_REF === 'feature/funneling-v2';
const key = process.env.LB_STAGING_PUBLISHABLE_KEY || '';
if (preview && !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) {
  throw new Error('Configura LB_STAGING_PUBLISHABLE_KEY para esta rama de Preview.');
}

if (preview) {
  writeFileSync('config.js', [
    'window.LB_FUNNEL_STAGING=true;',
    'window.LB_FUNNEL_DEMO=false;',
    'window.LB_ENGINE_V2=true;',
    'window.AGENCY_NAME="Eleve · STAGING";',
    'window.SB_URL="https://' + ref + '.supabase.co";',
    'window.SB_KEY=' + JSON.stringify(key) + ';',
  ].join('\n'));
}
