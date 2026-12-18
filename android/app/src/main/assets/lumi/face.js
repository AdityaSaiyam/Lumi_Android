import * as T from './three.module.js';
import {clamp} from './util.js';
import {createEyes} from './eyes.js';
import {createEnergy,loadNoise} from './energy.js';
import {capabilities,pipeline} from './graphics/pipeline.js';




const viewport=document.querySelector('#viewport');
async function launch(){
  const [{settings:config},noise]=await Promise.all([fetch('./settings.json').then(r=>r.json()),loadNoise()]);
  const renderer=new T.WebGLRenderer({alpha:true,antialias:false,powerPreference:'high-performance'});
  renderer.info.autoReset=false;renderer.autoClear=false;renderer.setClearColor(0,0);viewport.append(renderer.domElement);
  const camera=new T.PerspectiveCamera(36,1,.1,30);camera.position.z=6.2;
  const faceScene=new T.Scene(),energyScene=new T.Scene(),decor=new T.Scene();
  const head=new T.Group(),cloud=new T.Group();faceScene.add(head);energyScene.add(cloud);
  const eyes=createEyes(head,config.eyeMotion),energy=createEnergy(cloud,noise),u=energy.uniforms;
  // A depth-only core occludes the eyes when the viewer orbits behind Lumi.
  const core=new T.Mesh(new T.SphereGeometry(1,48,32),new T.MeshBasicMaterial({colorWrite:false}));
  core.scale.set(1.18,1.05,.80);core.renderOrder=-1;head.add(core);
  const ambient=new T.HemisphereLight(0xfff8e2,0x957080,1.4),rim=new T.DirectionalLight(0xc6bbff,1);rim.position.set(2,2,-1);faceScene.add(ambient,rim);
  const light=new T.DirectionalLight(0xffe9cb,2.6);light.position.set(-2,3,4);faceScene.add(light);

  const caps=capabilities(renderer),graph=pipeline(renderer,caps,viewport,camera,{faces:faceScene,energy:energyScene,decor,energyMaterial:energy.material});

  let failed=false,lost=false,warm=false,raf=0,quality=1,fence=null,hasSize=false;
  let revealed=location.hostname!=='lumi.invalid',adaptiveAllowed=revealed;
  const active=()=>!failed&&!lost&&!document.hidden&&window.lumiActive!==false&&(!warm||revealed);
  window.revealLumi=allowAdaptation=>{
    revealed=true;adaptiveAllowed=allowAdaptation;resetClock();
  };
  const schedule=()=>{if(active()&&!raf)raf=requestAnimationFrame(frame)};
  function resetClock(){
    cancelAnimationFrame(raf);raf=0;last=performance.now();nextFrame=0;
    sampleStart=last;frames=0;windowStart=last;windowFrames=goodWindows=0;schedule();
  }
  window.setLumiActive=value=>{window.lumiActive=value;resetClock()};
  function fail(){
    failed=true;cancelAnimationFrame(raf);raf=0;console.error('Lumi GPU failed');
  }
  renderer.debug.onShaderError=fail;
  renderer.domElement.addEventListener('webglcontextlost',event=>{event.preventDefault();lost=true;warm=false;fence=null;cancelAnimationFrame(raf);raf=0;console.info('Lumi GPU lost')});
  renderer.domElement.addEventListener('webglcontextrestored',()=>{graph.invalidate();resize();lost=failed=false;resetClock()});
  function configure(s){
    const a=T.MathUtils.degToRad(s.azimuth),e=T.MathUtils.degToRad(s.elevation);
    light.position.set(Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e));
    light.intensity=s.lighting?s.key:0;ambient.intensity=s.lighting?s.ambient:0;rim.intensity=s.lighting?s.rim:0;
    eyes.material.color.set(s.eyeColor);eyes.material.roughness=s.roughness;eyes.material.metalness=s.metalness;
    eyes.material.emissive.set(s.eyeColor);eyes.material.emissiveIntensity=s.emissive;eyes.material.reflectivity=s.reflectivity;
    u.offset.value.set((s.seed*0.618034)%1,(s.seed*0.414214)%1,(s.seed*0.732051)%1);
    u.lightDir.value.copy(light.position);
    const values={volumeOn:Number(s.volume),frequency:s.noiseScale3D,persistence:s.persistence,lacunarity:s.lacunarity,turbulence:s.turbulence,warp:s.warp,densityGain:s.density,depth:s.depth,jitter:Number(s.march==='Interleaved'),useNoise:Number(s.noise),smoothFlow:s.smoothing,illumination:s.lighting?s.key/2.2:0,algorithm:['Perlin fBm','Ridged fBm','Worley'].indexOf(s.algorithm),octaves:s.octaves};
    for(const [k,v] of Object.entries(values))u[k].value=v;

    for(const key of ['strength','detail','blur','deform'])u[key].value=s[key];
  }
  configure(config);
  function resize(){
    hasSize=viewport.clientWidth>0&&viewport.clientHeight>0;
    const changed=hasSize&&graph.resize(config,config.dynamic&&!config.lockScale?quality:1);
    if(!changed&&hasSize)return;
    if(fence){renderer.getContext().deleteSync(fence);fence=null}
    if(!revealed&&warm){warm=false;console.info('Lumi GPU lost');schedule()}
  }
  resize();
  new ResizeObserver(resize).observe(viewport);
  const {emotions,emotionDemo,floatMotion,faceTilt,eyeMotion}=config;
  const names=Object.keys(emotions);
  let mood=config.initialEmotion in emotions ? config.initialEmotion : names[0];
  let demoEnabled=false, elapsed=0;
  const demoGaze=new T.Vector2(),sensor=new T.Vector2(),gaze=new T.Vector2(),target=new T.Vector2();
  const caption=document.querySelector('#caption');
  const captionLimit=120;
  const segmenter=typeof Intl.Segmenter==='function' ? new Intl.Segmenter() : null;
  let captionText='';
  const pageEnds=[];
  function showCaption(text){
    if(text===captionText)return;
    const appended=captionText.length>0&&text.startsWith(captionText);
    // Earlier complete pages keep the same 120-grapheme lookahead. Repaginate
    // the last two so a split word or a combining character can move back.
    const keep=appended?Math.max(0,caption.children.length-2):0;
    const tail=text.slice(keep?pageEnds[keep-1]:0);
    pageEnds.length=keep;
    captionText=text;
    const chars=segmenter ? Array.from(segmenter.segment(tail),part=>part.segment) : Array.from(tail);
    const pages=[];
    for(let start=0;start<chars.length;){
      let end=Math.min(start+captionLimit,chars.length);
      if(end<chars.length){
        let split=end;
        while(split>start&&!/\s/u.test(chars[split-1]))split--;
        if(split>start)end=split;
      }
      pages.push(chars.slice(start,end).join(''));
      pageEnds.push((pageEnds.at(-1)||0)+pages.at(-1).length);
      start=end;
    }
    for(let i=0;i<pages.length;i++){
      const node=caption.children[keep+i]||caption.appendChild(document.createElement('div'));
      if(node.textContent!==pages[i])node.textContent=pages[i];
    }
    while(caption.children.length>keep+pages.length)caption.lastChild.remove();
    if(!appended)caption.scrollTop=0;
  }
  let mode='Calm',speakingMotion=0,listeningMotion=0;
  window.setLumiVoice=(state,emotion,text)=>{
    mode=state;
    mood=state==='Listening' ? 'Curious' : state==='Thinking' ? 'Concerned' :
      Object.hasOwn(emotions,emotion) ? emotion : 'Calm';
    if(document.body.dataset.mode!==state)document.body.dataset.mode=state;
    showCaption(text || (state==='Idle'||state==='Calm' ? 'Hey, Aditya.' : ''));
  };
  if(window.lumiVoiceSnapshot)window.setLumiVoice(...window.lumiVoiceSnapshot);
  window.setLumiGaze=(x,y)=>sensor.set(clamp(x,-1,1),clamp(y,-1,1));
  window.setLumiEmotionDemo=enabled=>{
    demoEnabled=Boolean(enabled);
    elapsed=0;
    demoGaze.set(0,0);
  };
  window.setLumiEmotionDemo(emotionDemo.enabled);
  const tint=new T.Color(emotions[mood].color);
  u.tint.value.copy(tint);
  u.gradientTint.value.set(emotions[mood].gradientColor ?? emotions[mood].color);
  let tempo=emotions[mood].tempo;
  let last=performance.now(),t=0,phase=0;
  const response=(dt,seconds)=>1-Math.exp(-dt/Math.max(.001,seconds));
  function tilt(input,degrees){
    return T.MathUtils.degToRad(clamp(input*config.motion,-1,1)*clamp(degrees,0,8));
  }
  document.addEventListener('visibilitychange',resetClock);
  const inverseRotation=new T.Quaternion();

  let nextFrame=0, sampleStart=0, frames=0;
  // Touch: tap = surprised, rub = shy, four quick taps = annoyed. Idle only.
  const reactions={tap:['Surprised',1],shy:['Affectionate',2.8],annoyed:['Angry',2]};
  let touch=null,press=null,taps=[];
  const isIdle=()=>mode==='Idle'||mode==='Calm';
  window.setLumiTouch=kind=>{
    if(!isIdle()||!Object.hasOwn(reactions,kind))return;
    if(touch?.kind===kind&&kind==='shy'){touch.time=Math.min(touch.time,.5);return}
    touch={kind,time:0,side:Math.random()<.5?-1:1};act=null;nextAct=3;
  };
  const onFace=e=>{const r=viewport.getBoundingClientRect();
    return Math.hypot(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)<r.width*.4};
  viewport.style.touchAction='none';
  viewport.addEventListener('pointerdown',e=>{if(!onFace(e))return;viewport.setPointerCapture(e.pointerId);
    press={x:e.clientX,y:e.clientY,path:0,at:performance.now()}});
  viewport.addEventListener('pointermove',e=>{if(!press)return;
    press.path+=Math.hypot(e.clientX-press.x,e.clientY-press.y);press.x=e.clientX;press.y=e.clientY;
    if(press.path>110&&onFace(e))window.setLumiTouch('shy')});
  viewport.addEventListener('pointerup',()=>{if(!press)return;const now=performance.now();
    if(press.path<12&&now-press.at<350){taps=taps.filter(x=>now-x<2000);taps.push(now);
      window.setLumiTouch(taps.length>=4?'annoyed':'tap')}
    press=null});
  viewport.addEventListener('pointercancel',()=>{press=null});
  // Idle life: an occasional glance, nod, shake or head tilt.
  const base=new T.Euler(0,0,0,'YXZ'),glance=new T.Vector2(),lengths={look:2.2,yes:1.4,no:1.6,tilt:2.4};
  let act=null,actTime=0,actSide=1,nextAct=3,idleWeight=0;
  function startAct(name){
    act=name;actTime=0;actSide=Math.random()<.5?-1:1;
    glance.set(actSide*(.55+.45*Math.random()),Math.random()*1.2-.6);
  }
  window.setLumiAct=name=>{if(Object.hasOwn(lengths,name))startAct(name)};
  const interval=1000/Number(config.fps);
  let windowStart=0,windowFrames=0,goodWindows=0;
  function frame(now){
    raf=0;if(!active())return;
    schedule();
    if(!hasSize)return;
    if(fence){
      const gl=renderer.getContext(),status=gl.clientWaitSync(fence,0,0);
      if(status===gl.TIMEOUT_EXPIRED)return;
      gl.deleteSync(fence);fence=null;
      if(gl.isContextLost())return;
      if(status===gl.WAIT_FAILED){fail();return}
      warm=true;console.info('Lumi GPU ready');resetClock();return;
    }
    if(interval&&now+.8<nextFrame)return;
    nextFrame=interval?(nextFrame&&now-nextFrame<interval?nextFrame+interval:now+interval):0;

    const elapsedSeconds=(now-last)/1000;
    const dt=Math.min(.12,elapsedSeconds);last=now;t+=dt;
    if(demoEnabled){
      elapsed+=elapsedSeconds;
      const period=Math.max(.1,emotionDemo.intervalSeconds);
      if(elapsed>=period){
        const advances=Math.floor(elapsed/period);
        elapsed%=period;
        const index=(names.indexOf(mood)+advances)%names.length;
        mood=names[index];
        // Distribute successive glances around the face.
        const angle=index*2.4;
        demoGaze.set(Math.cos(angle),Math.sin(angle)).multiplyScalar(emotionDemo.gazeAmount);
      }
    }
    if(touch&&((touch.time+=dt)>=reactions[touch.kind][1]||!isIdle()))touch=null;
    const wanted=touch&&reactions[touch.kind][0],feel=wanted&&emotions[wanted]?wanted:mood;
    const expression=emotions[feel],m=config.motion;
    const blend=response(dt,config.emotionTransitionSeconds);
    tempo+=(expression.tempo*(mode==='Speaking'?1.18:1)-tempo)*blend;
    u.time.value+=dt*m*config.speed*tempo;
    u.tint.value.lerp(tint.set(expression.color),blend);

    u.gradientTint.value.lerp(tint.set(expression.gradientColor ?? expression.color),blend);

    if(mode==='Speaking')target.set(0,-.85);
    else target.copy(sensor).add(demoGaze).clampScalar(-1,1);
    const idling=mode==='Idle'||mode==='Calm';
    idleWeight+=((idling?1:0)-idleWeight)*response(dt,.18);
    if(!act&&idling&&(nextAct-=dt)<=0){
      const r=Math.random();startAct(r<.55?'look':r<.75?'tilt':r<.88?'yes':'no');
    }
    let nod=0,shake=0,lean=0;
    if(act){
      actTime+=dt;
      const p=Math.min(1,actTime/lengths[act]),env=Math.sin(Math.PI*p)**2,wave=Math.sin(4*Math.PI*p)*Math.sin(Math.PI*p);
      if(act==='look'&&idling&&p<.75)target.copy(glance);
      if(act==='yes')nod=11*wave;
      if(act==='no')shake=15*wave;
      if(act==='tilt')lean=12*actSide*Math.min(1,env*1.8);
      if(p===1){act=null;nextAct=2.5+4*Math.random()}
    }
    let squash=0;
    if(touch){
      const p=touch.time/reactions[touch.kind][1],hold=Math.min(1,p*6,(1-p)*4);
      nod=shake=lean=0;
      if(touch.kind==='tap')squash=.09*Math.sin(3*Math.PI*p)*(1-p);
      if(touch.kind==='shy'){target.set(.75*touch.side,-.7);lean=10*touch.side*hold;shake=9*touch.side*hold;nod=5*hold;squash=.045*hold}
      if(touch.kind==='annoyed')shake=12*Math.sin(6*Math.PI*p)*(1-p);
    }
    gaze.lerp(target,response(dt,eyeMotion.sensorResponseSeconds));
    phase+=dt*2*Math.PI*tempo*m/Math.max(.2,floatMotion.periodSeconds);
    const rise=Math.sin(phase),sway=Math.sin(phase*.53);
    head.position.set(floatMotion.sway*sway*m,floatMotion.height*rise*m,floatMotion.depth*Math.cos(phase*.71)*m);
    const breath=floatMotion.stretch*Math.cos(phase)*m;
    head.scale.set(1-breath*.5,1+breath,1-breath*.5);
    const follow=response(dt,faceTilt.responseSeconds),idle=faceTilt.idleAmount;
    const pitch=tilt(-gaze.y+idle*rise,faceTilt.pitchDegrees);
    const yaw=tilt(gaze.x+idle*sway,faceTilt.yawDegrees);
    const roll=tilt(-.5*gaze.x+idle*Math.sin(phase*.69)+expression.asymmetry,faceTilt.rollDegrees);
    const rotation=head.rotation;
    base.set(base.x+(pitch-base.x)*follow,base.y+(yaw-base.y)*follow,base.z+(roll-base.z)*follow,'YXZ');
    const amount=T.MathUtils.degToRad(idleWeight*m);
    rotation.set(base.x+nod*amount,base.y+shake*amount,base.z+lean*amount,'YXZ');
    head.scale.x*=1+squash;head.scale.y*=1-squash;
    cloud.position.copy(head.position);cloud.rotation.copy(rotation);cloud.scale.copy(head.scale);
    speakingMotion+=(Number(mode==='Speaking')-speakingMotion)*blend;
    listeningMotion+=(Number(mode==='Listening')-listeningMotion)*blend;
    const flow=u.time.value;
    const ripple=speakingMotion*(.7*Math.sin(7*flow)+.3*Math.sin(11*flow))
      +listeningMotion*.64*Math.sin(3.4*flow);
    cloud.scale.x*=1-.023*ripple;
    cloud.scale.y*=1+.037*ripple;
    cloud.position.x+=.021*listeningMotion*Math.sin(2.2*flow);
    u.deform.value=config.deform+.24*speakingMotion+.13*listeningMotion+.12*ripple;
    if(config.eyes)eyes.update(dt,t,feel,expression,gaze,config.gaze,m,mode==='Thinking');
    u.steps.value=Math.max(8,Math.round(config.steps*(config.lockSteps?1:quality)));u.lightDir.value.copy(light.position).applyQuaternion(inverseRotation.copy(cloud.quaternion).invert());

    graph.render();
    if(!warm){
      // Drawing the full graph compiles its actual material variants and creates
      // all active attachments. Wait for submitted GPU work only at startup/restore.
      const gl=renderer.getContext();
      if(failed||gl.isContextLost())return;
      if(gl.getError()!==gl.NO_ERROR){fail();return}
      fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      if(!fence){fail();return}
      gl.flush();return;
    }
    windowFrames++;
    if(adaptiveAllowed&&config.adaptive&&now-windowStart>=Math.max(1000,config.cooldown*1000)){
      const mean=(now-windowStart)/windowFrames;
      goodWindows=mean<=interval*1.05?goodWindows+1:0;
      const delta=mean>interval*(1+config.sensitivity)?-.05:goodWindows>=3?config.recovery:0;
      const next=clamp(quality+delta,Math.max(.90,config.minScale),config.maxScale);
      if(next!==quality){
        quality=next;goodWindows=0;
        if(config.dynamic&&!config.lockScale)resize();
      }
      windowFrames=0;windowStart=now;
    }
    frames++;
    if(now-sampleStart>=10000){
      console.info('Lumi animation FPS '+(frames*1000/(now-sampleStart)).toFixed(1));
      frames=0;sampleStart=now;
    }
  }
  document.body.style.backgroundColor='rgba(0,0,0,'+clamp(config.activeBackgroundDim,0,1)+')';
  resetClock();
}
launch().catch(()=>console.error('Lumi GPU failed'));
