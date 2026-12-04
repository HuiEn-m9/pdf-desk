import {takeSample,readPreview,applyEdit,ProtectedPdfError} from './engine.js';
import {listDocuments,getDocument,keepDocument,removeDocument,clearDocuments} from './documents.js';
const el=id=>document.getElementById(id);
let bytes=null, filename="", page=0, total=0, history=[], mode="replace", busy=false, modified=false, isSample=false, historyId=null, wasStored=false, dirty=false, baseBytes=null, savedBytes=null, downloadedBytes=null, notes=[], selectedNote=null;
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
  el("keepColor").checked=false;
});
el("textColor").addEventListener("change",()=>{
  el("colorCode").textContent=el("textColor").value.toUpperCase();
  el("keepColor").checked=false;
});
const report=(m,err=false)=>{
  const target=el(bytes?"status":"homeStatus");
  target.textContent=m;target.dataset.error=err;
};
function clearProtectedWarning(){
  el("protectedWarning").hidden=true;el("protectedMessage").textContent="";
}
function showProtectedWarning(message){
  el("protectedWarning").hidden=false;
  el("protectedMessage").textContent=message+(bytes?" Your current PDF is still open.":"");
  el("protectedWarning").scrollIntoView({block:"nearest"});
}
function screen(editing){
  el("home").hidden=editing;
  for(const id of ["editor","open","save","send"])el(id).hidden=!editing;
}
function leaveDocument(){
  return !dirty||confirm("This PDF has changes not saved in History or downloaded. Leave it anyway?");
}
function backHome(){
  if(!leaveDocument())return;
  const oldURL=el("preview").getAttribute("src");
  if(oldURL?.startsWith("blob:"))URL.revokeObjectURL(oldURL);
  el("preview").removeAttribute("src");
  el("words").replaceChildren();el("addedTextLayer").replaceChildren();
  el("sheet").hidden=true;el("blank").hidden=false;el("name").textContent="";
  bytes=baseBytes=savedBytes=downloadedBytes=null;notes=[];history=[];historyId=selectedNote=null;
  page=total=0;modified=dirty=isSample=wasStored=false;
  screen(false);clearProtectedWarning();controls();report("");el("homeTitle").focus();
}
el("homeButton").onclick=backHome;
function controls(){
  for(const id of ["open","demo","text","add","replace","size","font","textColor","keepColor","showHistory","homeButton","homeOpen","homeSample"]) el(id).disabled=busy;
  el("save").disabled=el("send").disabled=busy||!bytes;
  el("undo").disabled=busy||!history.length;
  el("deleteText").disabled=busy||!selectedNote;
  el("prev").disabled=busy||page===0;
  el("next").disabled=busy||page+1>=total;
  el("sheet").inert=busy;
}
async function run(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){if(e instanceof ProtectedPdfError)showProtectedWarning(e.message);else report(e.message||"Couldn’t complete that action.",true);}finally{busy=false;controls();}}
const loadPreview=(data,index,source=baseBytes)=>readPreview(data,index,source||data);
const historySnapshot=()=>{history.push({bytes,baseBytes,notes,page,modified,selectedNote});if(history.length>5)history.shift();};
const IDLE_MARGIN=.0002;
const noMove=()=>busy||mode!=="add";
function limit(value,min,max){return Math.min(max,Math.max(min,value));}
function constrained(note,x,y){
  return [limit(x,0,Math.max(0,1-note.hit.width-IDLE_MARGIN)),limit(y,note.hit.above+IDLE_MARGIN,1-note.hit.below-IDLE_MARGIN)];
}
async function replayNotes(base,items){
  let out=base;
  for(const note of items){
    const result=await applyEdit(out,{...note,mode:"add",geometry:true});
    out=result.bytes;
  }
  return out;
}
function selectNote(id){
  const current=notes.find(n=>n.id===id&&n.page===page);
  selectedNote=current?.id||null;
  el("selectedText").hidden=!current||mode!=="add";
  el("selectedTextValue").textContent=current?.text||"";
  el("deleteText").disabled=busy||!current;
  for(const b of el("addedTextLayer").querySelectorAll("button")){
    const selected=b.dataset.note===selectedNote;
    b.dataset.selected=String(selected);
    b.setAttribute("aria-pressed",String(selected));
  }
}
async function updateNotes(next,selection,message){
  const edited=await replayNotes(baseBytes,next);
  const view=await loadPreview(edited,page,baseBytes);
  historySnapshot();
  bytes=edited;notes=next;modified=true;dirty=bytes!==savedBytes&&bytes!==downloadedBytes;selectedNote=selection;
  draw(view,page);
  await autoSave();
  report(message);
}
function moveNote(note,x,y){
  if(noMove())return;
  const [nx,ny]=constrained(note,x,y);
  if(Math.abs(nx-note.x)<.00001&&Math.abs(ny-note.y)<.00001)return;
  return run(()=>updateNotes(notes.map(n=>n.id===note.id?{...n,x:nx,y:ny}:n),note.id,"Text moved."))
    .then(()=>el("addedTextLayer").querySelector('[data-selected="true"]')?.focus({preventScroll:true}));
}
function deleteNote(id){
  if(noMove()||!notes.some(n=>n.id===id))return;
  return run(()=>updateNotes(notes.filter(n=>n.id!==id),null,"Text deleted. You can undo this."))
    .then(()=>el("undo").focus({preventScroll:true}));
}
el("deleteText").onclick=()=>deleteNote(selectedNote);
function noteButton(note){
  const b=document.createElement("button");
  b.type="button";b.className="added-text-hit";b.dataset.note=note.id;
  b.setAttribute("aria-label","Select added text: "+note.text);b.title="Click to select. Drag to move.";
  const place=(x,y)=>Object.assign(b.style,{left:x*100+"%",top:(y-note.hit.above)*100+"%",width:note.hit.width*100+"%",height:(note.hit.above+note.hit.below)*100+"%"});
  place(note.x,note.y);
  let drag=null,frame=0;
  const sheet=el("sheet"), canvas=sheet.parentElement;
  b.addEventListener("click",ev=>{ev.stopPropagation();if(!noMove())selectNote(note.id);});
  b.addEventListener("pointerdown",ev=>{
    if(noMove()||ev.button!==0)return;
    ev.stopPropagation();
    selectNote(note.id);
    const r=sheet.getBoundingClientRect();
    drag={id:ev.pointerId,startX:ev.clientX,startY:ev.clientY,x:ev.clientX,y:ev.clientY,
      dx:(ev.clientX-r.left)/r.width-note.x,dy:(ev.clientY-r.top)/r.height-note.y,moved:false};
    b.setPointerCapture(ev.pointerId);
  });
  function position(){
    const r=sheet.getBoundingClientRect();
    return constrained(note,(drag.x-r.left)/r.width-drag.dx,(drag.y-r.top)/r.height-drag.dy);
  }
  function paintDrag(){
    if(!drag?.moved)return;
    const c=canvas.getBoundingClientRect(),edge=24;
    const dy=drag.y<c.top+edge?-8:drag.y>c.bottom-edge?8:0;
    if(dy)canvas.scrollTop+=dy;
    const [x,y]=position();
    place(x,y);
    if(dy)frame=requestAnimationFrame(paintDrag);
  }
  b.addEventListener("pointermove",ev=>{
    if(!drag||drag.id!==ev.pointerId)return;
    drag.x=ev.clientX;drag.y=ev.clientY;
    if(!drag.moved&&Math.hypot(drag.x-drag.startX,drag.y-drag.startY)<4)return;
    drag.moved=true;
    if(!b.dataset.dragging){
      b.dataset.dragging="true";
      const preview=document.createElement("span");
      preview.className="drag-preview";
      preview.textContent=note.text;
      preview.style.color=note.color;
      b.append(preview);
    }
    cancelAnimationFrame(frame);
    paintDrag();
  });
  function finish(cancelled){
    if(!drag)return;
    cancelAnimationFrame(frame);
    const target=drag.moved&&!cancelled?position():null;
    drag=null;
    delete b.dataset.dragging;b.replaceChildren();place(note.x,note.y);
    if(target)moveNote(note,...target);
  }
  b.addEventListener("pointerup",ev=>{ev.stopPropagation();finish(false);});
  b.addEventListener("pointercancel",()=>finish(true));
  b.addEventListener("lostpointercapture",()=>finish(true));
  b.addEventListener("keydown",ev=>{
    if(noMove())return;
    if(ev.key==="Delete"||ev.key==="Backspace"){ev.preventDefault();deleteNote(note.id);return;}
    const arrows={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    if(!Object.hasOwn(arrows,ev.key))return;
    ev.preventDefault();selectNote(note.id);
    const [x,y]=arrows[ev.key],step=ev.shiftKey?16:4,r=sheet.getBoundingClientRect();
    moveNote(note,note.x+x*step/r.width,note.y+y*step/r.height);
  });
  return b;
}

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
  const layer=el("addedTextLayer");
  layer.replaceChildren(...notes.filter(n=>n.page===page).map(noteButton));
  setMode(mode,view.words.length);
}
function updateFontControls(){
  const auto=el("font").value==="auto";
  el("sizeRow").hidden=mode!=="add"||auto;
  el("keepColorRow").hidden=mode==="add"&&!auto;
  el("keepColorLabel").textContent=mode==="add"?"Match nearby text color":"Keep original word color";
  el("matchHint").hidden=!auto;
  el("matchHint").textContent=mode==="add"
    ?"Uses the nearest text for font and size. If there’s no nearby text, it uses Helvetica."
    :"Uses the selected word’s font and size where possible.";
}
el("font").onchange=updateFontControls;
function setMode(kind,n=el("words").children.length){
  mode=kind;el("sheet").dataset.mode=mode;
  updateFontControls();
  el("words").style.pointerEvents=mode==="add"?"none":"auto";el("words").inert=mode==="add";
  el("addedTextLayer").inert=mode!=="add";
  selectNote(selectedNote);
  for(const id of ["add","replace"])el(id).setAttribute("aria-pressed",String(id===mode));
  el("instruction").textContent=mode==="add"?"Type, then click a blank spot to place your text. Drag added text to move it.":bytes&&!n?"No selectable horizontal text on this page. Try Add text.":"Type your replacement, then click the existing word.";
}
async function open(data,name,{sample=false,copy=null}={}){
  clearProtectedWarning();
  const fromHome=!bytes;
  const source=copy?.editState?.baseBytes||data;
  const view=await loadPreview(data,0,source);
  baseBytes=source;notes=copy?.editState?.notes||[];selectedNote=null;savedBytes=data;downloadedBytes=null;
  bytes=data;filename=name;isSample=sample;historyId=sample?null:copy?.id||newId();
  wasStored=Boolean(copy);dirty=false;history=[];modified=Boolean(copy?.edited);
  el("name").textContent=name;el("text").value="";
  screen(true);draw(view,0);
  if(copy)setAutoStatus("Saved in History");
  else await autoSave();
  report(copy?"Opened from History.":sample?"Try editing this sample PDF.":"PDF opened.");
  if(fromHome&&!copy)el("name").focus();
}
const openDemo=()=>run(async()=>{
  if(leaveDocument())await open(takeSample(),"Project brief.pdf",{sample:true});
});
el("demo").onclick=el("homeSample").onclick=openDemo;
el("open").onclick=el("homeOpen").onclick=()=>el("file").click();
el("file").onchange=()=>{
  const f=el("file").files[0];el("file").value="";
  if(!f)return;
  clearProtectedWarning();
  if(f.size>12*1024*1024){report("Choose a PDF up to 12 MB.",true);return;}
  run(async()=>{if(leaveDocument())await open(await f.arrayBuffer(),f.name);});
};
for(const id of ["replace","add"])el(id).onclick=()=>setMode(id);
el("sheet").addEventListener("click",ev=>{
  if(mode!=="add"||busy)return;
  if(!el("text").value.trim()&&selectedNote){selectNote(null);return;}
  const r=el("sheet").getBoundingClientRect();
  edit({mode:"add",x:(ev.clientX-r.left)/r.width,y:(ev.clientY-r.top)/r.height,size:Number(el("size").value)});
});
const edit=command=>run(async()=>{
  const value=el("text").value.trim();
  if(!value){el("text").disabled=false;el("text").focus();throw Error("Enter the new text first.");}
  const auto=el("font").value==="auto";
  const color=(command.mode==="replace"||auto)&&el("keepColor").checked?null:el("textColor").value;
  const req={page,...command,text:value,font:el("font").value,color};
  if(auto&&command.mode==="add")req.size=14;
  let edited,result,nextBase=baseBytes,nextNotes=notes,nextSelected=selectedNote;
  if(command.mode==="add"){
    if(notes.length>=30)throw Error("This document already has 30 added text items. Delete one before adding more.");
    result=await applyEdit(bytes,{...req,geometry:true});
    edited=result.bytes;
    nextSelected=newId();
    nextNotes=[...notes,{...req,font:result.font,size:result.size,color:result.color,resolvedStyle:true,id:nextSelected,hit:result.hit}];
  }else{
    result=await applyEdit(baseBytes,{...req,geometry:true});
    nextBase=result.bytes;
    edited=await replayNotes(nextBase,notes);
  }
  const view=await loadPreview(edited,page,nextBase);
  historySnapshot();
  bytes=edited;baseBytes=nextBase;notes=nextNotes;selectedNote=nextSelected;
  modified=true;dirty=true;draw(view,page);el("text").value="";
  if(isSample && tipsPreference===null) chooseTips("hide");
  await autoSave();
  const detail=result.match?.approximate?" Closest available font: "+result.font+".":"";
  report((command.mode==="add"?"Text added. Drag it to move.":"Word replaced.")+detail);
});
el("undo").onclick=()=>run(async()=>{
  const state=history.at(-1),view=await loadPreview(state.bytes,state.page,state.baseBytes);
  history.pop();bytes=state.bytes;baseBytes=state.baseBytes;notes=state.notes;selectedNote=state.selectedNote;modified=state.modified;dirty=bytes!==savedBytes&&bytes!==downloadedBytes;draw(view,state.page);await autoSave();report("Last edit undone.");
});
for(const [id,dir] of [["prev",-1],["next",1]])el(id).onclick=()=>run(async()=>{
  const dest=page+dir;draw(await loadPreview(bytes,dest),dest);report("Page "+(dest+1)+" opened.");
});
const exportName=()=>(filename.replace(/\.pdf$/i,"")||"document")+(modified?"-edited":"")+".pdf";
const file=()=>new File([bytes],exportName(),{type:"application/pdf"});
function download(data){
  const url=URL.createObjectURL(data),a=document.createElement("a");a.href=url;a.download=data.name;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
el("save").onclick=()=>run(async()=>{
  download(file());
  downloadedBytes=bytes;dirty=false;
  report("PDF downloaded. Your original file is unchanged.");
});
el("send").onclick=async()=>{
  const f=file(),payload={files:[f]};
  try{
    if(navigator.canShare?.(payload)){
      await navigator.share(payload);report("PDF handed to your chosen app.");return;
    }
  }catch(e){if(e.name==="AbortError"){report("Share canceled.");return;}}
  download(f);report("File sharing isn’t available here. Attach the downloaded PDF in your email or messaging app.");
};
const dialog=el("documentsDialog");
let documentsBusy=false;
const dateFormat=new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"});
const documentsReport=(message,error=false)=>{
  el("documentsStatus").textContent=message;
  el("documentsStatus").dataset.error=error;
};
const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
const HISTORY_KEY="pdf-desk.history.auto";
let historyEnabled=true;
try{historyEnabled=localStorage.getItem(HISTORY_KEY)!=="off";}catch{}
const setAutoStatus=(message,detail="")=>{
  el("autoStatus").textContent=message;
  el("autoDetail").textContent=detail;
  el("autoDetail").hidden=!detail;
};
function syncHistoryPreference(){
  el("autoHistory").checked=historyEnabled;
  el("homeHistoryHint").textContent=historyEnabled
    ?"Your opened PDFs and changes are automatically saved in History in this browser."
    :"Automatic History is off. Download a copy to keep your changes.";
}
function forgetCurrentHistory(){
  historyId=null;savedBytes=null;dirty=modified&&bytes!==downloadedBytes;
  setAutoStatus("Removed from History");
}
async function autoSave(){
  if(isSample){setAutoStatus("Practice sample");return;}
  if(!historyEnabled){setAutoStatus("History off");return;}
  if(!historyId){setAutoStatus("Not in History");return;}
  setAutoStatus("Saving to History…");
  try{
    const entry={id:historyId,sourceName:filename,name:exportName(),edited:modified};
    const row=await keepDocument(entry,bytes,!wasStored,notes.length?{baseBytes,notes}:null);
    if(!row){forgetCurrentHistory();return;}
    wasStored=true;savedBytes=bytes;dirty=false;
    setAutoStatus("Saved in History");
  }catch(err){
    setAutoStatus("Not saved in History",err.message+" Download a copy to keep this PDF.");
  }
}
function metadata(row){
  const size=row.size<1024*1024?Math.max(1,Math.round(row.size/1024))+" KB":(row.size/(1024*1024)).toFixed(1)+" MB";
  return (row.edited?"Edited · ":"")+dateFormat.format(new Date(row.updatedAt))+" · "+size;
}
function historyButton(label,row,fn){
  const b=document.createElement("button");
  b.type="button";
  b.textContent=label;
  b.setAttribute("aria-label",label+" "+row.sourceName);
  b.onclick=()=>historyAction(fn);
  return b;
}
async function refreshDocuments(){
  const rows=await listDocuments();
  const list=el("documentsList");
  list.replaceChildren();
  el("documentsEmpty").hidden=Boolean(rows.length);
  el("clearDocuments").hidden=!rows.length;
  for(const row of rows){
    const item=document.createElement("li");
    const name=document.createElement("strong");
    name.textContent=row.sourceName;
    const info=document.createElement("small");
    info.textContent=metadata(row);
    const actions=document.createElement("div");
    actions.className="documents-row-actions";
    actions.append(
      historyButton("Open",row,async()=>{
        if(!leaveDocument())return;
        const copy=await getDocument(row.id);
        if(!copy)throw Error("This saved PDF was removed.");
        await open(copy.bytes,copy.sourceName,{copy});
        dialog.close();el("name").focus();
      }),
      historyButton("Download",row,async()=>{
        const copy=await getDocument(row.id);
        if(!copy)throw Error("This saved PDF was removed.");
        download(new File([copy.bytes],copy.name,{type:"application/pdf"}));
        documentsReport("Downloaded "+copy.name+".");
      }),
      historyButton("Remove",row,async()=>{
        if(!confirm("Remove "+row.name+" from History in this browser? Downloaded copies will not be affected."))return;
        await removeDocument(row.id);
        if(historyId===row.id)forgetCurrentHistory();
        await refreshDocuments();
        el("closeDocuments").focus();
        documentsReport("Removed the browser copy.");
      })
    );
    item.append(name,info,actions);
    list.append(item);
  }
}
function syncHistoryControls(){
  el("autoHistory").disabled=documentsBusy;
  el("clearDocuments").disabled=documentsBusy;
  el("closeDocuments").disabled=documentsBusy;
  for(const b of el("documentsList").querySelectorAll("button"))b.disabled=documentsBusy;
  controls();
}
async function historyAction(action){
  if(documentsBusy)return;
  documentsBusy=true;syncHistoryControls();
  try{await action();}
  catch(err){documentsReport(err.message||"This action couldn’t be completed.",true);}
  finally{documentsBusy=false;syncHistoryControls();}
}
el("showHistory").onclick=()=>{
  if(busy||documentsBusy)return;
  documentsReport("Loading History…");
  dialog.showModal();
  historyAction(async()=>{await refreshDocuments();documentsReport("");});
};
el("autoHistory").onchange=()=>{
  historyEnabled=el("autoHistory").checked;
  try{localStorage.setItem(HISTORY_KEY,historyEnabled?"on":"off");}
  catch{documentsReport("This browser couldn’t remember your setting.",true);}
  syncHistoryPreference();
  if(!isSample&&bytes)setAutoStatus(historyEnabled?"History on":"History off");
};
window.addEventListener("storage",event=>{
  if(event.key!==HISTORY_KEY)return;
  historyEnabled=event.newValue!=="off";syncHistoryPreference();
  if(!isSample&&bytes)setAutoStatus(historyEnabled?"History on":"History off");
});
el("clearDocuments").onclick=()=>historyAction(async()=>{
  if(!confirm("Clear all PDFs from History in this browser? Downloaded copies will not be affected."))return;
  await clearDocuments();
  if(historyId)forgetCurrentHistory();
  await refreshDocuments();
  el("closeDocuments").focus();
  documentsReport("History cleared.");
});
dialog.addEventListener("cancel",ev=>{if(documentsBusy)ev.preventDefault();});

renderTips();
syncHistoryPreference();
controls();
