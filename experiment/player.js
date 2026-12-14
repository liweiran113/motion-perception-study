(() => {
'use strict';
// Reuse the audio context across trials. Each source is owned by its current page.
let sharedAudioContext;

function bufferedAudio(element, AudioContext) {
  const url=element.getAttribute('src');
  element.removeAttribute('src');
  element.load();
  const track=new EventTarget();
  let controller, download, decoded, source, gain;
  let offset=0, startedAt=0, rate=1, muted=false, volume=1, revision=0, closed=false;

  function load(){
    controller?.abort();
    controller=new AbortController();
    decoded=null;
    track.error=null;
    track.readyState=0;
    track.ended=false;
    const request=controller;
    download=fetch(url,{signal:request.signal}).then(response=>{
      if(!response.ok)throw Error('音轨下载失败（HTTP '+response.status+'）');
      return response.arrayBuffer();
    });
    download.catch(error=>{
      if(closed||request!==controller)return;
      track.error=error;
      track.dispatchEvent(new Event('error'));
    });
  }
  function position(){
    if(!source)return offset;
    return Math.min(track.duration,offset+(sharedAudioContext.currentTime-startedAt)*rate);
  }
  function stop(){
    revision++;
    if(!source)return;
    offset=position();
    source.onended=null;
    source.stop();
    source.disconnect();
    source=null;
  }
  function updateGain(){
    if(gain)gain.gain.value=muted?0:volume;
  }
  Object.defineProperties(track,{
    duration:{get:()=>decoded?.duration??NaN},
    currentTime:{get:position,set(value){stop();offset=value;track.ended=false;}},
    paused:{get:()=>!source},
    playbackRate:{get:()=>rate,set(value){rate=value;}},
    muted:{get:()=>muted,set(value){muted=value;updateGain();}},
    volume:{get:()=>volume,set(value){volume=value;updateGain();}}
  });
  Object.assign(track,{
    readyState:0,ended:false,error:null,
    pause:stop,
    load(){stop();load();},
    async play(){
      if(source)return;
      const attempt=++revision;
      // This executes synchronously inside the participant's click handler.
      if(navigator.audioSession){
        try{navigator.audioSession.type='playback';}catch{}
      }
      const context=sharedAudioContext??=new AudioContext();
      const unlocked=context.resume();
      const bytes=download;
      const decoding=decoded?Promise.resolve(decoded):bytes.then(data=>context.decodeAudioData(data.slice(0)));
      const [,buffer]=await Promise.all([unlocked,decoding]);
      if(closed||attempt!==revision)return;
      decoded=buffer;
      track.readyState=4;
      track.ended=false;
      if(offset>=buffer.duration)offset=0;
      if(!gain){gain=context.createGain();gain.connect(context.destination);}
      updateGain();
      const node=context.createBufferSource();
      node.buffer=buffer;
      node.playbackRate.value=rate;
      node.connect(gain);
      node.onended=()=>{
        if(source!==node)return;
        source=null;
        node.disconnect();
        offset=buffer.duration;
        track.ended=true;
        track.dispatchEvent(new Event('ended'));
      };
      startedAt=context.currentTime;
      source=node;
      node.start(0,offset);
      track.dispatchEvent(new Event('canplay'));
    },
    dispose(){closed=true;stop();controller.abort();gain?.disconnect();}
  });
  load();
  return track;
}

function synchronize(root,trial,notify,restore,{deviceCheck=false}={}) {
  const videos=[...root.querySelectorAll('.media video')];
  const audioElement=root.querySelector('#sound');
  const ref=root.querySelector('#ref'),referenceElement=root.querySelector('#refSound');
  const appleMobile=/iPhone|iPad|iPod/.test(navigator.userAgent)||
    (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const AudioContext=window.AudioContext||window.webkitAudioContext;
  const webAudio=appleMobile&&Boolean(AudioContext);
  const sound=webAudio?bufferedAudio(audioElement,AudioContext):audioElement;
  const refSound=webAudio&&referenceElement?bufferedAudio(referenceElement,AudioContext):referenceElement;
  const controls=new Map([...root.querySelectorAll('[id]')].map(node=>[node.id,node]));
  const find=id=>controls.get(id);
  const range=find('seek'),play=find(deviceCheck?'listen':'play'),speed=find('speed'),loop=find('loop');
  const replay=find('replay'),deviceState=find('device-state');
  const playbackRate=()=>Number(speed?.value||1);
  const tracks=[...videos,sound];
  const lifetime=new AbortController();
  const observe=(target,type,callback)=>target.addEventListener(type,callback,{signal:lifetime.signal});
  const frame=1/trial.evaluation_fps;
  const tolerance=appleMobile?Math.max(2*frame,0.1):frame;
  const correctionInterval=appleMobile?500:180;
  const trackProgress=new Map();
  const mediaError=find('media-error');
  const stats={watched:false,watch_seconds:0,max_drift_seconds:0,corrections:0,events:[]};
  let playing=false, starting=false, generation=0, focus=-1, contiguous=restore?.playback?.contiguous||0,last=0,raf=0,disposed=false;
  let restored=false, referenceFromStart=false, resumeTimer=0, waitingTimer=0, retries=0;
  let devicePhase='initial',devicePlayOrigin=null,devicePlayFailed=false;
  if(deviceCheck)stats.verified=false;
  if(restore){Object.assign(stats,restore.playback?.stats, {watched:restore.watched===true,events:restore.events||[]});}
  const log=(type,detail={})=>{if(stats.events.length<600)stats.events.push({type,time:clock(),...detail})};
  const active=()=>focus<0?videos:[videos[focus]];
  const clock=()=>webAudio||sound.readyState>0?sound.currentTime:active()[0].currentTime;
  const limit=()=>Number.isFinite(sound.duration)
    ?Math.min(trial.duration_sec,sound.duration):trial.duration_sec;
  const stamp=t=>{if(!range)return;range.value=t;find('time').textContent=t.toFixed(2)+' / '+trial.duration_sec.toFixed(2)+' 秒 · 帧 '+Math.min(Math.ceil(trial.duration_sec/frame)-1,Math.round(t/frame));};
  function seek(t){
    t=Math.max(0,Math.min(trial.duration_sec-frame,t));
    tracks.forEach(v=>{if((v.readyState>0||(webAudio&&v===sound))&&Math.abs(v.currentTime-t)>0.001)v.currentTime=t});
    stamp(t);last=t;
  }
  function pause(reason='pause'){
    clearTimeout(resumeTimer);clearTimeout(waitingTimer);waitingTimer=0;
    const was=playing||starting;
    playing=false;starting=false;generation++;cancelAnimationFrame(raf);[...videos,sound].forEach(v=>v.pause());
    if(reason==='ended'&&videos[0].readyState)seek(clock());
    if(deviceCheck&&(was||devicePhase==='buffering'))devicePhase=reason==='buffering'||reason==='audio_buffering'?'buffering':'paused';
    if(!deviceCheck)play.textContent='播放';
    if(was)log(reason);ready();
    if(was&&!disposed)notify();
  }
  function ready(){
    if(disposed)return false;
    const available=tracks.every(track=>(track.readyState>=2||(webAudio&&track===sound))&&!track.error);
    if(available&&!restored){restored=true;if(restore?.playback?.time)seek(restore.playback.time);}
    play.disabled=deviceCheck?tracks.some(track=>track.error):!available&&!playing&&!starting;
    replay.disabled=tracks.some(track=>(track.readyState<1&&!(webAudio&&track===sound))||track.error)||(!deviceCheck&&!stats.watched);
    if(range)range.disabled=!stats.watched;
    if(deviceCheck){
      const failed=tracks.some(track=>track.error)||devicePlayFailed;
      deviceState.textContent=failed?'播放失败':starting?'正在启动…':playing?'播放中':
        devicePhase==='buffering'?'播放中断，等待继续':devicePhase==='paused'?'已暂停':!available?'加载中':'可播放';
      play.textContent=starting||playing?'暂停':devicePlayFailed?'重试播放':['paused','buffering'].includes(devicePhase)?'继续播放':'播放测试视频与声音';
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
    const now=performance.now();
    // Audio is the master. Seeking the audible track on every small drift can break output.
    for(const track of [...active(),sound]){
      if(track.ended)continue;
      const progress=trackProgress.get(track);
      if(!progress)continue;
      if(Math.abs(track.currentTime-progress.time)>0.005){
        progress.time=track.currentTime;
        progress.advancedAt=now;
      }
      if(now-progress.advancedAt>1500){
        recover('media_stalled');
        return;
      }
      if(track===sound)continue;
      const drift=Math.abs(track.currentTime-t);
      stats.max_drift_seconds=Math.max(stats.max_drift_seconds,drift);
      if(track.seeking||track.readyState<2||t>=limit()-2*frame||drift<=tolerance){
        progress.driftSince=null;
        continue;
      }
      progress.driftSince??=now;
      if(now-progress.driftSince>=correctionInterval&&now-progress.correctedAt>=correctionInterval){
        track.currentTime=Math.max(0,Math.min(t,Number.isFinite(track.duration)?track.duration-frame:t));
        progress.correctedAt=now;
        progress.driftSince=null;
        stats.corrections++;
        log('sync_correction',{drift});
      }
    }
    if(sound.ended||t>=limit()-0.015){finish();return}
    raf=requestAnimationFrame(tick);
  }
  function finish(){
    if(!playing)return;
    const tail=clock()-last;
    if(tail>0&&tail<0.5){
      stats.watch_seconds+=tail;
      if(!deviceCheck&&!stats.watched&&focus<0&&playbackRate()===1)contiguous+=tail;
    }
    if(!deviceCheck&&focus<0&&playbackRate()===1&&contiguous>=limit()-5*frame && active().every(v=>v.ended||v.currentTime>=limit()-tolerance-2*frame)&&!stats.watched){
      stats.watched=true;log('complete_1x');
    }
    pause('ended');
    if(!deviceCheck&&!stats.watched)mediaError.textContent='本次播放未完整同步，请从头播放一次。';
    if(loop?.checked){seek(0);start()}
  }
  async function start(){
    // A replay can seek an already loaded track back to metadata-only state.
    // play() will wait for decoding while preserving the click gesture.
    if(starting||playing||disposed||tracks.some(track=>track.error||!deviceCheck&&track.readyState<1&&!(webAudio&&track===sound)))return;
    pauseReference();
    if(devicePlayFailed){devicePlayFailed=false;find('media-error').textContent='';}
    if(clock()>=limit()-2*frame){seek(0);if(!stats.watched)contiguous=0;}
    if(!stats.watched&&focus<0&&clock()<=frame)contiguous=0;
    const startAt=clock();
    // Keep the audio position on resume. Realign only the pictures before starting.
    for(const v of active()){
      v.muted=true;
      v.defaultMuted=true;
      v.playsInline=true;
      if(v.readyState>0&&Math.abs(v.currentTime-startAt)>tolerance)v.currentTime=startAt;
    }
    last=startAt;starting=true;
    mediaError.textContent='';
    if(deviceCheck){devicePlayOrigin=tracks.map(track=>track.currentTime);ready();}
    else {play.disabled=false;play.textContent='暂停';}
    const attempt=++generation;
    tracks.forEach(v=>v.playbackRate=playbackRate());
    try{
      // Invoke every play() synchronously inside the tap, audible media first.
      const audioStarted=sound.play();
      const picturesStarted=()=>Promise.all(active().map(v=>v.play()));
      // On iOS, start the muted pictures once audio decoding has completed.
      const requests=[audioStarted,webAudio?audioStarted.then(()=>{
        if(generation!==attempt||disposed)return;
        return picturesStarted();
      }):picturesStarted()];
      resumeTimer=setTimeout(()=>{if(starting&&generation===attempt)recover('start_timeout')},8000);
      await Promise.all(requests);
      if(disposed||generation!==attempt)return;
      clearTimeout(resumeTimer);
      const now=performance.now();
      trackProgress.clear();
      last=clock();
      for(const track of [...active(),sound]){
        trackProgress.set(track,{time:track.currentTime,advancedAt:now,correctedAt:now,driftSince:null});
      }
      find('retry-audio').hidden=true;
      starting=false;playing=true;play.textContent='暂停';ready();log('play',{speed:playbackRate(),focus});raf=requestAnimationFrame(tick);
     }catch(e){
      if(generation!==attempt||disposed)return;
      if(deviceCheck){stats.verified=false;devicePlayFailed=true;}
      if(webAudio)find('retry-audio').hidden=false;
      pause();
      find('media-error').textContent=deviceCheck?'测试画面或声音未能播放，请重试。':'播放失败，请重试：'+e.message;
      log('play_error');
    }
  }
  const toggle=()=>{retries=0;if(playing||starting)pause();else start();};
  function recover(reason){
    log(reason);
    pause('buffering');
    mediaError.textContent='播放中断。请点击播放继续；如果反复中断，请点击重播。';
    // Safari may reject audible playback restarted outside a fresh user gesture.
    if(appleMobile||++retries>2)return;
    resumeTimer=setTimeout(()=>{
      if(!disposed&&!document.hidden&&ready())start();
    },350);
  }
  function buffer(track,reason){
    if(!playing||waitingTimer||track.seeking)return;
    waitingTimer=setTimeout(()=>{
      waitingTimer=0;
      if(playing&&!track.ended&&!track.seeking&&track.readyState<3&&clock()<limit()-2*frame)recover(reason);
    },900);
  }
  play.onclick=toggle;
  replay.onclick=()=>{pause();seek(0);contiguous=0;log('replay');start()};
  if(range)range.oninput=()=>{if(!stats.watched)return;const target=Number(range.value);pause();seek(target);log('seek');notify();};
  if(speed)speed.onchange=()=>{const was=playing;pause();log('speed',{value:speed.value});if(was)start()};
  if(loop)loop.onchange=()=>log('loop',{enabled:loop.checked});
  sound.volume=deviceCheck?1:Number(localStorage.getItem('trajpg-volume')??1);find('volume').value=sound.volume;
  sound.muted=!deviceCheck&&localStorage.getItem('trajpg-muted')==='true';
  if(refSound){refSound.volume=sound.volume;refSound.muted=sound.muted;}
  if(!deviceCheck)find('mute').setAttribute('aria-pressed',String(sound.muted));
  if(appleMobile){
    const slider=find('volume');
    slider.disabled=true;
    const hint=document.createElement('small');
    hint.textContent='请使用 iPhone 或 iPad 的实体音量键调节媒体音量。';
    slider.closest('label').replaceWith(hint);
  }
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

    retry.onclick=()=>{status.textContent='加载中';if(deviceCheck)find('media-error').textContent='';v.load();ready();};
  });
  observe(sound,'canplay',ready);
  observe(sound,'ended',finish);
  observe(sound,'error',()=>{
    if(deviceCheck)stats.verified=false;
    pause();find('media-error').textContent='共享音轨加载失败，请重试。';find('retry-audio').hidden=false;log('audio_error');
    if(deviceCheck)notify();
  });
  observe(sound,'waiting',()=>buffer(sound,'audio_buffering'));
  find('retry-audio').onclick=()=>{find('media-error').textContent='';find('retry-audio').hidden=true;sound.load();ready()};
  if(ref){
    if(refSound){
      ref.controls=false;
      const referencePlay=document.createElement('button');
      referencePlay.type='button';
      referencePlay.className='secondary';
      referencePlay.textContent='播放风格参考';
      find('retry-ref').before(referencePlay);
      referencePlay.onclick=()=>{
        if(!ref.paused||!refSound.paused){pauseReference();return;}
        pause();
        refSound.currentTime=ref.currentTime;
        const audioStarted=refSound.play();
        Promise.all([audioStarted,webAudio?audioStarted.then(()=>{
          if(!disposed&&ref.closest('details').open&&!refSound.paused)return ref.play();
        }):ref.play()]).catch(error=>{
          if(!disposed&&error.name!=='AbortError')refFailed();
        });
      };
      observe(ref,'playing',()=>{referencePlay.textContent='暂停风格参考';});
      observe(ref,'pause',()=>{referencePlay.textContent='播放风格参考';});
    }
    observe(ref,'play',()=>{
      pause();log('reference_play');
      if(ref.currentTime<0.05){referenceFromStart=true;find('ref-error').textContent='';}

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
  return {stats,pause,pauseReference,snapshot(){const {events,...totals}=stats;return {time:focus<0?clock():0,contiguous:focus<0?contiguous:0,stats:totals};},dispose(){disposed=true;lifetime.abort();pause();pauseReference();[...tracks,ref,refSound].filter(Boolean).forEach(track=>{if(track.dispose){track.dispose();return;}track.removeAttribute('src');track.load();});}};
}

window.MotionStudyPlayer = synchronize;
})();

