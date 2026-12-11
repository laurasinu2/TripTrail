const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const folder=process.argv[2]||'dist/data/fr-tariffs',manifest=JSON.parse(fs.readFileSync('data/fr-tariffs/manifest.json','utf8'));
const src=fs.readFileSync('fr-tariffs.js','utf8'),h=new Function(src+';return {frParseTariffs,frParseStations,frCatalogLookup,FR_TARIFF_SOURCES}')();
for(const source of manifest.sources){
 const bytes=fs.readFileSync(path.join(folder,source.file));assert.equal(bytes.length,source.bytes);assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),source.sha256);
 if(source.id==='stations'){const stations=h.frParseStations(bytes.toString('utf8'));assert.equal(stations.length,source.rows);}
 else{const table=h.frParseTariffs(bytes.toString('utf8'),h.FR_TARIFF_SOURCES.find(s=>s.id===source.id));assert.equal(table.rowCount,source.rows);const test=source.id==='AREA'?['AIGUEBELETTE','AIX NORD',3.5]:['ALLAINES','AMBERIEU',58.2];assert.equal(h.frCatalogLookup([table],test[0],test[1],1,'2026-12-20').price,test[2]);}
 console.log(source.id+' original snapshot verified: '+source.rows+' rows');
}
