const DATABASE="pdf-desk.documents.v1";
const MAX_FILES=12, MAX_BYTES=48*1024*1024;
const INDEX="documents", FILES="contents";
let dbPromise;

function database(){
  if(dbPromise)return dbPromise;
  dbPromise=new Promise((resolve,reject)=>{
    if(!globalThis.indexedDB){reject(Error("This browser doesn’t support My documents."));return;}
    const req=indexedDB.open(DATABASE,1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore(INDEX,{keyPath:"id"});
      req.result.createObjectStore(FILES);
    };
    req.onerror=()=>reject(req.error);
    req.onblocked=()=>reject(Error("Close other PDF Desk tabs, then try again."));
    req.onsuccess=()=>{
      const db=req.result;
      db.onversionchange=()=>{db.close();dbPromise=null;};
      db.onclose=()=>{dbPromise=null;};
      resolve(db);
    };
  }).catch(()=>{
    dbPromise=null;
    throw Error("My documents couldn’t access this browser’s storage. You can still download PDFs.");
  });
  return dbPromise;
}

async function transaction(mode, setup){
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction([INDEX,FILES],mode);
    let result, problem;
    const set=v=>{result=v;};
    const stop=m=>{problem=m;tx.abort();};
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>{
      const full=tx.error?.name==="QuotaExceededError";
      reject(Error(problem||(full?"This browser is out of storage. Remove a saved PDF and try again.":"Browser storage couldn’t complete this action.")));
    };
    setup(tx.objectStore(INDEX),tx.objectStore(FILES),set,stop);
  });
}

export function listDocuments(){
  return transaction("readonly",(index,files,set)=>{
    const req=index.getAll();
    req.onsuccess=()=>set(req.result.sort((a,b)=>b.updatedAt-a.updatedAt));
  });
}

export function getDocument(id){
  return transaction("readonly",(index,files,set)=>{
    const meta=index.get(id), data=files.get(id);
    data.onsuccess=()=>set(meta.result&&data.result?{...meta.result,...data.result}:null);
  });
}

export function keepDocument(entry,bytes,allowCreate=true,editState=null){
  return transaction("readwrite",(index,files,set,stop)=>{
    const req=index.getAll();
    req.onsuccess=()=>{
      const previous=req.result.find(row=>row.id===entry.id);
      const others=req.result.filter(row=>row.id!==entry.id);
      if(!previous&&!allowCreate){stop("This copy was removed from My documents. Keep it again to restore it.");return;}
      const storageSize=bytes.byteLength+(editState?.baseBytes.byteLength||0);
      if(others.length>=MAX_FILES||others.reduce((n,row)=>n+(row.storageSize||row.size),0)+storageSize>MAX_BYTES){
        stop("My documents is full. Remove a saved PDF before keeping another copy.");
        return;
      }
      const row={...entry,updatedAt:Date.now(),size:bytes.byteLength,storageSize};
      index.put(row);
      files.put({bytes,editState},row.id);
      set(row);
    };
  });
}

export function removeDocument(id){
  return transaction("readwrite",(index,files)=>{index.delete(id);files.delete(id);});
}

export function clearDocuments(){
  return transaction("readwrite",(index,files)=>{index.clear();files.clear();});
}
