window.MotionStudyPreview={newId:()=>crypto.randomUUID(),store:localStorage,persistent:true};
window.MotionStudyAdapter=()=>{
  const base=(window.MotionStudyRuntime?.apiBase||'').replace(/\/$/,'');
  async function call(path,data,token){
    const result=await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data)});
    const response=await result.json();
    if(!result.ok)throw Error(response.error);
    return response;
  }
  return {
    mode:'pilot',
    open:(code,entry,requested,token)=>call('open',{code,entry,requested,consent:entry==='new'},token),
    mutate:(profile,action,payload)=>call('mutate',{code:profile.code,sid:profile.session_id,action,payload},profile.token)
  };
};