import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..');
export async function prepareFrenchCatalog(out){
 const folder=join(root,'data','fr-tariffs'),target=join(out,'data','fr-tariffs');
 const manifest=JSON.parse(await readFile(join(folder,'manifest.json'),'utf8'));
 await mkdir(target,{recursive:true});
 for(const name of ['manifest.json','README.md'])await writeFile(join(target,name),await readFile(join(folder,name)));
 const results=await Promise.all(manifest.sources.map(async source=>{
  try{
   let bytes;
   try{bytes=await readFile(join(folder,source.file))}catch(e){if(e.code!=='ENOENT')throw e;
    const response=await fetch(source.url,{signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error('HTTP '+response.status);
    bytes=Buffer.from(await response.arrayBuffer());
   }
   const digest=createHash('sha256').update(bytes).digest('hex');
   if(bytes.length!==source.bytes||digest!==source.sha256)throw Error('Snapshot differs from supplied original. Upload the exact CSV to data/fr-tariffs.');
   await writeFile(join(target,source.file),bytes);
   console.log(source.id+': '+source.rows+' source rows; SHA-256 verified');
   return true;
  }catch(e){console.warn('French catalogue '+source.id+' unavailable: '+e.message);return false}
 }));
 return results.every(Boolean);
}
