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
const details=(m,summary='查看解释')=>'<details class="metric-explanation"><summary>'+esc(summary==='查看解释'?m.label+' · '+summary:summary)+'</summary><p>'+esc(m.question)+'</p><p>观察重点：'+esc(m.observation)+'</p><p><strong>1 分</strong> '+esc(m.anchor_1)+'<br><strong>5 分</strong> '+esc(m.anchor_5)+'</p></details>';
const teachingCopy={
  upper_body_naturalness:['上半身动作是否自然、连贯。','明显僵硬','自然流畅'],
  speech_motion_alignment:['动作节奏和强调是否与语音匹配。','明显不匹配','高度匹配'],
  style_similarity:['与参考的动作幅度、快慢和习惯是否相似。','明显不同','高度相似'],
  full_body_naturalness:['全身动作是否自然、协调。','明显不协调','自然协调'],
  foot_contact_stability:['支撑时是否出现滑动、漂浮或穿地。','问题频繁','几乎无问题'],
  path_following_accuracy:['角色移动位置是否沿目标路径前进。','明显偏离','几乎始终沿路径']
};
const scoreOrder='先完整观看，再分别给 A、B、C 评分。表现相近可以同分。';
const refNeeded='请先完整观看风格参考，观看完成后即可评价此项。';
const refComplete='风格参考已看完，可以评价参考风格相似度。';
let manifest,api,current,player,dirty=false,busy=false,started=0;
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
function show(html,view=''){screenLifetime.abort();screenLifetime=new AbortController();const old=player;player=null;old?.dispose();keepDraft=null;dirty=false;app.className=view;app.innerHTML=html;window.scrollTo(0,0);}
function card(html,layout='narrow'){show('<section class="card stack '+layout+'">'+html+'</section>');}
function error(message){get('error').textContent=message;}
function consent(){
  const saved=Object.keys(profiles());
  show('<div class="cover"><section><h1>匿名人体动作感知评价</h1><p>'+policyText+'</p><p>每段视频约 10 秒。'+esc(instructions.rating_instruction)+'</p></section><section class="card stack"><h2>参与入口</h2><p>请佩戴耳机，在安静环境中自愿参与。系统保存匿名评分及播放和故障记录，用于学术研究。</p><p>'+esc(instructions.browser_instruction)+'</p><div class="row"><button id="new">'+esc(instructions.new_id_label)+'</button><button id="return" class="secondary">'+esc(instructions.existing_id_label)+'</button></div>'+(saved.length?'<button id="switch" class="secondary">'+esc(instructions.switch_id_label)+'</button>':'')+'</section></div>','home-view');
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
  const hasDraft=current.draft?.trial_id===t.trial_id
    ||readKey(scoped(current,t,'draft'))||readKey(scoped(current,t,'pending'));
  if(current.index||current.practice_done||hasDraft){
    const previous=current.trials[current.index-1];
    if(!hasDraft&&previous&&previous.panel!==t.panel)return block(true);
    return trial();
  }
  if(!current.practice_done&&current.session_id==='S1'){
    const practiceIndex=manifest.practice_trials.findLastIndex(item=>readKey(scoped(current,item,'pending'))||readKey(scoped(current,item,'draft')));
    if(practiceIndex>=0){
      const practice=manifest.practice_trials[practiceIndex];
      if(readKey(scoped(current,practice,'draft'))?.teachingPending)return teachPractice(practiceIndex);
      return trial(true,practiceIndex);
    }
  }
  if(!first)return device();
  card('<h1>请记下你的匿名编号</h1><output class="receipt">'+esc(current.code.toUpperCase())+'</output><p>请截图或记下编号。第二场建议间隔 24 小时，并使用同一编号。</p><button id="ok">开始设备检查</button>');
  get('ok').onclick=device;
}
function candidateCards(t,canFocus){
  return t.candidates.map((candidate,i)=>{
    const letter='ABC'[i];
    return '<article><div class="row video-title"><strong>视频 '+letter+'</strong>'+(canFocus?'<button class="secondary focus">放大</button>':'')+'</div><video aria-label="视频 '+letter+'" muted playsinline preload="auto" src="'+esc(candidate.video_url)+'"></video><small class="status">加载中</small><button class="secondary retry" hidden>重新加载</button></article>';
  }).join('');
}
function device(){
  const t=manifest.practice_trials[0];
  card('<div class="kicker">场次 '+current.session_id+' · 设备检查</div><h1>确认画面、声音与操作</h1>'+orientation+'<p>戴上耳机，播放测试画面和声音。确认三段动作清晰、声音可听见后再继续。</p><div class="media">'+candidateCards(t,false)+'</div><audio id="sound" src="'+esc(t.audio_url)+'" preload="auto"></audio><div class="controls"><div class="row"><button id="listen" disabled>播放测试视频与声音</button><button id="replay" class="secondary" disabled>重播</button><label class="volume">音量 <input id="volume" type="range" min="0" max="1" step=".05" value="1"></label></div><p id="device-state" role="status">加载中</p><p id="media-error" class="error" role="alert"></p><button id="retry-audio" class="secondary" hidden>重试共享音轨</button></div><label class="check"><input id="device-ok" type="checkbox" disabled>我能看清动作并听到声音</label><div class="row"><button id="go" disabled>查看评价指标</button><button id="switch-device" class="secondary">切换编号</button><button id="leave-device" class="secondary">返回首页</button></div>','device-page');
  const proceed=get('go'),confirmation=get('device-ok');
  function check(){
    const verified=player?.stats.verified===true;
    confirmation.disabled=!verified;
    if(!verified)confirmation.checked=false;
    proceed.disabled=!verified||!confirmation.checked;
  }
  player=synchronize(app,t,check,null,{deviceCheck:true});
  confirmation.onchange=check;
  proceed.onclick=()=>{if(!proceed.disabled)afterDevice();};
  function leave(destination){
    sessionStorage.removeItem(profileKey);
    destination();
  }
  get('switch-device').onclick=()=>leave(selector);
  get('leave-device').onclick=()=>leave(consent);
  check();
}
function teach(t,title,button,onContinue,kicker){
  const cards=questionSets[t.question_set].map(metric=>{
    const [tip,low,high]=teachingCopy[metric.metric_id];
    return '<article class="teaching-card"><h2>'+esc(metric.label)+'</h2><p>'+esc(tip)+'</p><p class="teaching-scale">1 '+esc(low)+' → 5 '+esc(high)+'</p>'+details(metric,'详细说明')+'</article>';
  }).join('');
  card('<div class="kicker">'+esc(kicker)+'</div><h1>'+esc(title)+'</h1><p>'+esc(scoreOrder)+'</p><div class="teaching-grid">'+cards+'</div><button id="go">'+esc(button)+'</button>','teaching-page');
  get('go').onclick=onContinue;
}
function teachPractice(index){
  const t=manifest.practice_trials[index];
  teach(t,label[t.panel],'继续',()=>{
    const key=scoped(current,t,'draft');
    if(readKey(key)?.teachingPending)store.setItem(key,JSON.stringify({trial_id:t.trial_id}));
    trial(true,index);
  },'评分教学 · 操作练习');
}
function afterDevice(){
  if(current.session_id==='S1'&&!current.practice_done&&current.index===0)teachPractice(0);
  else block(false);
}
function block(switching){
  if(current.completion_receipt)return receipt();
  const t=current.trials[current.index];
  if(switching){
    const previous=current.trials[current.index-1];
    card('<div class="kicker">场次 '+esc(current.session_id)+' · 任务切换</div>'
      +'<h1>从'+esc(label[previous.panel])+'切换到'+esc(label[t.panel])+'</h1>'
      +'<p>上一项任务已完成。继续后，请先阅读下一项任务的评分说明。</p>'
      +'<button id="go">查看'+esc(label[t.panel])+'说明</button>');
    get('go').onclick=()=>block(false);return;
  }
  teach(t,label[t.panel],'我已理解，继续',()=>trial(),'场次 '+current.session_id);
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
  const blockNumber=current.trials.slice(1,current.index+1)
    .filter((item,i)=>item.panel!==current.trials[i].panel).length+1;
  const blockTotal=new Set(current.trials.map(item=>item.panel)).size;
  const trialProgress=practice?'操作练习'
    :'任务 '+blockNumber+' / '+blockTotal+' · 第 '+visibleIndex+' / '+total+' 题';
  const status=practice?'练习评分仅用于熟悉操作':'未保存';
  const styleGuide=(className,slot='')=>'<div class="reference-guide '+className+'" data-slot="'+slot+'" tabindex="-1"><p class="ref-guide-text"></p><button type="button" class="secondary ref-open">观看风格参考</button></div>';
  show('<section class="trial-title"><div class="row spread"><div><div class="kicker">场次 '+esc(current.session_id)+' · '+trialProgress+'</div><h1>'+title+ '</h1><small>'+esc(instructions.current_id_label)+' '+esc(profile.code.toUpperCase())+'</small></div><div class="row"><button class="secondary" id="switch-trial">'+esc(instructions.switch_id_label)+'</button><button class="secondary" id="leave">保存状态与退出</button></div></div><div class="progress" aria-label="当前场次进度"><i style="width:'+formalDone/total*100+'%"></i></div></section>'+orientation+
    (t.reference_video?'<details class="reference"><summary>风格参考 · <span id="ref-status">'+(referenceWatched?'已看完，可回看':'请完整观看一次')+'</span></summary><p class="ref-instruction">点击播放，完整观看一次。参考视频用于比较整体动作风格。</p><p id="ref-error" class="error" role="alert"></p><div class="reference-controls row"><button id="retry-ref" class="secondary" hidden>重试参考视频</button><button id="back-to-score" class="secondary">返回评分</button></div><video controls playsinline preload="metadata" id="ref" '+(t.reference_audio?'muted':'')+' src="'+esc(t.reference_video.video_url)+'"></video>'+(t.reference_audio?'<audio id="refSound" src="'+esc(t.reference_audio)+'" preload="auto"></audio>':'')+'</details>':'<p class="notice target-note">请观察人物是否沿视频中的目标路径移动，并结合偏离程度评价路径跟随准确度。</p>')+
    '<div class="review-player"><div id="media" class="media">'+candidateCards(t,true)+'</div>'+
    '<audio src="'+esc(t.audio_url)+'" id="sound" preload="auto"></audio><div class="controls"><div class="row"><button id="play" disabled>播放</button><button class="secondary" id="replay">重播</button><details id="advanced-controls"><summary>高级控制</summary><div class="row"><button id="prev" class="secondary advanced" disabled>上一帧</button><button id="next-frame" class="secondary advanced" disabled>下一帧</button><label>速度 <select id="speed" class="advanced" disabled><option value="1">1×</option><option value="0.5">0.5×</option><option value="0.25">0.25×</option></select></label><label class="check"><input id="loop" class="advanced" type="checkbox" disabled>循环</label></div></details><span id="focus-choices" hidden aria-label="切换放大视频">'+Array.from(list,(slot,i)=>'<button class="secondary" data-index="'+i+'" aria-label="放大视频 '+slot+'">'+slot+'</button>').join('')+'</span><button id="exit-focus" class="secondary" hidden>恢复三视频</button><button id="fullscreen" class="secondary" hidden>全屏</button></div><div class="row"><label class="sr" for="seek">共享进度</label><input id="seek" type="range" min="0" max="'+t.duration_sec+'" step="'+1/t.evaluation_fps+'" value="0"><small id="time"></small><button id="mute" class="secondary" aria-pressed="false">静音</button><label class="volume">音量 <input id="volume" type="range" min="0" max="1" step=".05" value="1"></label></div><p id="media-error" class="error" role="alert"></p><button id="retry-audio" class="secondary" hidden>重试共享音轨</button></div></div>'+
    '<section class="card score"><div class="row spread"><h2 id="score-heading" tabindex="-1">评价评分</h2><small>'+scale.map((v,i)=>(i+1)+' '+v).join('　')+'</small></div><p class="muted rating-instruction">'+esc(instructions.rating_instruction)+'</p><div class="row slots" aria-label="选择要评分的视频">'+Array.from(list,(s,i)=>'<button class="secondary slot" data-slot="'+i+'" aria-pressed="'+(i===0)+'">视频 '+s+'</button>').join('')+'</div><div class="matrix"><span class="desktop"></span>'+ms.map(m=>'<div class="desktop"><b>'+esc(m.label)+'</b>'+(referenceId&&m.metric_id==='style_similarity'?styleGuide('reference-desktop'):'')+'</div>').join('')+
    Array.from(list,(s,i)=>'<strong class="desktop">视频 '+s+'</strong>'+ms.map((m,j)=>(referenceId&&m.metric_id==='style_similarity'?styleGuide('reference-mobile '+(i===0?'active':''),i):'')+'<fieldset class="rating '+(i===0?'active':'')+'" data-slot="'+i+'" data-metric="'+esc(m.metric_id)+'" aria-label="'+esc('视频 '+s+' '+m.label)+'" '+(completed?'':'disabled')+'><legend>'+esc(m.label)+'</legend>'+scale.map((v,k)=>'<label class="rate"><input type="radio" name="r'+i+j+'" value="'+(k+1)+'" aria-label="'+(k+1)+' '+v+'" '+(matching?.ratings?.[i]?.[j]===k+1?'checked':'')+'>'+(k+1)+'</label>').join('')+'</fieldset>').join('')).join('')+'</div>'+
    ms.map(m=>details(m)).join('')+'<p id="gate" class="muted" role="status">'+(completed?'已完整观看':'请先在三视频模式下以 1× 速度完整观看一次。')+'</p><p id="pending-note" class="notice" role="status" hidden>上一条提交尚未确认，将按原评分重试。</p><p class="error" id="error" role="alert"></p><div class="row spread"><span id="save-state" role="status">'+status+'</span><div class="row"><button id="issue" class="secondary">报告技术故障</button><button id="submit" disabled>'+(practice?'完成练习':'保存并继续')+'</button></div></div></section>');
  started=performance.now();
  function values(){return Array.from(list,(_,i)=>ms.map((_,j)=>Number(app.querySelector('input[name=r'+i+j+']:checked')?.value||0)));}
  let refTrigger=null,referenceFailed=false;
  function gate(){
    if(!player)return;
    const watched=player.stats.watched;
    if(pending)showPendingRatings();
    app.querySelectorAll('.advanced').forEach(e=>e.disabled=!watched);
    app.querySelectorAll('.rating').forEach(e=>e.disabled=busy||Boolean(pending)||!watched||(e.dataset.metric==='style_similarity'&&!referenceWatched));
    const scores=values().flat(),missing=scores.filter(value=>!value).length;
    const nextSteps=[];
    if(!watched)nextSteps.push('完整观看三段候选视频（1×）');
    if(!referenceWatched)nextSteps.push('完整观看风格参考并完成风格评分');
    if(missing&&(referenceWatched||scores.some((score,i)=>!score&&ms[i%ms.length].metric_id!=='style_similarity')))nextSteps.push('填完剩余 '+missing+' 项评分');
    get('gate').textContent=pending?'保存确认后将进入下一步。':nextSteps.length?'提交前还需'+nextSteps.join('，以及')+'。':'评分已填写完整，可以提交。';
    if(referenceId){
      get('ref-status').textContent=referenceFailed?'暂时无法播放':referenceWatched?'已看完，可回看':'请完整观看一次';
      const note=!referenceWatched?refNeeded:watched?refComplete:'风格参考已看完。请先完整观看三段候选视频。';
      app.querySelectorAll('.reference-guide').forEach(guide=>{
        guide.hidden=Boolean(pending);
        guide.querySelector('.ref-guide-text').textContent=note;
        guide.querySelector('.ref-open').hidden=referenceWatched;
      });
    }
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
  player=synchronize(app,t,({referenceComplete,referenceError}={})=>{
    if(referenceError!==undefined)referenceFailed=referenceError;
    if(referenceComplete){
      referenceWatched=true;
      store.setItem(referenceKey,JSON.stringify([...new Set([...(readKey(referenceKey)||[]),referenceId])]));

    }
    gate();saveDraft();
  },matching);
  if(referenceId){
    const reference=get('ref').closest('details');
    app.querySelectorAll('.ref-open').forEach(button=>button.onclick=()=>{
      refTrigger=button.closest('.reference-guide');
      player.pause();
      reference.open=true;
      reference.querySelector('summary').focus({preventScroll:true});
      reference.scrollIntoView({block:'start'});
    });
    get('back-to-score').onclick=()=>{
      player.pauseReference();
      reference.open=false;
      const target=refTrigger&&!refTrigger.hidden?refTrigger:get('score-heading');
      const candidatePanel=app.querySelector('.review-player');
      const sticky=getComputedStyle(candidatePanel).position==='sticky'?candidatePanel.offsetHeight:0;
      target.focus({preventScroll:true});
      window.scrollTo(0,window.scrollY+target.getBoundingClientRect().top-sticky-12);
    };
  }
  if(completed)player.stats.watched=true;
  keepDraft=()=>saveDraft(false);
  app.querySelectorAll('.slot').forEach(b=>b.onclick=()=>{
    app.querySelectorAll('.slot').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));
    app.querySelectorAll('.rating,.reference-mobile').forEach(f=>f.classList.toggle('active',f.dataset.slot===b.dataset.slot));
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
        store.setItem(scoped(profile,next,'draft'),JSON.stringify({trial_id:next.trial_id,teachingPending:true}));
        store.removeItem(pendingKey);store.removeItem(draftKey);busy=false;teachPractice(practiceIndex+1);return;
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
  const firstSession=current.session_id==='S1';
  const body='人体动作感知评价\n场次 '+current.session_id+'\n完成凭证 '+current.completion_receipt+'\n完成时间 '+current.completed_at+'\n'+(demo?'内部联调凭证':'请保留此凭证供研究人员核对。');
  card('<div class="kicker">场次 '+current.session_id+' 已完成</div><h1>'+(demo?'联调进度已保存':'研究服务器已确认保存')+'</h1><p>'+(demo?'请保留内部联调凭证。':'请截图或下载场次凭证。')+'</p><output class="receipt">'+esc(current.completion_receipt)+'</output><p><time>'+esc(current.completed_at)+'</time></p><p>'+(current.session_id==='S1'?'建议与 S1 间隔至少 24 小时。届时可以用当前编号进入 S2，也可以保存凭证后返回首页。':'两场评价均已完成，感谢参与。')+'</p><div class="row"><button id="download">下载完成凭证</button>'+(firstSession?'<button id="next-session" class="secondary">进入 S2</button>':'')+'<button id="home" class="secondary">返回首页</button></div><p id="next-session-error" class="error" role="alert"></p>');
  const completed=current;
  get('download').onclick=()=>download(completed.session_id+'-完成凭证.txt',body);
  get('home').onclick=consent;
  if(firstSession)get('next-session').onclick=()=>enterSecondSession(completed);
}

async function enterSecondSession(completed){
  const button=get('next-session'), home=get('home'), feedback=get('next-session-error');
  button.disabled=true;
  home.disabled=true;
  button.textContent='正在打开 S2…';
  feedback.textContent='';
  try{
    const record=await api.open(completed.code,'return','S2',completed.token);
    if(record.session_id!=='S2')throw Error('后台暂未开放 S2，请稍后再试。');
    remember(completed.code,record);
    sessionStorage.setItem(profileKey,JSON.stringify({code:completed.code,sid:record.session_id}));
    current={...record,code:completed.code};
    route();
  }catch(e){
    feedback.textContent=e.message||'暂时无法打开 S2，请稍后重试。';
  }finally{
    button.disabled=false;
    home.disabled=false;
    button.textContent='进入 S2';
  }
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
    if(manifest.collection_enabled!==true)throw Error('正式收集未开启：请检查 manifest.json 的 collection_enabled 是否为 true。');
    scale=Object.values(sets.scale);
    questionSets=Object.fromEntries(Object.entries(sets.question_sets).map(([key,value])=>[key,value.metrics]));
    for(const t of manifest.practice_trials)t.candidates.sort((a,b)=>a.anonymous_slot.localeCompare(b.anonymous_slot));
    api=backend(manifest);
    get('environment').textContent='正式收集进行中';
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
