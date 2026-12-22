import {mkdir,cp,readdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {prepareFrenchCatalog} from './prepare-fr-tariffs.mjs';
const root=resolve(import.meta.dirname,'..'),out=resolve(process.argv[2]||join(root,'dist'));
if(out===root)throw new Error('Choose a separate output directory.');
await mkdir(out,{recursive:true});if((await readdir(out)).length)throw new Error('Output directory must be empty.');
const files=['index.html','styles.css','manifest.webmanifest','sw.js','icon.svg','supabase-config.js','app.js','accounts.js','route-suggestions.js','trip-cars.js','expense-bills.js','expense-pdf.js','routing-options.js','fr-tariffs.js','fr-pdf-tariffs.js','fr-stations-map.js','europe-tolls.js','leg-choices.js','packing-items.js','itinerary-times.js','day-planner.js','route-plans.js','proposal-routing.js','route-layout.js','map-pois.js','assets'];
for(const file of files)await cp(join(root,file),join(out,file),{recursive:true});
const complete=await prepareFrenchCatalog(out);if(!complete)console.warn('French catalog incomplete; app retains manual import fallback.');
await writeFile(join(out,'.nojekyll'),'');console.log('Packaged public frontend only: '+out);


