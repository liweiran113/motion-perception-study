(() => {
'use strict';
function synchronize(root,trial,notify,restore,{deviceCheck=false}={}) {
  const videos=[...root.querySelectorAll('.media video')];
  const sound=root.querySelector('#sound'),ref=root.querySelector('#ref'),refSound=root.querySelector('#refSound');
  const controls=new Map([...root.querySelectorAll('[id]')].map(node=>[node.id,node]));
  const find=id=>controls.get(id);
  const range=find('seek'),play=find(deviceCheck?'listen':'play'),speed=find('speed'),loop=find('loop');
  const replay=find('replay'),deviceState=find('device-state');
  const playbackRate=()=>Number(speed?.value||1);
  const tracks=[...videos,sound];
  const lifetime=new AbortController();
  const observe=(target,type,callback)=>target.addEventListener(type,callback,{signal:lifetime.signal});
  const frame=1/trial.evaluation_fps;
  const stats={watched:false,watch_seconds:0,max_drift_seconds:0,corrections:0,events:[]};
  let playing=false, starting=false, generation=0, focus=-1, contiguous=restore?.playback?.contiguous||0,last=0,raf=0,disposed=false;
  let restored=false, referenceFromStart=false, resumeTimer=0, waitingTimer=0, retries=0;
  let devicePhase='initial',devicePlayOrigin=null,devicePlayFailed=false;
  if(deviceCheck)stats.verified=false;
  if(restore){Object.assign(stats,restore.playback?.stats, {watched:restore.watched===true,events:restore.events||[]});}
  const log=(type,detail={})=>{if(stats.events.length<600)stats.events.push({type,time:clock(),...detail})};
  const active=()=>focus<0?videos:[videos[focus]];
  const clock=()=>active()[0].currentTime;
  const stamp=t=>{if(!range)return;range.value=t;find('time').textContent=t.toFixed(2)+' / '+trial.duration_sec.toFixed(2)+' 秒 · 帧 '+Math.min(Math.ceil(trial.duration_sec/frame)-1,Math.round(t/frame));};
  function seek(t){
    t=Math.max(0,Math.min(trial.duration_sec-frame,t));
    tracks.forEach(v=>{if(v.readyState>0&&Math.abs(v.currentTime-t)>0.001)v.currentTime=t});
    stamp(t);last=t;
  }
  function pause(reason='pause'){
    clearTimeout(resumeTimer);clearTimeout(waitingTimer);waitingTimer=0;
    const was=playing||starting;
    playing=false;starting=false;generation++;cancelAnimationFrame(raf);[...videos,sound].forEach(v=>v.pause());
    if(videos[0].readyState)seek(clock());
    if(deviceCheck&&(was||devicePhase==='buffering'))devicePhase=reason==='buffering'||reason==='audio_buffering'?'buffering':'paused';
    if(!deviceCheck)play.textContent='播放';
    if(was)log(reason);ready();
    if(was&&!disposed)notify();
  }
  function ready(){
    if(disposed)return false;
    const available=tracks.every(track=>track.readyState>=2&&!track.error);
    if(available&&!restored){restored=true;if(restore?.playback?.time)seek(restore.playback.time);}
    play.disabled=deviceCheck?tracks.some(track=>track.error):!available&&!playing&&!starting;
    replay.disabled=tracks.some(track=>track.readyState<1||track.error)||(!deviceCheck&&!stats.watched);
    if(range)range.disabled=!stats.watched;
    if(deviceCheck){
      const failed=tracks.some(track=>track.error)||devicePlayFailed;
      deviceState.textContent=failed?'播放失败':starting?'正在启动…':playing?'播放中':
        devicePhase==='buffering'?'缓冲中…':devicePhase==='paused'?'已暂停':!available?'加载中':'可播放';
      play.textContent=starting||playing?'暂停':devicePlayFailed?'重试播放':devicePhase==='paused'?'继续播放':'播放测试视频与声音';
    }
    return available;
  }
  function tick(){
    if(!playing||disposed)return;
    const t=clock(), delta=t-last;
    if(deviceCheck&&!stats.verified&&tracks.every((track,i)=>!track.paused&&track.currentTime>devicePlayOrigin[i]+0.05)){
      stats.verified=true;
      notify();
    }
    if(delta>0&&delta<0.5){
      stats.watch_seconds+=delta;
      if(!deviceCheck&&!stats.watched&&focus<0&&playbackRate()===1)contiguous+=delta;
    }
    last=t;stamp(t);
    const followers=[...active().slice(1),sound];
    let tolerance=frame;
    if(deviceCheck){
      const clocks=[t,...followers.map(track=>track.currentTime)];
      const spread=Math.max(...clocks)-Math.min(...clocks);
      stats.max_drift_seconds=Math.max(stats.max_drift_seconds,spread);
      if(spread>frame)tolerance=frame/2;
    }
    for(const v of followers){
      const drift=Math.abs(v.currentTime-t);
      stats.max_drift_seconds=Math.max(stats.max_drift_seconds,drift);
      if(drift>tolerance){v.currentTime=t;stats.corrections++;log('sync_correction',{drift});}
    }
    if(active()[0].ended||t>=trial.duration_sec-0.015){finish();return}
    raf=requestAnimationFrame(tick);
  }
  function finish(){
    if(!playing)return;
    if(!deviceCheck&&focus<0&&playbackRate()===1&&contiguous>=trial.duration_sec-5*frame&&!stats.watched){
      stats.watched=true;log('complete_1x');
    }
    pause('ended');
    if(loop?.checked){seek(0);start()}
  }
  async function start(){
    // A replay can seek an already loaded track back to metadata-only state.
    // play() will wait for decoding while preserving the click gesture.
    if(starting||playing||disposed||tracks.some(track=>track.error||!deviceCheck&&track.readyState<1))return;
    pauseReference();
    if(devicePlayFailed){devicePlayFailed=false;find('media-error').textContent='';}
    if(clock()>=trial.duration_sec-2*frame)seek(0);
    if(!stats.watched&&focus<0&&clock()<=frame)contiguous=0;
    seek(clock());last=clock();starting=true;
    if(deviceCheck){devicePlayOrigin=tracks.map(track=>track.currentTime);ready();}
    else {play.disabled=false;play.textContent='暂停';}
    const attempt=++generation;
    tracks.forEach(v=>v.playbackRate=playbackRate());
    try{
      await Promise.all([...active(),sound].map(v=>v.play()));
      if(disposed||generation!==attempt)return;
      starting=false;playing=true;play.textContent='暂停';ready();log('play',{speed:playbackRate(),focus});raf=requestAnimationFrame(tick);
     }catch(e){
      if(generation!==attempt||disposed)return;
      if(deviceCheck){stats.verified=false;devicePlayFailed=true;}
      pause();
      find('media-error').textContent=deviceCheck?'测试画面或声音未能播放，请重试。':'播放失败，请重试：'+e.message;
      log('play_error');
    }
  }
  const toggle=()=>{retries=0;if(playing||starting)pause();else start();};
  function buffer(track,reason){
    if(!playing||waitingTimer||track.seeking)return;
    waitingTimer=setTimeout(()=>{
      waitingTimer=0;
      if(!playing||track.readyState>=3)return;
      pause(reason);
      function resume(){
        if(disposed||document.hidden||retries>=12)return;
        if(ready()&&[...active(),sound].every(v=>v.readyState>=3)){retries++;start();}
        else resumeTimer=setTimeout(resume,120);
      }
      resumeTimer=setTimeout(resume,120);
    },180);
  }
  play.onclick=toggle;
  replay.onclick=()=>{pause();seek(0);contiguous=0;log('replay');start()};
  if(range)range.oninput=()=>{if(!stats.watched)return;const target=Number(range.value);pause();seek(target);log('seek');notify();};
  if(speed)speed.onchange=()=>{const was=playing;pause();log('speed',{value:speed.value});if(was)start()};
  if(loop)loop.onchange=()=>log('loop',{enabled:loop.checked});
  sound.volume=Number(localStorage.getItem('trajpg-volume')??1);find('volume').value=sound.volume;
  sound.muted=!deviceCheck&&localStorage.getItem('trajpg-muted')==='true';
  if(!deviceCheck)find('mute').setAttribute('aria-pressed',String(sound.muted));
  find('volume').oninput=e=>{sound.volume=Number(e.target.value);localStorage.setItem('trajpg-volume',sound.volume);if(refSound)refSound.volume=sound.volume};
  if(!deviceCheck)find('mute').onclick=e=>{sound.muted=!sound.muted;localStorage.setItem('trajpg-muted',sound.muted);if(refSound)refSound.muted=sound.muted;e.target.setAttribute('aria-pressed',String(sound.muted));};
  function step(n){if(!stats.watched)return;pause();seek((Math.round(clock()/frame)+n)*frame);log('frame',{step:n})}
  if(!deviceCheck){find('prev').onclick=()=>step(-1);find('next-frame').onclick=()=>step(1);}
  function key(e){if(e.repeat||e.target.matches('button,input,select,summary,video,textarea,a'))return;
    if(e.code==='Space'){e.preventDefault();toggle()}
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}
  }
  function pauseReference(){ref?.pause();refSound?.pause();}
  function hidden(){if(document.hidden){log('background');pause('background');pauseReference();notify();}}
  if(!deviceCheck)observe(document,'keydown',key);
  observe(document,'visibilitychange',hidden);
  observe(window,'pagehide',()=>{pause('background');pauseReference();});
  function setFocus(i){
    if(i===focus)return;
    const t=clock();pause();
    if(!stats.watched)contiguous=0;
    focus=i;
    const media=find('media');
    if(i>=0)media.dataset.focus=i;else delete media.dataset.focus;
    videos.forEach((v,j)=>v.closest('article').classList.toggle('focused',i===j));
    focusChoices.hidden=i<0;
    focusChoices.querySelectorAll('button').forEach((button,index)=>button.setAttribute('aria-pressed',String(index===i)));
    find('exit-focus').hidden=i<0;find('fullscreen').hidden=i<0;seek(i<0&&!stats.watched?0:t);log('focus',{slot:i});notify();
  }
  const focusChoices=find('focus-choices');
  if(!deviceCheck){
    focusChoices.querySelectorAll('button').forEach(button=>button.onclick=()=>setFocus(Number(button.dataset.index)));
    find('exit-focus').onclick=()=>setFocus(-1);
    find('fullscreen').onclick=()=>{const v=videos[focus];if(v?.requestFullscreen)v.requestFullscreen().catch(()=>v.webkitEnterFullscreen?.());else v?.webkitEnterFullscreen?.()};
  }
  videos.forEach((v,i)=>{
    const box=v.closest('article'),status=box.querySelector('.status'),retry=box.querySelector('.retry');
    if(!deviceCheck){box.querySelector('.focus').onclick=()=>setFocus(i);v.onclick=()=>setFocus(i);}
    observe(v,'loadeddata',()=>{status.textContent='可播放';retry.hidden=true;log('loaded',{slot:i});ready()});
    observe(v,'canplay',ready);
    observe(v,'waiting',()=>{if(active().includes(v))buffer(v,'buffering')});
    observe(v,'error',()=>{
      if(deviceCheck){stats.verified=false;find('media-error').textContent='测试视频加载失败，请重新加载。';}
      pause();status.textContent='加载失败';retry.hidden=false;log('media_error',{slot:i});
      if(deviceCheck)notify();
    });
    observe(v,'ended',()=>{if(v===active()[0])finish()});
    retry.onclick=()=>{status.textContent='加载中';if(deviceCheck)find('media-error').textContent='';v.load();ready();};
  });
  observe(sound,'canplay',ready);
  observe(sound,'error',()=>{
    if(deviceCheck)stats.verified=false;
    pause();find('media-error').textContent='共享音轨加载失败，请重试。';find('retry-audio').hidden=false;log('audio_error');
    if(deviceCheck)notify();
  });
  observe(sound,'waiting',()=>buffer(sound,'audio_buffering'));
  find('retry-audio').onclick=()=>{find('media-error').textContent='';find('retry-audio').hidden=true;sound.load()};
  if(ref){
    observe(ref,'play',()=>{
      pause();log('reference_play');
      if(ref.currentTime<0.05){referenceFromStart=true;find('ref-error').textContent='';}
      if(refSound){refSound.currentTime=ref.currentTime;refSound.play().catch(error=>{if(!disposed&&!ref.paused&&error.name!=='AbortError')refFailed();});}
    });
    observe(ref,'pause',()=>{refSound?.pause();log('reference_pause');});
    observe(ref,'seeking',()=>{referenceFromStart=ref.currentTime<0.05;});
    observe(ref,'seeked',()=>{if(refSound)refSound.currentTime=ref.currentTime;});
    observe(ref,'ratechange',()=>{if(ref.playbackRate!==1){referenceFromStart=false;ref.playbackRate=1;}});
    observe(ref,'ended',()=>{
      refSound?.pause();
      if(referenceFromStart&&!document.hidden&&!ref.error&&ref.currentTime>=ref.duration-frame){
        find('ref-error').textContent='';
        log('reference_complete');notify({referenceComplete:true});
      }else find('ref-error').textContent='请从头完整观看风格参考。';
      referenceFromStart=false;
    });
    function refFailed(){
      referenceFromStart=false;
      pauseReference();
      find('ref-error').textContent='参考视频暂时无法播放，请重试';
      find('retry-ref').hidden=false;
      notify({referenceError:true});
    }
    observe(ref,'error',refFailed);
    if(refSound)observe(refSound,'error',refFailed);
    observe(ref.closest('details'),'toggle',()=>{if(!ref.closest('details').open)pauseReference();});
    find('retry-ref').onclick=()=>{
      find('ref-error').textContent='';
      find('retry-ref').hidden=true;
      referenceFromStart=false;
      ref.load();refSound?.load();
      notify({referenceError:false});
    };
  }
  stamp(0);ready();log('trial_enter');
  return {stats,pause,pauseReference,snapshot(){const {events,...totals}=stats;return {time:focus<0?clock():0,contiguous:focus<0?contiguous:0,stats:totals};},dispose(){disposed=true;lifetime.abort();pause();pauseReference();if(deviceCheck)tracks.forEach(track=>{track.removeAttribute('src');track.load();});}};
}

window.MotionStudyPlayer = synchronize;
})();
