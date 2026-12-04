import {PDFDocument, EncryptedPDFError, StandardFonts, rgb} from 'pdf-lib';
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
const normalizedFont=name=>name.replace(/^[A-Z]{6}\+/,"").toLowerCase().replace(/[^a-z0-9]/g,"");
function matchingFont(source){
  const name=normalizedFont(source.name);
  const bold=source.bold||/bold|black|heavy|semibold|demi/.test(name);
  const italic=source.italic||/italic|oblique/.test(name);
  const suffix=bold?(italic?3:1):(italic?2:0);
  if(/^lato(?:regular|bold)?$/.test(name)&&!italic)return {face:bold?"Lato Bold":"Lato"};
  if(/^poppins(?:regular|bold)?$/.test(name)&&!italic)return {face:bold?"Poppins Bold":"Poppins"};
  if(/^ptserif(?:web)?(?:regular|italic)?$/.test(name)&&!bold)return {face:italic?"PT Serif Italic":"PT Serif"};
  if(/^firamono(?:regular)?$/.test(name)&&!italic&&!bold)return {face:"Fira Mono"};
  if(/^pacifico(?:regular)?$/.test(name)&&!italic&&!bold)return {face:"Pacifico"};
  const group=source.mono||/^(courier|consolas|menlo|liberationmono|firamo)/.test(name)
    ?["Courier","Courier-Bold","Courier-Oblique","Courier-BoldOblique"]
    :source.serif||/^(times|georgia|garamond|cambria|liberationserif|ptserif)/.test(name)
      ?["Times-Roman","Times-Bold","Times-Italic","Times-BoldItalic"]
      :["Helvetica","Helvetica-Bold","Helvetica-Oblique","Helvetica-BoldOblique"];
  return {face:group[suffix],approximate:!group.some(face=>normalizedFont(face)===name)};
}
function nearbyStyle(words,x,y){
  let nearest=null,distance=Infinity;
  for(const word of words){
    if(!horizontal(word))continue;
    const dx=Math.max(word.box[0]-x,x-word.box[2],0);
    const dy=Math.abs(word.origin[1]-y);
    const score=Math.hypot(dx,dy*2);
    if(score<distance){nearest=word;distance=score;}
  }
  // Avoid borrowing a distant heading or footer for a blank part of the page.
  return nearest&&distance<=Math.max(90,Math.min(nearest.size,32)*4)?nearest:null;
}
const boundedColor=c=>{
  if(c?.length===1)c=[c[0],c[0],c[0]];
  return c?.length===3?c.map(v=>Math.min(1,Math.max(0,v))):null;
};
const hexColor=c=>"#"+c.map(v=>Math.round(v*255).toString(16).padStart(2,"0")).join("");
function parseColor(value){
  if(typeof value!=="string"||!/^#[0-9a-f]{6}$/i.test(value)) throw Error("Choose a valid text color.");
  return [1,3,5].map(i=>parseInt(value.slice(i,i+2),16)/255);
}
const takeSample=()=>decode(sample64).buffer;
const w=([x,y,r,b])=>r-x,h=([x,y,r,b])=>b-y;
const overlaps=(a,b)=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1];
const contained=(a,b)=>a[0]>=b[0]-.01&&a[1]>=b[1]-.01&&a[2]<=b[2]+.01&&a[3]<=b[3]+.01;
function dominantStyle(tokens){
  const counts=new Map();
  for(const token of tokens){
    const key=JSON.stringify([token.style.name,token.style.bold,token.style.italic,token.size,token.color]);
    const entry=counts.get(key);
    if(entry)entry.count++;
    else counts.set(key,{token,count:1});
  }
  return [...counts.values()].reduce((a,b)=>a.count>=b.count?a:b).token;
}
function getWords(page, styles=false){
  let list=[], chars=[], tokens=[], direction=null;
  function commit(){
    if(!tokens.length)return;
    const first=tokens[0], b=tokens.map(t=>t.box);
    const box=[Math.min(...b.map(p=>p[0])),Math.min(...b.map(p=>p[1])),Math.max(...b.map(p=>p[2])),Math.max(...b.map(p=>p[3]))];
    const representative=styles?dominantStyle(tokens):first;
    if(w(box)>0&&h(box)>0)list.push({...first,style:representative.style,size:representative.size,color:representative.color,box,ids:new Set(tokens.map(t=>t.id)),text:tokens.map(t=>t.c).join('')});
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
        if(styles)a.style={name:font.getName(),bold:font.isBold(),italic:font.isItalic(),mono:font.isMono(),serif:font.isSerif()};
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
class ProtectedPdfError extends Error{
  constructor(){
    super("PDF Desk can’t edit this protected PDF. Ask the person who sent it for an unprotected copy, or choose another PDF.");
    this.name="ProtectedPdfError";
  }
}
function protectedPdf(doc){
  if(doc.needsPassword())return true;
  // A PDF can be encrypted even if it opens without a password.
  const trailer=doc.getTrailer();
  try{
    const encryption=trailer.get("Encrypt");
    if(encryption.isNull())return false;
    encryption.destroy();
    return true;
  }finally{trailer.destroy();}
}
async function withPage(body,index,fn){
  if(body.byteLength>LIMIT || !new TextDecoder().decode(new Uint8Array(body,0,Math.min(1024,body.byteLength))).includes('%PDF-'))throw Error('Choose a valid PDF up to 12 MB.');
  let doc,page;
  try{
    try{doc=m.Document.openDocument(body,'application/pdf');}catch{throw Error('This PDF could not be opened.');}
    if(!doc.isPDF())throw Error('Choose a valid PDF.');
    if(protectedPdf(doc)||!doc.hasPermission('edit'))throw new ProtectedPdfError();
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
    const value=req.text?.trim(),auto=req.font==="auto";
    let face=auto?StandardFonts.Helvetica:req.font??StandardFonts.Helvetica;
    let match=null;
    if(!value||value.length>180||/[\x00-\x1f\x7f]/u.test(value))throw Error('Enter one line of text, up to 180 characters.');
    let anchor,size,color=[.12,.14,.18],space=null,working=body;
    if(req.mode==='replace'){
      const {list,chars}=getWords(page,auto);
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
      color=boundedColor(a.color)||color;
      if(auto)match=matchingFont(a.style);
    }else if(req.mode==='add'){
      const {x,y}=req;size=req.size;
      const minSize=req.resolvedStyle?4:8,maxSize=req.resolvedStyle?144:48;
      if(![x,y,size].every(Number.isFinite)||x<0||x>1||y<0||y>1||size<minSize||size>maxSize)throw Error('Choose a valid position and font size.');
      anchor=[bounds[0]+w(bounds)*x,bounds[1]+h(bounds)*y];
      if(auto){
        const nearest=nearbyStyle(getWords(page,true).list,...anchor);
        if(nearest){
          match=matchingFont(nearest.style);
          size=Math.max(4,Math.min(144,nearest.size));
          color=boundedColor(nearest.color)||color;
        }
      }
    }else throw Error('Choose an editing tool.');
    if(match)face=match.face;
    const isBundled=Object.hasOwn(bundledFonts,face);
    if(!FONTS.has(face)&&!isBundled)throw Error("Choose a supported font.");
    let target;
    try{target=await PDFDocument.load(working,{updateMetadata:false});}
    catch(error){if(error instanceof EncryptedPDFError)throw new ProtectedPdfError();throw error;}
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
    if(space!==null){const min=Math.min(size,6);size=Math.min(size,space/units);if(size<min)throw Error('The replacement is too long. Try a shorter word.');}
    if(anchor[0]+units*size>bounds[2]+.01 || anchor[1]-size<bounds[1] || anchor[1]+size*.30>bounds[3])throw Error('Pick a position farther from the page edge.');
    target.getPage(req.page).drawText(value,{x:anchor[0]-t[4],y:t[5]-anchor[1],size,font:f,color:rgb(...color)});
    const data=await target.save();
    if(data.byteLength>LIMIT)throw Error('The edited file exceeds 12 MB.');
    if(!req.geometry)return data.buffer;
    return {bytes:data.buffer,font:face,size,color:hexColor(color),match,
      hit:req.mode==='add'?{width:units*size/w(bounds),above:size/h(bounds),below:size*.30/h(bounds)}:null};
  });
}
export {takeSample,readPreview,applyEdit,ProtectedPdfError};
