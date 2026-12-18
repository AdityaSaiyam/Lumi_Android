import * as T from './three.module.js';

// The two channels are the original seed-4317 gradient and Worley fields.
export async function loadNoise(){
  const response=await fetch('./energy.rg8');
  if(!response.ok)throw new Error('Noise texture unavailable');
  const data=new Uint8Array(await response.arrayBuffer()),size=64;
  if(data.length!==2*size**3)throw new Error('Incomplete noise texture');
  const tex=new T.Data3DTexture(data,size,size,size);
  tex.format=T.RGFormat;tex.minFilter=tex.magFilter=T.LinearFilter;
  tex.wrapR=tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.unpackAlignment=1;tex.needsUpdate=true;
  return tex;
}
export function createEnergy(root,texture){
  const uniforms={field:{value:texture},time:{value:0},tint:{value:new T.Color('#ff9956')},
    gradientTint:{value:new T.Color()},strength:{value:.72},detail:{value:.6},blur:{value:.3},deform:{value:.5},steps:{value:40},eye:{value:new T.Vector3()}};
  for(const key of ['frequency','persistence','lacunarity','turbulence','warp','densityGain','depth','jitter','useNoise','smoothFlow','illumination','volumeOn'])uniforms[key]={value:1};
  for(const key of ['algorithm','octaves'])uniforms[key]={value:0};
  uniforms.offset={value:new T.Vector3()};uniforms.lightDir={value:new T.Vector3(-.4,.5,.7)};
  const material=new T.ShaderMaterial({glslVersion:T.GLSL3,uniforms,transparent:true,premultipliedAlpha:true,
    depthWrite:false,vertexShader:`out vec3 point;
    void main(){point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`precision highp sampler3D;
    uniform sampler3D field;uniform float time,strength,detail,blur,deform;uniform int steps;
    uniform vec3 eye,tint,gradientTint;in vec3 point;layout(location=0) out vec4 result;
    #ifdef DEPTH_GUIDE
    layout(location=1) out vec4 depthGuide;
    #endif
    uniform float frequency,persistence,lacunarity,turbulence,warp,densityGain,depth,jitter,useNoise,smoothFlow,illumination,volumeOn;
    uniform int algorithm,octaves;uniform vec3 offset,lightDir;
    float n(vec3 p){vec2 f=texture(field,p+offset).rg;return algorithm==2?f.g-.5:algorithm==1?.32-abs(f.r-.5)*1.7:f.r-.5;}
    void main(){
      vec3 rd=normalize(point-eye);
      float b=dot(eye,rd),disc=b*b-dot(eye,eye)+1.42*1.42;
      if(disc<0.)discard;
      float start=-b-sqrt(disc),span=2.*sqrt(disc),ds=span/float(steps);
      // Without the volume, preview the noise on one curved sample surface.
      float impact=length(eye-b*rd),surface=-b-sqrt(max(0.,1.-impact*impact));
      if(volumeOn<.5&&impact>=1.04)discard;
      vec4 acc=vec4(0.);float depthSum=0.;
      float phase=mix(.5,fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))),jitter);
      for(int i=0;i<96;i++){
        if(i>=steps||acc.a>.989)break;
        vec3 p=eye+rd*(volumeOn>.5?start+(float(i)+phase)*ds:surface);
        float a=.64*p.y+.38*p.z+.1*sin(time*.28);
        vec3 q=p;q.z*=depth;q.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*q.xz;
        vec3 drift=vec3(.012,-.009,.007)*time;
        float broad=0.,mid=0.,swirl=0.;
        if(useNoise>.5){
          vec3 coord=q*.18*frequency+drift;
          broad=n(coord);
          // Continuous advection blends adjacent flow samples along the streamline.
          if(smoothFlow>.001)broad=mix(broad,n(coord-vec3(.012,-.009,.007)*smoothFlow),smoothFlow*.48);
          float amp=1.,freq=1.,previous=broad;swirl=broad;
          for(int octave=1;octave<6;octave++){
            if(octave>=octaves)break;freq*=lacunarity;amp*=persistence;
            previous=n(coord*freq+warp*.24*previous+vec3(.17,.29,.43)*float(octave));
            if(octave==1)mid=previous;
            swirl+=amp*previous*mix(1.,detail,step(2.,float(octave)));
          }
        }
        float r=length(p)+deform*(.27*broad+.10*mid);
        float edge=1.-smoothstep(.95,1.15,r);
        if(edge==0.&&volumeOn>.5)continue;
        float band=r+.22*p.y-.15*p.x+swirl*turbulence*(.25+strength);
        float fold=.5+.5*cos(21.*band+2.*q.z);
        float silk=pow(fold,5.6);
        float shell=exp(-16.*(r-.89)*(r-.89));
        float density=edge*(.32+shell*(.75+silk*(1.5+2.8*strength))+strength*(mid+.5));
        float alpha=volumeOn>.5?1.-exp(-ds*density*2.35*densityGain):1.-smoothstep(.96,1.04,impact);
        float light=clamp(.40+dot(normalize(lightDir),p)*.58*illumination+.60*swirl+.35*silk,0.,1.);
        float gradient=smoothstep(-.7,.7,p.x*.68-p.y*.75);
        vec3 hue=sqrt(mix(tint,gradientTint,gradient));
        vec3 shade=mix(hue*.23+vec3(.035,.018,.048),hue,light);
        shade=mix(shade,mix(hue,vec3(1.,.97,.94),.68),clamp(silk*shell*(.29+.47*light)+light*light*.30,0.,.9));
        float cool=smoothstep(.12,.98,p.x*.63-p.y*.67+.4*mid);
        shade=mix(shade,hue*.73+.16*silk,cool*.63);
        vec3 linearShade=mix(shade/12.92,pow((shade+.055)/1.055,vec3(2.4)),step(vec3(.04045),shade));
        linearShade*=1.+.45*silk*shell;
        depthSum+=(1.-acc.a)*alpha*clamp(.5+dot(p,rd)/2.84,0.,1.);
        acc.rgb+=(1.-acc.a)*alpha*linearShade;acc.a+=(1.-acc.a)*alpha;
        if(volumeOn<.5)break;
      }
      result=acc;
      #ifdef DEPTH_GUIDE
      depthGuide=vec4(vec3(depthSum),acc.a);
      #endif
    }`});
  const body=new T.Mesh(new T.BoxGeometry(2.86,2.86,2.86),material);
  body.scale.set(1.26,1.13,.87);root.add(body);
  body.onBeforeRender=(_r,_s,camera)=>body.worldToLocal(uniforms.eye.value.copy(camera.position));
  return {uniforms,material};
}
