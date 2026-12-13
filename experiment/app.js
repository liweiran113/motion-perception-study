(() => {
'use strict';
const {newId,store,persistent}=window.MotionStudyPreview;
const backend=window.MotionStudyAdapter || window.MotionStudyPreview.backend;
const synchronize=window.MotionStudyPlayer;
const app=document.querySelector('#app');
const get=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label={upper_body:'语音驱动手势',path_conditioned:'路径条件下的全身动作'};
let scale,instructions,questionSets;
const orientation='<p class="notice orient">横屏更便于同时比较三个视频。</p>';
const details=(m,open=false)=>'<details class="metric-explanation"'+(open?' open':'')+'><summary>'+esc(m.label)+' · 查看解释</summary><p>'+esc(m.question)+'</p><p>观察重点：'+esc(m.observation)+'</p><p><strong>1 分</strong> '+esc(m.anchor_1)+'<br><strong>5 分</strong> '+esc(m.anchor_5)+'</p></details>';
let manifest,questions,api,current,player,dirty=false,busy=false,started=0;
const profileKey='trajpg-v3-profiles';
const profiles=()=>JSON.parse(store.getItem(profileKey)||'{}');
const remember=(code,record)=>{
  const all=profiles();
  all[code]={token:record.token,status:record.session_status};
  store.setItem(profileKey,JSON.stringify(all));
};
const scoped=(profile,t,suffix)=>['trajpg',manifest.protocol_version,profile.participant_id,profile.session_id,t.trial_id,suffix].join(':');
const readKey=key=>JSON.parse(store.getItem(key)||'null');
let keepDraft=null,screenLifetime=new AbortController();
const saveMessage=(practice,message)=>practice?'练习进度'+message:message;
const policyText='本实验用于评价生成的人体动作。每个试次会同时显示三个匿名视频，它们对应同一条语音或同一条目标路径。请先以正常速度完整观看一次，再按评价指标分别给 A、B、C 评分。评分没有标准答案，请按照第一感受和实际观察作答。网站不会显示算法名称，请只根据视频中的动作判断。';
function show(html){screenLifetime.abort();screenLifetime=new AbortController();const old=player;player=null;old?.dispose();keepDraft=null;dirty=false;app.innerHTML=html;window.scrollTo(0,0);}
function card(html){show('<section class="card narrow stack">'+html+'</section>');}
function error(message){get('error').textContent=message;}
function consent(){
  const saved=Object.keys(profiles());
  show('<div class="cover"><section><h1>匿名人体动作感知评价</h1><p>'+policyText+'</p><p>每段视频约 10 秒。'+esc(instructions.rating_instruction)+'</p></section><section class="card stack"><h2>参与入口</h2><p class="notice">内部联调预览 · 正式收集已关闭，请使用测试编号。</p><p>请佩戴耳机，在安静环境中自愿参与。系统保存匿名评分及播放和故障记录，用于学术研究。</p><p>'+esc(instructions.browser_instruction)+'</p><div class="row"><button id="new">'+esc(instructions.new_id_label)+'</button><button id="return" class="secondary">'+esc(instructions.existing_id_label)+'</button></div>'+(saved.length?'<button id="switch" class="secondary">'+esc(instructions.switch_id_label)+'</button>':'')+'</section></div>');
  get('new').onclick=()=>entry(true);get('return').onclick=()=>entry(false);
  if(saved.length)get('switch').onclick=selector;
}
function selector(){
  const status={ready:'待开始',in_progress:'进行中',completed:'已完成'};
  card('<h1>'+esc(instructions.switch_id_label)+'</h1><div class="stack">'+Object.entries(profiles()).map(([code,p])=>'<div class="row spread"><span>'+esc(code.toUpperCase())+' · '+Object.entries(p.status).map(([s,x])=>s+' '+status[x]).join('　')+'</span><button class="secondary profile" data-code="'+esc(code)+'">'+esc(p.status.S1==='completed'?instructions.next_session_label:instructions.resume_label)+'</button></div>').join('')+'</div><button id="back" class="secondary">返回</button>');
  get('back').onclick=consent;
  app.querySelectorAll('.profile').forEach(button=>button.onclick=()=>{entry(false);get('code').value=button.dataset.code;get('entry').requestSubmit();});
}
function entry(first){
  card('<h1>'+esc(first?instructions.new_id_label:instructions.existing_id_label)+'</h1><p>使用 6–12 位英文字母或数字，并保存编号。请避免使用姓名、学号、手机号或邮箱。</p><form id="entry" class="stack"><label class="field">匿名编号<input type="text" id="code" required autocomplete="off" autocapitalize="off" maxlength="24"></label>'+(first?'<label class="field">再次输入编号<input type="text" id="repeat" required autocomplete="off" maxlength="24"></label><label class="check"><input required type="checkbox">我已阅读并自愿参加</label>':'<label>场次 <select id="requested"><option value="auto">继续当前场次</option><option>S1</option><option>S2</option></select></label>')+'<p class="error" id="error" role="alert"></p><div class="row"><button id="enter">确认</button><button type="button" id="back" class="secondary">返回</button></div></form>');
  get('back').onclick=consent;
  get('entry').onsubmit=async e=>{
    e.preventDefault();
    const code=get('code').value.trim().toLowerCase();
    if(!/^[a-z0-9]{6,12}$/.test(code))return error('请输入 6–12 位英文字母或数字。');
    if(first&&code!==get('repeat').value.trim().toLowerCase())return error('两次输入的匿名编号不一致。');
    get('enter').disabled=true;get('back').disabled=true;
    try{
      const record=await api.open(code,first?'new':'return',first?'S1':get('requested').value,profiles()[code]?.token);
      current={...record,code};
      remember(code,record);
      sessionStorage.setItem(profileKey,JSON.stringify({code,sid:record.session_id}));
      route(first);
    }catch(e){error(e.message);get('enter').disabled=false;get('back').disabled=false;}
  };
}
function route(first=false){
  if(current.completion_receipt)return receipt();
  const t=current.trials[current.index];
  if(current.index||current.practice_done||current.draft||readKey(scoped(current,t,'draft'))||readKey(scoped(current,t,'pending')))return trial();
  if(!current.practice_done&&current.session_id==='S1'){
    const practiceIndex=manifest.practice_trials.findLastIndex(item=>readKey(scoped(current,item,'pending'))||readKey(scoped(current,item,'draft')));
    if(practiceIndex>=0)return trial(true,practiceIndex);
  }
  if(!first)return device();
  card('<h1>请记下你的匿名编号</h1><output class="receipt">'+esc(current.code.toUpperCase())+'</output><p>请截图或记下编号。第二场建议间隔 24 小时，并使用同一编号。</p><button id="ok">开始设备检查</button>');
  get('ok').onclick=device;
}
function device(){
  const t=manifest.practice_trials[0];
  card('<div class="kicker">场次 '+current.session_id+' · 设备检查</div><h1>确认画面、声音与操作</h1>'+orientation+'<p>佩戴耳机，点击播放测试音并调节音量。确认三个预览画面加载成功。</p><div class="row"><button id="listen" class="secondary">播放 / 暂停测试音</button><label>音量 <input type="range" id="vol" min="0" max="1" step=".05" value="1"></label></div><audio id="sample" preload="auto" src="'+esc(t.audio_url)+'"></audio><div class="media">'+t.candidates.map((c,i)=>'<article><b>'+'ABC'[i]+'</b><video muted playsinline preload="auto" src="'+esc(c.video_url)+'"></video><small class="status">正在加载</small></article>').join('')+'</div><p id="network" class="muted" role="status"></p><p id="error" class="error" role="alert"></p><label class="check"><input id="device-ok" type="checkbox">我能看清画面并听到声音</label><button id="go" disabled>查看评价指标</button>');
  const videos=[...app.querySelectorAll('video')],audio=get('sample'),begin=performance.now();
  const proceed=get('go'), confirmation=get('device-ok'), network=get('network');
  let heard=false,reported=false;
  function sync(){
    if(!proceed.isConnected)return;
    videos.forEach(v=>v.nextElementSibling.textContent=v.error?'加载失败':v.readyState>=2?'已就绪':'正在加载');
    const loaded=videos.every(v=>v.readyState>=2&&!v.error);
    if(loaded&&!reported){reported=true;network.textContent='三个视频加载完成（'+((performance.now()-begin)/1000).toFixed(1)+' 秒）';}
    proceed.disabled=!(heard&&loaded&&confirmation.checked);
  }
  videos.forEach(v=>{v.oncanplay=sync;v.onerror=()=>{if(!proceed.isConnected)return;error('测试视频加载失败。请检查解压后的文件是否完整。');sync()}});
  get('listen').onclick=()=>{if(!audio.paused)audio.pause();else audio.play().catch(e=>error(e.message));};
  audio.onplaying=()=>{heard=true;sync()};audio.volume=Number(store.getItem('trajpg-volume')??1);get('vol').value=audio.volume;get('vol').oninput=e=>{audio.volume=+e.target.value;store.setItem('trajpg-volume',audio.volume);};get('device-ok').onchange=sync;
  get('go').onclick=()=>{audio.pause();teach();};sync();
}
function teach(){
  card('<div class="kicker">评分教学</div><h1>先看什么，再怎么打分</h1><p>'+esc(instructions.rating_instruction)+'</p><p>'+scale.map((s,i)=>(i+1)+' '+s).join('　')+'</p>'+Object.keys(label).map(p=>'<h2>'+label[p]+'</h2>'+questions[p].map(m=>details(m,true)).join('')).join('')+'<button id="go">继续</button>');
  get('go').onclick=()=>{if(current.session_id==='S1'&&!current.practice_done && current.index===0)trial(true);else block(false);};
}
function block(switching){
  if(current.completion_receipt)return receipt();
  const t=current.trials[current.index];
  if(switching){
    card('<div class="kicker">任务切换</div><h1>上一部分已完成</h1><p>接下来切换至「'+label[t.panel]+'」，评价重点随之改变。</p><button id="go">继续</button>');
    get('go').onclick=()=>block(false);return;
  }
  const description=t.panel==='upper_body'
    ?'请分别评价'+questions[t.panel].map(m=>esc(m.label)).join('、')+'。'
    :'画面中的标线为目标路径。请关注全身动作、脚部接触及路径跟随。此任务不评价语音风格。';
  card('<div class="kicker">场次 '+current.session_id+'</div><h1>'+label[t.panel]+'</h1><p>'+description+'</p>'+questions[t.panel].map(m=>details(m)).join('')+'<button id="go">我已理解，继续</button>');
  get('go').onclick=()=>trial();
}
function trial(practice=false,practiceIndex=0){
  const profile=current;
  const t=practice?manifest.practice_trials[practiceIndex]:profile.trials[profile.index];
  t.candidates.sort((a,b)=>a.anonymous_slot.localeCompare(b.anonymous_slot));
  const ms=questionSets[t.question_set],list='ABC';
  const draftKey=scoped(profile,t,'draft'), pendingKey=scoped(profile,t,'pending');
  const referenceKey=['trajpg',manifest.protocol_version,profile.participant_id,'references'].join(':');
  const matching=readKey(draftKey)||(!practice&&profile.draft?.trial_id===t.trial_id?profile.draft:null);
  const referenceId=t.reference_video?.clip_id;
  let referenceWatched=!referenceId||profile.reference_ids.includes(referenceId)||(readKey(referenceKey)||[]).includes(referenceId);
  let pending=readKey(pendingKey);
  const completed=pending?.watched||matching?.watched||false;
  if(pending?.reference_watched)referenceWatched=true;
  if(t.media_complete!==true||t.candidates.some(c=>c.available!==true)){
    card('<h1>当前素材不完整</h1><p>请联系研究者检查素材。</p><button id="retry">重试</button><button id="back" class="secondary">返回首页</button><button id="bad" class="secondary">报告技术故障</button><p id="error" role="status"></p>');
    get('retry').onclick=()=>location.reload();
    get('back').onclick=consent;
    get('bad').onclick=async()=>{try{await api.mutate(profile,'issue',{trial_id:t.trial_id,device:{browser:navigator.userAgent}});error('已记录故障。');}catch(e){error(e.message);}};
    return;
  }
  const title=practice?'练习试次':label[t.panel];
  const formalDone=current.index, total=current.trials.length;
  const visibleIndex=formalDone+1;
  const status=practice?'练习评分仅用于熟悉操作':'未保存';
  show('<section class="trial-title"><div class="row spread"><div><div class="kicker">场次 '+current.session_id+(practice?' · 操作练习':' · 第 '+visibleIndex+' / '+total+' 题')+'</div><h1>'+title+ '</h1><small>'+esc(instructions.current_id_label)+' '+esc(profile.code.toUpperCase())+'</small></div><div class="row"><button class="secondary" id="switch-trial">'+esc(instructions.switch_id_label)+'</button><button class="secondary" id="leave">保存状态与退出</button></div></div><div class="progress" aria-label="当前场次进度"><i style="width:'+formalDone/total*100+'%"></i></div></section>'+orientation+
    (t.reference_video?'<details class="reference"><summary>风格参考 · <span id="ref-status">'+(referenceWatched?'已看完，可回看':'请完整观看一次')+'</span></summary><video controls playsinline preload="metadata" id="ref" '+(t.reference_audio?'muted':'')+' src="'+esc(t.reference_video.video_url)+'"></video>'+(t.reference_audio?'<audio id="refSound" src="'+esc(t.reference_audio)+'" preload="auto"></audio>':'')+'<button id="retry-ref" class="secondary" hidden>重试参考视频</button></details>':'<div class="target"><img src="'+esc(t.target_path_image)+'" alt="目标路径"><span>目标路径</span></div>')+
    '<div class="review-player"><div id="media" class="media">'+t.candidates.map((c,i)=>'<article><div class="row video-title"><strong>视频 '+list[i]+'</strong><button class="secondary focus">放大</button></div><video aria-label="视频 '+list[i]+'" muted playsinline preload="auto" src="'+esc(c.video_url)+'"></video><small class="status">正在加载…</small><button class="secondary retry" hidden>重新加载</button></article>').join('')+'</div>'+
    '<audio src="'+esc(t.audio_url)+'" id="sound" preload="auto"></audio><div class="controls"><div class="row"><button id="play" disabled>播放</button><button class="secondary" id="replay">重播</button><details id="advanced-controls"><summary>高级控制</summary><div class="row"><button id="prev" class="secondary advanced" disabled>上一帧</button><button id="next-frame" class="secondary advanced" disabled>下一帧</button><label>速度 <select id="speed" class="advanced" disabled><option value="1">1×</option><option value="0.5">0.5×</option><option value="0.25">0.25×</option></select></label><label class="check"><input id="loop" class="advanced" type="checkbox" disabled>循环</label></div></details><span id="focus-choices" hidden aria-label="切换放大视频">'+Array.from(list,(slot,i)=>'<button class="secondary" data-index="'+i+'" aria-label="放大视频 '+slot+'">'+slot+'</button>').join('')+'</span><button id="exit-focus" class="secondary" hidden>恢复三视频</button><button id="fullscreen" class="secondary" hidden>全屏</button></div><div class="row"><label class="sr" for="seek">共享进度</label><input id="seek" type="range" min="0" max="'+t.duration_sec+'" step="'+1/t.evaluation_fps+'" value="0"><small id="time"></small><button id="mute" class="secondary" aria-pressed="false">静音</button><label>音量 <input id="volume" type="range" min="0" max="1" step=".05" value="1"></label></div><p id="media-error" class="error" role="alert"></p><button id="retry-audio" class="secondary" hidden>重试共享音轨</button></div></div>'+
    '<section class="card score"><div class="row spread"><h2>评价评分</h2><small>'+scale.map((v,i)=>(i+1)+' '+v).join('　')+'</small></div><p class="muted rating-instruction">'+esc(instructions.rating_instruction)+'</p><div class="row slots" aria-label="选择要评分的视频">'+Array.from(list,(s,i)=>'<button class="secondary slot" data-slot="'+i+'" aria-pressed="'+(i===0)+'">视频 '+s+'</button>').join('')+'</div><div class="matrix"><span class="desktop"></span>'+ms.map(m=>'<span class="desktop"><b>'+esc(m.label)+'</b></span>').join('')+
    Array.from(list,(s,i)=>'<strong class="desktop">视频 '+s+'</strong>'+ms.map((m,j)=>'<fieldset class="rating '+(i===0?'active':'')+'" data-slot="'+i+'" data-metric="'+esc(m.metric_id)+'" aria-label="'+esc('视频 '+s+' '+m.label)+'" '+(completed?'':'disabled')+'><legend>'+esc(m.label)+'</legend>'+scale.map((v,k)=>'<label class="rate"><input type="radio" name="r'+i+j+'" value="'+(k+1)+'" aria-label="'+(k+1)+' '+v+'" '+(matching?.ratings?.[i]?.[j]===k+1?'checked':'')+'>'+(k+1)+'</label>').join('')+'</fieldset>').join('')).join('')+'</div>'+
    ms.map(m=>details(m)).join('')+'<p id="gate" class="muted">'+(completed?'已完整观看':'请先在三视频模式下以 1× 速度完整观看一次。')+'</p><p id="pending-note" class="notice" role="status" hidden>上一条提交尚未确认，将按原评分重试。</p><p class="error" id="error" role="alert"></p><div class="row spread"><span id="save-state" role="status">'+status+'</span><div class="row"><button id="issue" class="secondary">报告技术故障</button><button id="submit" disabled>'+(practice?'完成练习':'保存并继续')+'</button></div></div></section>');
  started=performance.now();
  function values(){return Array.from(list,(_,i)=>ms.map((_,j)=>Number(app.querySelector('input[name=r'+i+j+']:checked')?.value||0)));}
  function gate(){
    if(!player)return;
    const watched=player.stats.watched;
    if(pending)showPendingRatings();
    app.querySelectorAll('.advanced').forEach(e=>e.disabled=!watched);
    app.querySelectorAll('.rating').forEach(e=>e.disabled=busy||Boolean(pending)||!watched||(e.dataset.metric==='style_similarity'&&!referenceWatched));
    get('gate').textContent=!watched?'请先在三视频模式下以 1× 速度完整观看一次。':referenceWatched?'已完成观看，可以评分或回看。':'请先完整观看风格参考，即可评价参考风格相似度。';
    const submit=get('submit');
    submit.textContent=pending?(busy?'正在确认…':'按原评分重试'):practice?'完成练习':'保存并继续';
    submit.disabled=busy||!(pending||(watched&&referenceWatched&&values().flat().every(Boolean)));
    get('save-state').textContent=pending?(busy?'正在保存…':'原提交待确认'):status;
    get('pending-note').hidden=!pending;
    app.querySelectorAll('.slot').forEach((button,i)=>button.textContent='视频 '+list[i]+' '+values()[i].filter(Boolean).length+'/3');
  }
  function showPendingRatings(){
    const scores=new Map(pending.ratings.map(r=>[r.anonymous_slot+'/'+r.metric_id,r.score]));
    app.querySelectorAll('.rating').forEach(field=>{
      const score=scores.get(list[field.dataset.slot]+'/'+field.dataset.metric);
      field.querySelectorAll('input').forEach(input=>input.checked=Number(input.value)===score);
    });
  }
  function draft(){
    const {events,...playback}=player.stats;
    return {trial_id:t.trial_id,ratings:values(),watched:playback.watched,reference_watched:referenceWatched,
      playback:player.snapshot(),events};
  }
  function saveDraft(remote=true){
    if(!player||!get('submit')||pending||readKey(pendingKey))return Promise.resolve();
    const data=draft();
    store.setItem(draftKey,JSON.stringify(data));
    if(!practice&&remote)return api.mutate(profile,'draft',data).catch(()=>{});
    return Promise.resolve();
  }
  get('advanced-controls').open=!matchMedia('(max-width: 900px)').matches;
  player=synchronize(app,t,({referenceComplete}={})=>{
    if(referenceComplete){
      referenceWatched=true;
      store.setItem(referenceKey,JSON.stringify([...new Set([...(readKey(referenceKey)||[]),referenceId])]));
      get('ref-status').textContent='已看完，可回看';
    }
    gate();saveDraft();
  },matching);
  if(completed)player.stats.watched=true;
  keepDraft=()=>saveDraft(false);
  app.querySelectorAll('.slot').forEach(b=>b.onclick=()=>{
    app.querySelectorAll('.slot').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
    app.querySelectorAll('.rating').forEach(f=>f.classList.toggle('active',f.dataset.slot===b.dataset.slot));
    app.querySelectorAll('.media article').forEach((box,i)=>box.classList.toggle('rating-current',i===Number(b.dataset.slot)));
  });
  app.querySelector('.slot').click();
  app.querySelector('.matrix').onchange=()=>{dirty=true;gate();saveDraft();};
  async function exit(destination){
    if(busy)return;
    player.pause();
    const saving=saveDraft();
    keepDraft=null;
    sessionStorage.removeItem(profileKey);
    destination();
    await saving;
  }
  get('leave').onclick=()=>exit(consent);
  get('switch-trial').onclick=()=>exit(selector);
  get('submit').onclick=submitTrial;
  get('issue').onclick=async()=>{
    if(practice){error('练习素材加载失败时，请重试或联系研究人员。');return;}
    try{
      await api.mutate(profile,'issue',{trial_id:t.trial_id,events:player.stats.events,device:{browser:navigator.userAgent}});
      error('已记录故障。请重试，或保存状态后退出。');
    }catch(e){error(e.message);}
  };
  gate();
  const panel=get('submit');
  function syncPending(event){
    if(!panel.isConnected){
      window.removeEventListener('storage',syncPending);
      return;
    }
    if(event.key!==pendingKey||!event.newValue||busy)return;
    pending=JSON.parse(event.newValue);
    gate();
  }
  window.addEventListener('storage',syncPending,{signal:screenLifetime.signal});
  async function submitTrial(){
    if(busy)return;
    const pane=get('submit');
    const issue=get('issue');
    pending=readKey(pendingKey)||pending;
    if(!pending&&(!player.stats.watched||!referenceWatched||!values().flat().every(Boolean)))return;
    const {events,...playback}=player.stats;
    const payload=pending||{trial_id:t.trial_id,question_set:t.question_set,idempotency_key:newId(),watched:playback.watched,reference_watched:referenceWatched,
      ratings:values().flatMap((row,i)=>row.map((score,j)=>({anonymous_slot:list[i],clip_id:t.candidates[i].clip_id,metric_id:ms[j].metric_id,score}))),
      events,playback:{...playback,trial_seconds:(performance.now()-started)/1000},device:{browser:navigator.userAgent,screen_width:innerWidth,screen_height:innerHeight}};
    busy=true;gate();
    try{
      const persist=()=>{
        const existing=readKey(pendingKey);
        if(existing)return existing;
        store.setItem(pendingKey,JSON.stringify(payload));
        return payload;
      };
      pending=navigator.locks?await navigator.locks.request(pendingKey,persist):persist();
    }catch(e){
      busy=false;gate();
      error(saveMessage(practice,'无法在此浏览器保留本次提交，请恢复站点存储后重试。'));
      return;
    }
    gate();player.pause();
    dirty=true;get('leave').disabled=true;get('switch-trial').disabled=true;issue.disabled=true;pane.disabled=true;
    try{
      get('save-state').textContent='正在保存…';
      if(practice&&practiceIndex+1<manifest.practice_trials.length){
        const next=manifest.practice_trials[practiceIndex+1];
        store.setItem(scoped(profile,next,'draft'),JSON.stringify({trial_id:next.trial_id}));
        store.removeItem(pendingKey);store.removeItem(draftKey);busy=false;trial(true,practiceIndex+1);return;
      }
      const record=await api.mutate(profile,practice?'practice':'submit',pending);
      if(practice?!record.practice_done:!record.submission_id)throw Error('等待服务端回执');
      if(current!==profile)return;
      current={...record,code:profile.code};remember(profile.code,record);
      store.removeItem(pendingKey);store.removeItem(draftKey);keepDraft=null;busy=false;
      get('save-state').textContent='已保存';
      if(practice)block(false);else if(current.completion_receipt)receipt();else if(current.trials[current.index].panel!==t.panel)block(true);else trial();
    }catch(e){
      error(saveMessage(practice,'保存尚未确认，请恢复连接后重试。'));
    }finally{busy=false;if(pane.isConnected){gate();for(const id of ['leave','switch-trial','issue'])get(id).disabled=false;}}
  }
}
function receipt(){
  const demo=api.mode==='pilot';
  const body='人体动作感知评价\n场次 '+current.session_id+'\n完成凭证 '+current.completion_receipt+'\n完成时间 '+current.completed_at+'\n'+(demo?'内部联调凭证':'请保留此凭证供研究人员核对。');
  card('<div class="kicker">场次 '+current.session_id+' 已完成</div><h1>'+(demo?'联调进度已保存':'研究服务器已确认保存')+'</h1><p>'+(demo?'请保留内部联调凭证。':'请截图或下载场次凭证。')+'</p><output class="receipt">'+esc(current.completion_receipt)+'</output><p><time>'+esc(current.completed_at)+'</time></p><p>'+(current.session_id==='S1'?'第二场建议至少间隔 24 小时，届时请使用原匿名编号。':'两场评价均已完成，感谢参与。')+'</p><div class="row"><button id="download">下载完成凭证</button><button id="home" class="secondary">返回首页</button></div>');
  get('download').onclick=()=>download(current.session_id+'-完成凭证.txt',body);get('home').onclick=consent;
}
function download(name,content){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff',content],{type:'text/plain;charset=utf-8'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
window.addEventListener('pagehide',()=>keepDraft?.());
window.addEventListener('beforeunload',e=>{keepDraft?.();if(busy){e.preventDefault();e.returnValue='';}});
async function initialize(){
  const read=name=>fetch(name).then(async response=>{if(!response.ok)throw Error('素材配置读取失败');return response.json();});
  try{
    let sets;
    [manifest,sets,instructions]=await Promise.all([read('manifest.json'),read('question_sets.json'),read('participant_instructions.json')]);
    if(manifest.collection_enabled!==false)throw Error('当前交付为内部联调，需保持正式收集关闭。');
    scale=Object.values(sets.scale);
    questionSets=Object.fromEntries(Object.entries(sets.question_sets).map(([key,value])=>[key,value.metrics]));
    questions={upper_body:questionSets.upper_body_v2,path_conditioned:questionSets.path_v2};
    for(const t of manifest.practice_trials)t.candidates.sort((a,b)=>a.anonymous_slot.localeCompare(b.anonymous_slot));
    api=backend(manifest);
    get('environment').textContent='内部联调 · 正式收集关闭';
    consent();
    const saved=JSON.parse(sessionStorage.getItem(profileKey)||'null');
    if(saved&&profiles()[saved.code]){
      try{
        const next=await api.open(saved.code,'return',saved.sid,profiles()[saved.code].token);
        if(!get('new'))return;
        current={...next,code:saved.code};
        remember(saved.code,next);route();
      }catch{sessionStorage.removeItem(profileKey);}
    }
  }catch(e){card('<h1>页面暂时无法打开</h1><p>'+esc(e.message)+'</p>');}
}
initialize();

})();
