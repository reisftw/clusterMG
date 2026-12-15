const {setTimeout:wait}=require("node:timers/promises");

function unavailable(status,code){
 return Object.assign(new Error(status===504?"Tempo esgotado na consulta externa.":"Consulta externa indisponível."),{statusCode:status,code});
}

function classifyFailure(error){
 const code=error.cause?.code||error.code;
 if(["TimeoutError","AbortError"].includes(error.name)||["UND_ERR_CONNECT_TIMEOUT","UND_ERR_HEADERS_TIMEOUT","ETIMEDOUT"].includes(code)||error.statusCode===504)return 504;
 if(["ECONNRESET","ECONNREFUSED","EAI_AGAIN","ENOTFOUND","UND_ERR_SOCKET"].includes(code))return 502;
 return [502,503].includes(error.statusCode)?error.statusCode:0;
}

// Only used around provider reads. Never wrap the local mutation or the queue.
function readGuard(name,{clock=Date.now,sleep=wait}={}){
 let failures=0,until=0,probing=false;
 const pending=new Map();
 async function attemptRead(read,probe){
  const start=clock();
   for(let attempt=1;;attempt++){
    try{
     const result=await read();
     failures=0;
     until=0;
     return result;
    }catch(error){
     const status=classifyFailure(error);
     if(!status)throw error;
     const elapsed=clock()-start;
     console.warn("[provider-read]",{name,status,attempt,elapsed,reason:error.cause?.code||error.code||error.name});
     if(attempt===1 && !probe && status!==504 && elapsed<1500){
      await sleep(150+Math.floor(Math.random()*100));
      continue;
     }
     if(++failures>=3 || probe)until=clock()+15000;
     throw unavailable(status,"UPSTREAM_READ_FAILED");
    }
   }
 }
 async function run(read){
  if(until>clock() || probing)throw unavailable(503,"UPSTREAM_CIRCUIT_OPEN");
  const probe=until>0;
  if(probe)probing=true;
  try{return await attemptRead(read,probe);}
  finally{if(probe)probing=false;}
 }
 return function guardedRead(read,key){
  if(!key)return run(read);
  if(!pending.has(key))pending.set(key,run(read).finally(()=>pending.delete(key)));
  return pending.get(key);
 };
}
module.exports={readGuard};
