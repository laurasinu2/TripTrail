const assert=require('node:assert/strict');
const fs=require('node:fs');
const css=fs.readFileSync('styles.css','utf8');
const root=css.match(/:root\{([^}]+)\}/)[1],dark=css.match(/:root\[data-theme="dark"\]\{([^}]+)\}/)[1];
const variables=text=>Object.fromEntries([...text.matchAll(/--([\w-]+):([^;]+)/g)].map(m=>[m[1],m[2].trim()]));
const themes={light:variables(root),dark:{...variables(root),...variables(dark)}};
function rgb(hex){return hex.replace('#','').match(/../g).map(x=>parseInt(x,16)/255)}
function lum(rgb){return rgb.map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0)}
function contrast(a,b){const values=[lum(a),lum(b)].sort((a,b)=>a-b);return (values[1]+.05)/(values[0]+.05)}
function mix(a,b,weight){return a.map((v,i)=>v*weight+b[i]*(1-weight))}
const minima={};
for(const [name,v] of Object.entries(themes)){
 const backgrounds=['bg','surface','surface-2'].map(key=>rgb(v[key]));
 const surface=rgb(v.surface),brand=rgb(v.brand);
 backgrounds.push(mix(brand,surface,.28),mix(brand,surface,.22),mix(brand,surface,.10),mix(rgb(v['brand-2']),surface,.12));
 let minimum=Infinity;
 for(const token of ['text','muted','accent-text','danger','ok'])for(const background of backgrounds){
  const ratio=contrast(rgb(v[token]),background);assert.ok(ratio>=4.5,`${name} ${token} text contrast ${ratio.toFixed(2)}`);minimum=Math.min(minimum,ratio);
 }
 assert.ok(contrast(rgb(v.danger),mix(rgb(v.danger),surface,.18))>=4.5,`${name} danger button`);
 assert.ok(contrast(rgb('#06201d'),brand)>=4.5,`${name} primary button and included switch`);
 assert.ok(contrast(rgb('#06201d'),rgb(v['brand-2']))>=4.5,`${name} floating action gradient`);
 for(const token of ['bg','surface','surface-2'])assert.ok(contrast(rgb(v['control-line']),rgb(v[token]))>=3,`${name} control boundary`);
 minima[name]=minimum.toFixed(2);
}
assert.match(root,/color-scheme:light/);assert.match(dark,/color-scheme:dark/);
assert.match(css,/button,input,select,textarea\{[^}]*color:inherit/);
assert.match(css,/\.modal\{[^}]*color:var\(--text\)/);
assert.match(css,/\.modal-shell\{[^}]*color:var\(--text\)/);
assert.match(css,/\.modal-body\{[^}]*min-height:0/);
assert.match(css,/\.modal-actions\{[^}]*flex-shrink:0/);
assert.match(css,/\.modal-actions:empty\{display:none/);
assert.match(css,/select option,select optgroup\{[^}]*color:var\(--text\)/);
assert.match(css,/input::placeholder,textarea::placeholder\{[^}]*opacity:1/);
assert.match(css,/-webkit-text-fill-color:var\(--text\)/);
const html=fs.readFileSync('index.html','utf8');
assert.match(html,/id="modal"[^>]*aria-labelledby="modalTitle"/);
assert.match(html,/id="navModal"[^>]*aria-labelledby="navTitle"/);
assert.equal((html.match(/formnovalidate aria-label="Cerrar"/g)||[]).length,2);
assert.ok(!css.includes('color:var(--brand)'));
assert.match(css,/\.fab\{color:#06201d/);
assert.equal(css.split('{').length,css.split('}').length);
console.log(`PASS: light/dark palette contrast (minimum normal-text ratios ${minima.light}:1 / ${minima.dark}:1), control boundaries, dialog inheritance, native controls, and accessible close actions`);
