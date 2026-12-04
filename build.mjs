import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {build} from 'esbuild';
const wasm64=gzipSync(await readFile('node_modules/mupdf/dist/mupdf-wasm.wasm'),{level:9}).toString('base64');
const sample64=(await readFile('sample.pdf')).toString('base64');
const catalog=JSON.parse(await readFile('fonts/manifest.json','utf8'));
const bundled=Object.fromEntries(await Promise.all(catalog.map(async ({label,path})=>[label,gzipSync(await readFile('fonts/'+path),{level:9}).toString('base64')])));
const esc=s=>s.replace(/[&<>"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
const menuFor=group=>catalog.filter(x=>x.group===group).map(x=>'<option value="'+esc(x.label)+'">'+esc(x.label)+'</option>').join('');
const names=[['poppins','Poppins'],['lato','Lato'],['ptserif','PT Serif'],['firamono','Fira Mono'],['pacifico','Pacifico']];
const fontLicenses=(await Promise.all(names.map(async ([dir,label])=>'<h3>'+label+'</h3><pre>'+esc(await readFile('fonts/'+dir+'/OFL.txt','utf8'))+'</pre>'))).join('');
const out=await build({entryPoints:['ui.js'],write:false,bundle:true,minify:true,format:'esm',target:'es2022',platform:'browser',external:['node:fs','module'],plugins:[{name:'embedded-assets',setup(b){b.onResolve({filter:/\.\/assets\.js$/},()=>({path:'assets',namespace:'inlined'}));b.onLoad({filter:/.*/,namespace:'inlined'},()=>({contents:'export const wasm64='+JSON.stringify(wasm64)+', sample64='+JSON.stringify(sample64)+', bundledFonts='+JSON.stringify(bundled)}));}}]});
const js=out.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const design=await readFile("design.css","utf-8");
let html=await readFile('template.html','utf-8');
html=html.replace('/* INLINE_CSS */',()=>design).replace('/* INLINE_JS */',()=>js)
  .replace('<!-- EXTRA_SANS -->',()=>menuFor('Sans serif')).replace('<!-- EXTRA_SERIF -->',()=>menuFor('Serif'))
  .replace('<!-- EXTRA_MONO -->',()=>menuFor('Monospace')).replace('<!-- EXTRA_HAND -->',()=>menuFor('Handwriting'))
  .replace('<!-- FONT_LICENSES -->',()=>fontLicenses);
await mkdir('dist',{recursive:true});await writeFile('dist/index.html',html);
await writeFile('dist/_headers', await readFile('_headers'));
