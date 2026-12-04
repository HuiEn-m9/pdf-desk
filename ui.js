import {takeSample,readPreview,applyEdit} from './engine.js';
const el=id=>document.getElementById(id);
let bytes=null, filename="", page=0, total=0, history=[], mode="replace", busy=false, modified=false, isSample=false;
const TIPS_KEY="pdf-desk.tips.v1";
let tipsPreference=null;
try {tipsPreference=localStorage.getItem(TIPS_KEY);} catch {}
function renderTips(){
  el("tips").hidden=tipsPreference==="hide";
  el("showTips").hidden=tipsPreference!=="hide";
}
function chooseTips(value){
  tipsPreference=value;
  try {localStorage.setItem(TIPS_KEY,value);} catch {}
  renderTips();
}
el("closeTips").onclick=()=>{chooseTips("hide");el("showTips").focus();};
el("showTips").onclick=()=>{chooseTips("show");el("closeTips").focus();};
el("textColor").addEventListener("input",()=>{
  el("colorCode").textContent=el("textColor").value.toUpperCase();
  if(mode==="replace")el("keepColor").checked=false;
});
el("textColor").addEventListener("change",()=>{
  el("colorCode").textContent=el("textColor").value.toUpperCase();
  if(mode==="replace")el("keepColor").checked=false;
});
const report=(m,err=false)=>{el("status").textContent=m;el("status").dataset.error=err;};
function controls(){
  for(const id of ["open","demo","text","add","replace","size","font","textColor","keepColor"]) el(id).disabled=busy;
  el("save").disabled=el("send").disabled=busy||!bytes;
  el("undo").disabled=busy||!history.length;
  el("prev").disabled=busy||page===0;
  el("next").disabled=busy||page+1>=total;
  el("sheet").inert=busy;
}
async function run(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){report(e.message||"Couldn’t complete that action.",true);}finally{busy=false;controls();}}
const loadPreview=readPreview;
function draw(view,index){
  total=view.total;page=index;
  el("preview").width=view.width;el("preview").height=view.height;
  const oldURL=el("preview").src; el("preview").src=view.png; if(oldURL.startsWith("blob:")) URL.revokeObjectURL(oldURL);
  el("sheet").hidden=false;el("blank").hidden=true;
  el("count").textContent="Page "+(page+1)+" of "+total;
  el("words").replaceChildren();
  for(const [id,word,x,y,w,h] of view.words){
    const b=document.createElement("button"); b.className="word";b.title="Replace "+word;
    b.setAttribute("aria-label","Replace "+word);
    Object.assign(b.style,{left:x*100+"%",top:y*100+"%",width:w*100+"%",height:h*100+"%"});
    b.addEventListener("click",()=>edit({mode:"replace",id}));
    el("words").append(b);
  }
  setMode(mode,view.words.length);
}
function setMode(kind,n=el("words").children.length){
  mode=kind;el("sheet").dataset.mode=mode;el("sizeRow").hidden=mode!=="add";
  el("keepColorRow").hidden=mode!=="replace";
  el("words").style.pointerEvents=mode==="add"?"none":"auto";el("words").inert=mode==="add";
  for(const id of ["add","replace"])el(id).setAttribute("aria-pressed",String(id===mode));
  el("instruction").textContent=mode==="add"?"Type your text, then click where its baseline should start.":bytes&&!n?"No selectable horizontal text on this page. Try Add text.":"Type your replacement, then click the existing word.";
}
async function open(data,name,sample=false){
  const view=await loadPreview(data,0);
  bytes=data;filename=name;isSample=sample;history=[];modified=false;el("name").textContent=name;el("text").value="";
  draw(view,0);report("PDF opened. No files were uploaded to an external service.");
}
const openDemo=()=>run(()=>open(takeSample(),"Project brief.pdf",true));
el("demo").onclick=openDemo;
el("open").onclick=()=>el("file").click();
el("file").onchange=()=>{
  const f=el("file").files[0];el("file").value="";
  if(!f)return;
  if(f.size>12*1024*1024){report("Choose a PDF up to 12 MB.",true);return;}
  run(async()=>open(await f.arrayBuffer(),f.name));
};
for(const id of ["replace","add"])el(id).onclick=()=>setMode(id);
el("sheet").addEventListener("click",ev=>{
  if(mode!=="add"||busy)return;
  const r=el("sheet").getBoundingClientRect();
  edit({mode:"add",x:(ev.clientX-r.left)/r.width,y:(ev.clientY-r.top)/r.height,size:Number(el("size").value)});
});
const edit=command=>run(async()=>{
  const value=el("text").value.trim();
  if(!value){el("text").disabled=false;el("text").focus();throw Error("Enter the new text first.");}
  const color=command.mode==="replace"&&el("keepColor").checked?null:el("textColor").value;
  const edited=await applyEdit(bytes,{page,...command,text:value,font:el("font").value,color}),view=await loadPreview(edited,page);
  history.push({bytes,page,modified});if(history.length>5)history.shift();
  bytes=edited;modified=true;draw(view,page);el("text").value="";
  if(isSample && tipsPreference===null) chooseTips("hide");
  report(command.mode==="add"?"Text added. Save PDF to download a copy.":"Word replaced. Save PDF to download a copy.");
});
el("undo").onclick=()=>run(async()=>{
  const state=history.at(-1),view=await loadPreview(state.bytes,state.page);
  history.pop();bytes=state.bytes;modified=state.modified;draw(view,state.page);report("Last edit undone.");
});
for(const [id,dir] of [["prev",-1],["next",1]])el(id).onclick=()=>run(async()=>{
  const dest=page+dir;draw(await loadPreview(bytes,dest),dest);report("Page "+(dest+1)+" opened.");
});
const file=()=>new File([bytes],(filename.replace(/\.pdf$/i,"")||"document")+(modified?"-edited":"")+".pdf",{type:"application/pdf"});
function download(data){
  const url=URL.createObjectURL(data),a=document.createElement("a");a.href=url;a.download=data.name;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
el("save").onclick=()=>{download(file());report("PDF downloaded. Your original file is unchanged.");};
el("send").onclick=async()=>{
  const f=file(),payload={files:[f]};
  try{
    if(navigator.canShare?.(payload)){
      await navigator.share(payload);report("PDF handed to your chosen app.");return;
    }
  }catch(e){if(e.name==="AbortError"){report("Share canceled.");return;}}
  download(f);report("File sharing isn’t available here. Attach the downloaded PDF in your email or messaging app.");
};
renderTips();
controls();
openDemo();
