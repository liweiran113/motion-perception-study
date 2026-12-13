(() => {
'use strict';
function synchronize(root,trial,notify,restore) {
  const videos=[...root.querySelectorAll('.media video')];
  const sound=root.querySelector('#sound'),ref=root.querySelector('#ref'),refSound=root.querySelector('#refSound');
  const controls=new Map([...root.querySelectorAll('[id]')].map(node=>[node.id,node]));
  const find=id=>controls.get(id);
  const range=find('seek'),play=find('play'),speed=find('speed'),loop=find('loop');
  const frame=1/trial.evaluation_fps;
  const stats={watched:false,watch_seconds:0,max_drift_seconds:0,corrections:0,events:[]};
  let playing=false, starting=false, generation=0, focus=-1, contiguous=restore?.playback?.contiguous||0,last=0,raf=0,disposed=false;
  let restored=false, referenceFromStart=false, resumeTimer=0, waitingTimer=0, retries=0;
  if(restore){Object.assign(stats,restore.playback?.stats, {watched:restore.watched===true,events:restore.events||[]});}
  const log=(type,detail={})=>{if(stats.events.length<600)stats.events.push({type,time:+range.value,...detail})};
  const active=()=>focus<0?videos:[videos[focus]];
  const clock=()=>active()[0].currentTime;
  const stamp=t=>{range.value=t;find('time').textContent=t.toFixed(2)+' / '+trial.duration_sec.toFixed(2)+' 秒 · 帧 '+Math.min(Math.ceil(trial.duration_sec/frame)-1,Math.round(t/frame));};
  function seek(t){
    t=Math.max(0,Math.min(trial.duration_sec-frame,t));
    [...videos,sound].forEach(v=>{if(v.readyState>0&&Math.abs(v.currentTime-t)>0.001)v.currentTime=t});
    stamp(t);last=t;
  }
  function pause(reason='pause'){
    clearTimeout(resumeTimer);clearTimeout(waitingTimer);waitingTimer=0;
    const was=playing||starting;
    playing=false;starting=false;generation++;cancelAnimationFrame(raf);[...videos,sound].forEach(v=>v.pause());
    if(videos[0].readyState)seek(clock());
    play.textContent='播放';if(was)log(reason);ready();
    if(was&&!disposed)notify();
  }
  function ready(){
    if(disposed)return false;
    const available=videos.every(v=>v.readyState>=2&&!v.error)&&sound.readyState>=2&&!sound.error;
    if(available&&!restored){restored=true;if(restore?.playback?.time)seek(restore.playback.time);}
    play.disabled=!available&&!playing&&!starting;find('replay').disabled=!available||!stats.watched;range.disabled=!stats.watched;
    return available;
  }
  function tick(){
    if(!playing||disposed)return;
    const t=clock(), delta=t-last;
    if(delta>0&&delta<0.5){
      stats.watch_seconds+=delta;
      if(!stats.watched && focus<0 && speed.value==='1')contiguous+=delta;
    }
    last=t;stamp(t);
    for(const v of [...active().slice(1),sound]){
      const drift=Math.abs(v.currentTime-t);
      stats.max_drift_seconds=Math.max(stats.max_drift_seconds,drift);
      if(drift>frame){v.currentTime=t;stats.corrections++;log('sync_correction',{drift});}
    }
    if(active()[0].ended||t>=trial.duration_sec-0.015){finish();return}
    raf=requestAnimationFrame(tick);
  }
  function finish(){
    if(!playing)return;
    if(focus<0&&speed.value==='1'&&contiguous>=trial.duration_sec-5*frame&&!stats.watched){
      stats.watched=true;log('complete_1x');
    }
    pause('ended');
    if(loop.checked){seek(0);start()}
  }
  async function start(){
    // A replay can seek an already loaded track back to metadata-only state.
    // play() will wait for decoding while preserving the click gesture.
    if(starting||playing||disposed||[...videos,sound].some(track=>track.readyState<1||track.error))return;
    ref?.pause();
    if(clock()>=trial.duration_sec-2*frame)seek(0);
    if(!stats.watched&&focus<0&&clock()<=frame)contiguous=0;
    seek(clock());last=clock();starting=true;
    play.disabled=false;play.textContent='暂停';
    const attempt=++generation;
    [...videos,sound].forEach(v=>v.playbackRate=Number(speed.value));
    try{
      await Promise.all([...active(),sound].map(v=>v.play()));
      if(disposed||generation!==attempt)return;
      starting=false;playing=true;play.textContent='暂停';log('play',{speed:Number(speed.value),focus});raf=requestAnimationFrame(tick);
    }catch(e){if(generation===attempt){pause();find('media-error').textContent='播放失败，请重试：'+e.message;log('play_error');}}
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
  find('replay').onclick=()=>{pause();seek(0);contiguous=0;log('replay');start()};
  range.oninput=()=>{if(!stats.watched)return;const target=Number(range.value);pause();seek(target);log('seek');notify();};
  speed.onchange=()=>{const was=playing;pause();log('speed',{value:speed.value});if(was)start()};
  loop.onchange=()=>log('loop',{enabled:loop.checked});
  sound.volume=Number(localStorage.getItem('trajpg-volume')??1);find('volume').value=sound.volume;
  sound.muted=localStorage.getItem('trajpg-muted')==='true';find('mute').setAttribute('aria-pressed',String(sound.muted));
  find('volume').oninput=e=>{sound.volume=Number(e.target.value);localStorage.setItem('trajpg-volume',sound.volume);if(refSound)refSound.volume=sound.volume};
  find('mute').onclick=e=>{sound.muted=!sound.muted;localStorage.setItem('trajpg-muted',sound.muted);if(refSound)refSound.muted=sound.muted;e.target.setAttribute('aria-pressed',String(sound.muted));};
  function step(n){if(!stats.watched)return;pause();seek((Math.round(clock()/frame)+n)*frame);log('frame',{step:n})}
  find('prev').onclick=()=>step(-1);find('next-frame').onclick=()=>step(1);
  function key(e){if(e.repeat||e.target.matches('button,input,select,summary,video,textarea,a'))return;
    if(e.code==='Space'){e.preventDefault();toggle()}
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}
  }
  function hidden(){if(document.hidden){log('background');pause('background');ref?.pause();notify();}}
  document.addEventListener('keydown',key);document.addEventListener('visibilitychange',hidden);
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
  focusChoices.querySelectorAll('button').forEach(button=>button.onclick=()=>setFocus(Number(button.dataset.index)));
  find('exit-focus').onclick=()=>setFocus(-1);
  find('fullscreen').onclick=()=>{const v=videos[focus];if(v?.requestFullscreen)v.requestFullscreen().catch(()=>v.webkitEnterFullscreen?.());else v?.webkitEnterFullscreen?.()};
  videos.forEach((v,i)=>{
    const box=v.closest('article'),status=box.querySelector('.status'),retry=box.querySelector('.retry');
    box.querySelector('.focus').onclick=()=>setFocus(i);
    v.onclick=()=>setFocus(i);
    v.addEventListener('loadeddata',()=>{status.textContent='已就绪';retry.hidden=true;log('loaded',{slot:i});ready()});
    v.addEventListener('canplay',ready);
    v.addEventListener('waiting',()=>{if(active().includes(v))buffer(v,'buffering')});
    v.addEventListener('error',()=>{pause();status.textContent='加载失败';retry.hidden=false;log('media_error',{slot:i})});
    v.addEventListener('ended',()=>{if(v===active()[0])finish()});
    retry.onclick=()=>{status.textContent='正在加载…';v.load();};
  });
  sound.oncanplay=ready;sound.onerror=()=>{pause();find('media-error').textContent='共享音轨加载失败，请重试或报告技术故障。';find('retry-audio').hidden=false;log('audio_error')};
  sound.onwaiting=()=>{buffer(sound,'audio_buffering')};
  find('retry-audio').onclick=()=>{find('media-error').textContent='';find('retry-audio').hidden=true;sound.load()};
  if(ref){
    ref.onplay=()=>{
      pause();log('reference_play');
      if(ref.currentTime<0.05)referenceFromStart=true;
      if(refSound){refSound.currentTime=ref.currentTime;refSound.play().catch(()=>{find('media-error').textContent='参考音轨无法播放。';});}
    };
    ref.onpause=()=>{refSound?.pause();log('reference_pause');};
    ref.onseeking=()=>{referenceFromStart=ref.currentTime<0.05;};
    ref.onseeked=()=>{if(refSound)refSound.currentTime=ref.currentTime;};
    ref.onratechange=()=>{if(ref.playbackRate!==1)referenceFromStart=false;ref.playbackRate=1;};
    ref.onended=()=>{
      refSound?.pause();
      if(referenceFromStart&&ref.currentTime>=ref.duration-frame){log('reference_complete');notify({referenceComplete:true});}
      else find('media-error').textContent='请从头完整观看风格参考。';
      referenceFromStart=false;
    };
    ref.onerror=()=>{
      find('media-error').textContent='参考视频加载失败，请重新加载或报告故障。';
      find('retry-ref').hidden=false;
    };
    find('retry-ref').onclick=()=>{find('media-error').textContent='';find('retry-ref').hidden=true;ref.load();};
  }
  stamp(0);ready();log('trial_enter');
  return {stats,pause,snapshot(){const {events,...totals}=stats;return {time:focus<0?clock():0,contiguous:focus<0?contiguous:0,stats:totals};},dispose(){disposed=true;pause();ref?.pause();document.removeEventListener('keydown',key);document.removeEventListener('visibilitychange',hidden)}};
}

window.MotionStudyPlayer = synchronize;
})();
