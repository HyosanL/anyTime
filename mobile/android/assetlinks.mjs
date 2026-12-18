// Print only. Review and merge with any existing website associations.
import assert from 'node:assert/strict';
const fp=(process.argv[2]||'').trim().toUpperCase();
assert.match(fp,/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/,'Provide the Play app signing certificate SHA-256, not the upload key');
assert.ok(!/^(?:00:){31}00$/.test(fp),'Missing real fingerprint');
console.log(JSON.stringify([{relation:['delegate_permission/common.handle_all_urls'],
  target:{namespace:'android_app',package_name:'app.rokafa.anytime',sha256_cert_fingerprints:[fp]}}],null,2));
