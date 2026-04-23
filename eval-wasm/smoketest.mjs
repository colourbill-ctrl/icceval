import createIccEvalModule from './build/icceval.mjs';
import { readFileSync }    from 'node:fs';

const profilePath = process.argv[2];
const intent      = Number(process.argv[3] ?? 1);
const gran        = Number(process.argv[4] ?? 0);
const useMpe      = process.argv[5] === '1';

if (!profilePath) {
  console.error('Usage: node smoketest.mjs <profile.icc> [intent=1] [gran=0] [useMpe=0|1]');
  process.exit(1);
}

const bytes = new Uint8Array(readFileSync(profilePath));
console.log('Loaded profile:', profilePath, '(' + bytes.length + ' bytes)');
console.log('Params:', { intent, gran, useMpe });

const mod = await createIccEvalModule();

try {
  const t0 = performance.now();
  const jsonStr = mod.roundTripProfile(bytes, intent, gran, useMpe);
  const ms = performance.now() - t0;
  const r = JSON.parse(jsonStr);

  console.log(`\nEvaluation took ${ms.toFixed(0)} ms`);
  console.log('Profile ID :', r.profile.profileId || '(none)');
  console.log('Library    :', r.libraryVersion);
  console.log('Gamut      :', r.gamut);
  console.log('Intent     :', r.params.intent);

  console.log('\nRound Trip 1');
  console.log('  min/mean/max ΔE:',
    r.roundTrip1.minDE.toFixed(2),
    r.roundTrip1.meanDE.toFixed(2),
    r.roundTrip1.maxDE.toFixed(2));
  console.log('  max Lab:', r.roundTrip1.maxLab.map((v) => v.toFixed(2)).join(', '));

  console.log('\nRound Trip 2');
  console.log('  min/mean/max ΔE:',
    r.roundTrip2.minDE.toFixed(2),
    r.roundTrip2.meanDE.toFixed(2),
    r.roundTrip2.maxDE.toFixed(2));

  if (r.prmg.total > 0) {
    console.log('\nPRMG (total ' + r.prmg.total + ')');
    for (const k of ['de1','de2','de3','de5','de10']) {
      const pct = (r.prmg[k] / r.prmg.total * 100).toFixed(1);
      console.log(`  ${k.padEnd(4)} : ${String(r.prmg[k]).padStart(6)}  ${pct}%`);
    }
  }
} catch (e) {
  const msg = mod.getExceptionMessage ? mod.getExceptionMessage(e) : String(e);
  console.error('FAILED:', msg);
  process.exit(1);
}
