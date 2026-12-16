import * as T from './three.module.js';
import {clamp} from './util.js';
import {createEyes} from './eyes.js';
import {createEnergy} from './energy.js';
import {capabilities,pipeline} from './graphics/pipeline.js';




const viewport=document.querySelector('#viewport');
const {settings:config}=await fetch('./settings.json').then(response=>response.json());
function launch(){
  const renderer=new T.WebGLRenderer({alpha:true,antialias:false,powerPreference:'high-performance'});
  renderer.info.autoReset=false;renderer.autoClear=false;renderer.setClearColor(0,0);viewport.append(renderer.domElement);
  const camera=new T.PerspectiveCamera(36,1,.1,30);camera.position.z=6.2;
  const faceScene=new T.Scene(),energyScene=new T.Scene(),decor=new T.Scene();
  const head=new T.Group(),cloud=new T.Group();faceScene.add(head);energyScene.add(cloud);
  const eyes=createEyes(head,config.eyeMotion),energy=createEnergy(cloud),u=energy.uniforms;
  // A depth-only core occludes the eyes when the viewer orbits behind Lumi.
  const core=new T.Mesh(new T.SphereGeometry(1,48,32),new T.MeshBasicMaterial({colorWrite:false}));
  core.scale.set(1.18,1.05,.80);core.renderOrder=-1;head.add(core);
  const ambient=new T.HemisphereLight(0xfff8e2,0x957080,1.4),rim=new T.DirectionalLight(0xc6bbff,1);rim.position.set(2,2,-1);faceScene.add(ambient,rim);
  const light=new T.DirectionalLight(0xffe9cb,2.6);light.position.set(-2,3,4);faceScene.add(light);

  const caps=capabilities(renderer),graph=pipeline(renderer,caps,viewport,camera,{faces:faceScene,energy:energyScene,decor,energyMaterial:energy.material});

  let lost=false;
  renderer.domElement.addEventListener('webglcontextlost',event=>{event.preventDefault();lost=true});
  renderer.domElement.addEventListener('webglcontextrestored',()=>{graph.resize(config,1);lost=false});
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
  graph.resize(config,1);
  new ResizeObserver(()=>graph.resize(config,1)).observe(viewport);
  const {emotions,emotionDemo,floatMotion,faceTilt,eyeMotion}=config;
  const names=Object.keys(emotions);
  let mood=config.initialEmotion in emotions ? config.initialEmotion : names[0];
  let demoEnabled=false, elapsed=0;
  const demoGaze=new T.Vector2(),sensor=new T.Vector2(),gaze=new T.Vector2(),target=new T.Vector2();
  const caption=document.querySelector('#caption');
  const captionLimit=120;
  const segmenter=typeof Intl.Segmenter==='function' ? new Intl.Segmenter() : null;
  let captionText='';
  function showCaption(text){
    if(text===captionText)return;
    captionText=text;
    const chars=segmenter ? Array.from(segmenter.segment(text),part=>part.segment) : Array.from(text);
    const pages=[];
    for(let start=0;start<chars.length;){
      let end=Math.min(start+captionLimit,chars.length);
      if(end<chars.length){
        let split=end;
        while(split>start&&!/\s/u.test(chars[split-1]))split--;
        if(split>start)end=split;
      }
      const page=document.createElement('div');
      page.textContent=chars.slice(start,end).join('');
      pages.push(page);
      start=end;
    }
    caption.replaceChildren(...pages);
    caption.scrollTop=0;
  }
  let mode='Calm',speakingMotion=0,listeningMotion=0;
  window.setLumiVoice=(state,emotion,text)=>{
    mode=state;
    mood=state==='Listening' ? 'Curious' : state==='Thinking' ? 'Concerned' :
      Object.hasOwn(emotions,emotion) ? emotion : 'Calm';
    showCaption(text);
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
  document.addEventListener('visibilitychange',()=>{last=performance.now()});
  const inverseRotation=new T.Quaternion();

  let nextFrame=0, sampleStart=0, frames=0;
  const interval=1000/Number(config.fps);
  function frame(now){
    requestAnimationFrame(frame);
    if(document.hidden||lost)return;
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
    const expression=emotions[mood],m=config.motion;
    const blend=response(dt,config.emotionTransitionSeconds);
    tempo+=(expression.tempo*(mode==='Speaking'?1.18:1)-tempo)*blend;
    u.time.value+=dt*m*config.speed*tempo;
    u.tint.value.lerp(tint.set(expression.color),blend);

    u.gradientTint.value.lerp(tint.set(expression.gradientColor ?? expression.color),blend);

    if(mode==='Speaking')target.set(0,-.85);
    else target.copy(sensor).add(demoGaze).clampScalar(-1,1);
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
    rotation.set(rotation.x+(pitch-rotation.x)*follow,rotation.y+(yaw-rotation.y)*follow,
      rotation.z+(roll-rotation.z)*follow,'YXZ');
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
    if(config.eyes)eyes.update(dt,t,mood,expression,gaze,config.gaze,m);
    u.steps.value=Math.max(8,Math.round(config.steps));u.lightDir.value.copy(light.position).applyQuaternion(inverseRotation.copy(cloud.quaternion).invert());

    graph.render();
    frames++;
    if(now-sampleStart>=10000){
      console.info('Lumi animation FPS '+(frames*1000/(now-sampleStart)).toFixed(1));
      frames=0;sampleStart=now;
    }
  }
  document.body.style.backgroundColor='rgba(0,0,0,'+clamp(config.activeBackgroundDim,0,1)+')';
  requestAnimationFrame(frame);
}
launch();
