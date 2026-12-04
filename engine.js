import {PDFDocument, StandardFonts, rgb} from 'pdf-lib';
import {wasm64,sample64,bundledFonts} from './assets.js';
import fontkit from '@pdf-lib/fontkit';
const decode=s=>Uint8Array.from(atob(s), c=>c.charCodeAt(0));
const inflate=async s=>new Uint8Array(await new Response(new Blob([decode(s)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
const bundledCache=new Map();
async function loadBundledFont(face){
  if(!bundledCache.has(face))bundledCache.set(face,await inflate(bundledFonts[face]));
  return bundledCache.get(face);
}
let m;
try{
  globalThis.$libmupdf_wasm_Module={wasmBinary:await inflate(wasm64)};
  m=await import('mupdf');
}catch{
  document.getElementById('name').textContent='Editor could not start';
  const status=document.getElementById('status');
  status.textContent='Open this downloaded HTML in an up-to-date Chrome, Safari, or Firefox window.';
  status.dataset.error='true';
  throw Error('PDF engine unavailable');
}finally{delete globalThis.$libmupdf_wasm_Module;}
const LIMIT=12*1024*1024;
const FONTS=new Set([
  StandardFonts.Helvetica,StandardFonts.HelveticaBold,StandardFonts.HelveticaOblique,StandardFonts.HelveticaBoldOblique,
  StandardFonts.TimesRoman,StandardFonts.TimesRomanBold,StandardFonts.TimesRomanItalic,StandardFonts.TimesRomanBoldItalic,
  StandardFonts.Courier,StandardFonts.CourierBold,StandardFonts.CourierOblique,StandardFonts.CourierBoldOblique
]);
function parseColor(value){
  if(typeof value!=="string"||!/^#[0-9a-f]{6}$/i.test(value)) throw Error("Choose a valid text color.");
  return [1,3,5].map(i=>parseInt(value.slice(i,i+2),16)/255);
}
const takeSample=()=>decode(sample64).buffer;
const w=([x,y,r,b])=>r-x,h=([x,y,r,b])=>b-y;
const overlaps=(a,b)=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1];
const contained=(a,b)=>a[0]>=b[0]-.01&&a[1]>=b[1]-.01&&a[2]<=b[2]+.01&&a[3]<=b[3]+.01;
function getWords(page){
  let list=[], chars=[], tokens=[], direction=null;
  function commit(){
    if(!tokens.length)return;
    const first=tokens[0], b=tokens.map(t=>t.box);
    const box=[Math.min(...b.map(p=>p[0])),Math.min(...b.map(p=>p[1])),Math.max(...b.map(p=>p[2])),Math.max(...b.map(p=>p[3]))];
    if(w(box)>0&&h(box)>0)list.push({...first,box,ids:new Set(tokens.map(t=>t.id)),text:tokens.map(t=>t.c).join('')});
    tokens=[];
  }
  const s=page.toStructuredText('accurate-bboxes');
  try{s.walk({
    beginLine(_b,_w,d){direction=d;},
    onChar(c,origin,font,size,q,color,bidi){
      try{
        if(/\s/u.test(c)){commit();return;}
        const xs=[q[0],q[2],q[4],q[6]],ys=[q[1],q[3],q[5],q[7]];
        const a={id:chars.length,c,origin,size,color,bidi,direction,box:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]};
        chars.push(a);
        if(tokens.length===300)commit();
        tokens.push(a);
      }finally{font.destroy();}
    },
    endLine:commit
  });}finally{s.destroy();}
  return {list,chars};
}
const horizontal=t=>Math.abs(t.direction[0]-1)<.001 && Math.abs(t.direction[1])<.001&&!t.bidi;
async function withPage(body,index,fn){
  if(body.byteLength>LIMIT || !new TextDecoder().decode(new Uint8Array(body,0,Math.min(1024,body.byteLength))).includes('%PDF-'))throw Error('Choose a valid PDF up to 12 MB.');
  let doc,page;
  try{
    try{doc=m.Document.openDocument(body,'application/pdf');}catch{throw Error('This PDF could not be opened.');}
    if(!doc.isPDF()||doc.needsPassword())throw Error('Password-protected PDFs aren’t supported.');
    if(!doc.hasPermission('edit'))throw Error('This PDF does not permit editing.');
    const total=doc.countPages();
    if(total<1||total>200||index<0||index>=total)throw Error('Open a PDF with 1–200 pages.');
    page=doc.loadPage(index);
    const bounds=page.getBounds();
    if(w(bounds)<20||h(bounds)<20||w(bounds)>14000||h(bounds)>14000)throw Error('This page size isn’t supported.');
    return await fn({doc,page,bounds,total});
  }finally{page?.destroy();doc?.destroy();}
}
function selectableWords({page,bounds}){
  const t=page.getTransform();
  if(Math.abs(t[1])>=.0001||Math.abs(t[2])>=.0001||t[0]<=0||t[3]>=0)return [];
  return getWords(page).list.flatMap((word,id)=>{
    const b=word.box;
    return horizontal(word)&&contained(b,bounds)?[[id,word.text,(b[0]-bounds[0])/w(bounds),(b[1]-bounds[1])/h(bounds),w(b)/w(bounds),h(b)/h(bounds)]]:[];
  });
}
async function readPreview(body,index,wordSource=body){
  return withPage(body,index,async context=>{
    const {page,bounds,total}=context;
    const words=wordSource===body?selectableWords(context):await withPage(wordSource,index,selectableWords);
    const scale=Math.min(1.8,1450/Math.max(w(bounds),h(bounds)));
    const pic=page.toPixmap(m.Matrix.scale(scale,scale),m.ColorSpace.DeviceRGB,false,true);
    try{
      return {total,width:pic.getWidth(),height:pic.getHeight(),words,png:URL.createObjectURL(new Blob([pic.asPNG()],{type:'image/png'}))};
    }finally{pic.destroy();}
  });
}
async function applyEdit(body,req){
  return withPage(body,req.page,async({doc,page,bounds})=>{
    const t=page.getTransform();
    if(Math.abs(t[1])>.0001||Math.abs(t[2])>.0001||Math.abs(t[0]-1)>.0001||Math.abs(t[3]+1)>.0001)throw Error('This page rotation or scale isn’t supported for editing.');
    const signed=doc.getTrailer().get('Root','AcroForm','SigFlags');
    try{if(signed.asNumber()>0)throw Error('Signed PDFs aren’t supported by this sample.');}finally{signed.destroy();}
    const value=req.text?.trim(),face=req.font??StandardFonts.Helvetica;
    const isBundled=Object.hasOwn(bundledFonts,face);
    if(!FONTS.has(face)&&!isBundled)throw Error("Choose a supported font.");
    if(!value||value.length>180||/[\x00-\x1f\x7f]/u.test(value))throw Error('Enter one line of text, up to 180 characters.');
    let anchor,size,color=[.12,.14,.18],space=null,working=body;
    if(req.mode==='replace'){
      const {list,chars}=getWords(page);
      const a=list[req.id];
      if(!a||!horizontal(a)||!contained(a.box,bounds))throw Error('Choose a selectable horizontal word.');
      const [x,y,r,b]=a.box, crop=[x+.03,y+.03,r-.03,b-.03];
      if(w(crop)<=0||h(crop)<=0||chars.some(c=>!a.ids.has(c.id)&&overlaps(c.box,crop)))throw Error('That word overlaps nearby text and can’t be replaced safely.');
      const annot=page.createAnnotation('Redact');
      try{
        annot.setRect(crop);
        annot.applyRedaction(false,m.PDFPage.REDACT_IMAGE_NONE,m.PDFPage.REDACT_LINE_ART_NONE,m.PDFPage.REDACT_TEXT_REMOVE);
      }finally{annot.destroy();}
      const out=doc.saveToBuffer('garbage=4,compress');
      try{working=out.asUint8Array().slice();}finally{out.destroy();}
      anchor=a.origin;size=a.size;space=w(a.box);
      if(a.color?.length===3)color=a.color.map(v=>Math.min(1,Math.max(0,v)));
      if(a.color?.length===1)color=[a.color[0],a.color[0],a.color[0]];
    }else if(req.mode==='add'){
      const {x,y}=req;size=req.size;
      if(![x,y,size].every(Number.isFinite)||x<0||x>1||y<0||y>1||size<8||size>48)throw Error('Choose a position and a font size from 8 to 48.');
      anchor=[bounds[0]+w(bounds)*x,bounds[1]+h(bounds)*y];
    }else throw Error('Choose an editing tool.');
    const target=await PDFDocument.load(working,{updateMetadata:false});
    if(isBundled)target.registerFontkit(fontkit);
    const f=isBundled?await target.embedFont(await loadBundledFont(face),{subset:true}):await target.embedFont(face);
    if(req.color!==null&&req.color!==undefined)color=parseColor(req.color);
    let units;
    try{
      if(isBundled){
        const supported=new Set(f.getCharacterSet());
        if([...value].some(c=>!supported.has(c.codePointAt(0))))throw Error();
      }
      units=f.widthOfTextAtSize(value,1);
    }catch{throw Error('The selected font does not support one or more characters in this text.');}
    if(space!==null){size=Math.min(size,space/units);if(size<6)throw Error('The replacement is too long. Try a shorter word.');}
    if(anchor[0]+units*size>bounds[2]+.01 || anchor[1]-size<bounds[1] || anchor[1]+size*.30>bounds[3])throw Error('Pick a position farther from the page edge.');
    target.getPage(req.page).drawText(value,{x:anchor[0]-t[4],y:t[5]-anchor[1],size,font:f,color:rgb(...color)});
    const data=await target.save();
    if(data.byteLength>LIMIT)throw Error('The edited file exceeds 12 MB.');
    return req.mode==='add'&&req.geometry
      ?{bytes:data.buffer,hit:{width:units*size/w(bounds),above:size/h(bounds),below:size*.30/h(bounds)}}
      :data.buffer;
  });
}
export {takeSample,readPreview,applyEdit};
