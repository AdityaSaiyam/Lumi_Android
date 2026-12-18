import * as T from '../three.module.js';
import {SMAAPass} from './SMAAPass.js';
import {FXAAShader} from './FXAAShader.js';

export function capabilities(renderer){
  const gl=renderer.getContext(),supported=format=>Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER,format,gl.SAMPLES)||[]);
  const hdr=!!gl.getExtension('EXT_color_buffer_float');
  const color=supported(gl.RGBA8),floating=hdr?supported(gl.RGBA16F):[],depth=supported(gl.DEPTH_COMPONENT16);
  return {hdr,samples:[2,4,8].filter(x=>color.includes(x)&&depth.includes(x)&&(!hdr||floating.includes(x))),max:Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE),gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)),timer:gl.getExtension('EXT_disjoint_timer_query_webgl2')};
}
const vertex='varying vec2 uv0;void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}';
function shader(code,values){
  return new T.ShaderMaterial({depthTest:false,depthWrite:false,blending:T.NoBlending,toneMapped:false,vertexShader:vertex,
    uniforms:Object.fromEntries(Object.entries(values).map(([k,value])=>[k,{value}])),fragmentShader:'varying vec2 uv0;\n'+code});
}
const vec=()=>new T.Vector2();
const filter=shader(`uniform sampler2D src,guide;uniform vec2 axis;uniform int mode;uniform bool guided;
void main(){vec2 d=axis;if(guided){vec4 g=texture2D(guide,uv0);d*=.4+2.*g.r/max(.01,g.a);}
 if(mode==0){gl_FragColor=texture2D(src,uv0)*.375+(texture2D(src,uv0+d)+texture2D(src,uv0-d))*.25+(texture2D(src,uv0+2.*d)+texture2D(src,uv0-2.*d))*.0625;}
 else{gl_FragColor=(texture2D(src,uv0+d)+texture2D(src,uv0-d)+texture2D(src,uv0+vec2(d.x,-d.y))+texture2D(src,uv0+vec2(-d.x,d.y)))*.25;}}`,
  {src:null,guide:null,axis:vec(),mode:0,guided:false});
const combine=shader(`uniform sampler2D eyes,body,soft;uniform float blurMix;
void main(){vec4 b=mix(texture2D(body,uv0),texture2D(soft,uv0),blurMix),e=texture2D(eyes,uv0);gl_FragColor=e+b*(1.-e.a);}`,{eyes:null,body:null,soft:null,blurMix:0});
combine.blending=T.NormalBlending;combine.transparent=true;combine.premultipliedAlpha=true;
const extract=shader(`uniform sampler2D src;uniform float threshold;void main(){vec4 c=texture2D(src,uv0);float l=dot(c.rgb,vec3(.2126,.7152,.0722));float w=smoothstep(threshold*.65,threshold*1.35,l);gl_FragColor=c*w;}`,{src:null,threshold:.6});
const grade=shader(`#include <tonemapping_pars_fragment>
uniform sampler2D src,glow;uniform vec2 pixel;uniform float bloom,contrast,saturation,brightness,gammaValue,temperature,vignette,sharpen,chroma;
uniform bool dither,enabled;uniform int tone;uniform float sampleSpan;
vec4 readScene(vec2 uv){if(sampleSpan<=1.)return texture2D(src,uv);
vec4 c=vec4(0.);for(int x=0;x<3;x++)for(int y=0;y<3;y++)c+=texture2D(src,uv+(vec2(float(x),float(y))-1.)*pixel*sampleSpan/3.);return c/9.;}
void main(){vec4 c=readScene(uv0);vec4 b=texture2D(glow,uv0)*bloom;
c.rgb+=b.rgb;c.a=clamp(c.a+b.a*(1.-c.a),0.,1.);
if(c.a<.0001){gl_FragColor=vec4(0.);return;}
vec3 rgb=c.rgb/c.a;
if(enabled){
 if(sharpen>0.){vec4 n=(texture2D(src,uv0+vec2(pixel.x,0.))+texture2D(src,uv0-vec2(pixel.x,0.))+texture2D(src,uv0+vec2(0.,pixel.y))+texture2D(src,uv0-vec2(0.,pixel.y)))*.25;rgb+=sharpen*(rgb-n.rgb/max(.001,n.a));}
 if(chroma>0.){vec2 p=(uv0-.5)*pixel*chroma;vec4 r=texture2D(src,uv0+p),b2=texture2D(src,uv0-p);rgb.rb=mix(rgb.rb,vec2(r.r/max(.001,r.a),b2.b/max(.001,b2.a)),.6);}
 rgb=max(vec3(0.),rgb*brightness*vec3(1.+temperature*.18,1.,1.-temperature*.18));
 if(tone==0)rgb=NeutralToneMapping(rgb);else if(tone==1)rgb=LinearToneMapping(rgb);else if(tone==2)rgb=ACESFilmicToneMapping(rgb);else if(tone==3)rgb=ReinhardToneMapping(rgb);else rgb=AgXToneMapping(rgb);
 rgb=mix(vec3(dot(rgb,vec3(.2126,.7152,.0722))),rgb,saturation);rgb=(rgb-.18)*contrast+.18;
 rgb=pow(max(rgb,vec3(0.)),vec3(1./gammaValue))*(1.-vignette*smoothstep(.1,.73,length(uv0-.5)));
}
rgb=mix(12.92*rgb,1.055*pow(max(rgb,vec3(0.)),vec3(1./2.4))-.055,step(vec3(.0031308),rgb));
if(enabled&&dither)rgb+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.;
gl_FragColor=vec4(clamp(rgb,0.,1.)*c.a,c.a);}`,
  {src:null,glow:null,pixel:vec(),bloom:0,contrast:1,saturation:1,brightness:1,gammaValue:1,temperature:0,vignette:0,sharpen:0,chroma:0,dither:true,enabled:true,tone:0,toneMappingExposure:1,sampleSpan:1});
// Integrate patches of the live volume over a wider, low-resolution light field.
// Two falloff distances keep the nearest color local and let a little travel farther.
const scatter=shader(`uniform sampler2D body;uniform float fieldScale,spread,strength;
void main(){
 vec2 p=(uv0-.5)*fieldScale+.5;
 vec3 light=vec3(0.);float weight=0.;
 for(int j=0;j<8;j++)for(int i=0;i<8;i++){
   vec2 q=(vec2(float(i),float(j))+.5)/8.;
   vec4 source=texture2D(body,q);
   vec2 d=(p-q)/spread;
   float r=dot(d,d);
   float w=(exp(-r*2.)+.22*exp(-r*.65))/(64.*spread*spread);
   light+=source.rgb*w;weight+=source.a*w;
 }
 vec3 hue=light/max(weight,.0001);
 float peak=max(hue.r,max(hue.g,hue.b));
 float edge=1.-smoothstep(.41,.5,max(abs(uv0.x-.5),abs(uv0.y-.5)));
 float alpha=clamp(strength*weight*sqrt(peak)*edge,0.,1.);
 // Encode the emitted light for composition over the transparent Android view.
 vec3 color=pow(clamp(hue/max(peak,.001),0.,1.),vec3(.62));
 gl_FragColor=vec4(color*alpha,alpha);
}`,{body:null,fieldScale:2,spread:.28,strength:.21});
const surround=shader(`uniform sampler2D face,field;uniform float fieldScale;
void main(){
 vec2 uv=(uv0-.5)*fieldScale+.5;
 vec4 f=vec4(0.);
 if(all(greaterThanEqual(uv,vec2(0.)))&&all(lessThanEqual(uv,vec2(1.))))f=texture2D(face,uv);
 gl_FragColor=f+texture2D(field,uv0)*(1.-f.a);
}`,{face:null,field:null,fieldScale:2});
const temporal=shader(`uniform sampler2D src,history;uniform float weight;uniform vec2 pixel;
void main(){vec4 c=texture2D(src,uv0),lo=c,hi=c;
for(int i=0;i<4;i++){vec2 d=i==0?vec2(1,0):i==1?vec2(-1,0):i==2?vec2(0,1):vec2(0,-1);vec4 n=texture2D(src,uv0+d*pixel);lo=min(lo,n);hi=max(hi,n);}
vec4 h=texture2D(history,uv0);float w=weight*(1.-smoothstep(.03,.32,abs(h.a-c.a)));gl_FragColor=mix(c,clamp(h,lo,hi),w);}`,
  {src:null,history:null,weight:0,pixel:vec()});
const copy=shader('uniform sampler2D src;void main(){gl_FragColor=texture2D(src,uv0);}',{src:null});
function set(mat,values){for(const [k,v] of Object.entries(values))mat.uniforms[k].value=v}
const halton=(i,b)=>{let f=1,r=0;while(i){f/=b;r+=f*(i%b);i=Math.floor(i/b)}return r};

export function pipeline(renderer,caps,viewport,camera,{faces,energy,decor,energyMaterial}){
  const scene=new T.Scene(),ortho=new T.Camera(),quad=new T.Mesh(new T.PlaneGeometry(2,2));scene.add(quad);
  const fxaa=new T.ShaderMaterial({...FXAAShader,depthTest:false,depthWrite:false,blending:T.NoBlending});
  const blank=new T.DataTexture(new Uint8Array(4),1,1);blank.needsUpdate=true;
  const pool=new Map(),used=new Set();let fieldScale=1,s,w,h,ew,eh,nw,nh,cw,ch,capRatio=1,frame=0,historyValid=false,smaa=null,quality='',estimate=0;
  function target(id,width,height,{depth=false,samples=0,count=1,byte=false}={}){
    width=Math.max(1,Math.round(width));height=Math.max(1,Math.round(height));
    const type=s.hdr&&!byte?T.HalfFloatType:T.UnsignedByteType;
    let rt=pool.get(id);
    if(!rt||rt.texture.type!==type||rt.samples!==samples||rt.textures.length!==count){
      rt?.dispose();rt=new T.WebGLRenderTarget(width,height,{type,depthBuffer:depth,samples,count});pool.set(id,rt);
    }else if(rt.width!==width||rt.height!==height)rt.setSize(width,height);
    if(allocationChanged)used.add(id);return rt;
  }
  function draw(mat,dest,clear=false){renderer.setRenderTarget(dest);if(clear)renderer.clear();quad.material=mat;renderer.render(scene,ortho)}
  let lastSize,allocationChanged=true;
  function resize(settings,scale){
    const vw=viewport.clientWidth,vh=viewport.clientHeight;
    if(!vw||!vh)return;
    const resizeKey=[vw,vh,devicePixelRatio,scale].join('/');
    if(s===settings&&resizeKey===lastSize)return;
    lastSize=resizeKey;allocationChanged=true;s=settings;historyValid=false;
    const dpr=s.dpr==='Device'?devicePixelRatio:+s.dpr,ss=s.aa==='SSAA'?s.supersample:1;
    const base=vw*vh*(dpr*s.globalScale)**2,bytes=s.hdr?8:4;
    // Budget all simultaneous targets, including depth/MSAA and blur pyramids.
    const eyeCost=s.eyes?s.eyeScale**2*(bytes+4)*(1+(s.aa==='MSAA'?+s.samples:0)):0;
    const volumeCost=s.volume||s.noise?(s.noiseScale*scale)**2*bytes*(1+Number(s.depthBlur)+3*s.blurScale**2):0;
    const cost=base*(ss**2*(bytes*1.45+eyeCost+volumeCost)+32);
    const maxAxis=Math.max(vw,vh)*dpr*s.globalScale*ss*Math.max(1,s.eyeScale,s.noiseScale*scale);
    capRatio=Math.min(1,Math.sqrt((Number(s.targetBudget)||Infinity)*1024**2/cost),caps.max/maxAxis);
    w=Math.max(1,Math.round(vw*dpr*s.globalScale*capRatio));h=Math.max(1,Math.round(vh*dpr*s.globalScale*capRatio));
    cw=Math.max(1,Math.round(w*ss));ch=Math.max(1,Math.round(h*ss));
    ew=Math.max(1,Math.round(cw*s.eyeScale));eh=Math.max(1,Math.round(ch*s.eyeScale));
    nw=Math.max(1,Math.round(cw*s.noiseScale*scale));nh=Math.max(1,Math.round(ch*s.noiseScale*scale));
    fieldScale=s.surroundLight.enabled&&s.surroundLight.strength>0&&(s.volume||s.noise)
      ? Math.min(2,caps.max/Math.max(w,h)) : 1;
    viewport.style.setProperty('--light-field',(fieldScale*100)+'%');
    const width=Math.round(w*fieldScale),height=Math.round(h*fieldScale);
    if(renderer.domElement.width!==width||renderer.domElement.height!==height)renderer.setSize(width,height,false);
    camera.aspect=vw/vh;camera.position.z=Math.max(6,6/camera.aspect);camera.updateProjectionMatrix();
    if(s.aa!=='SMAA'&&smaa){smaa.dispose();smaa=null}
    if(s.aa==='SMAA'){
      if(!smaa){smaa=new SMAAPass(w,h);smaa.edgesRT.texture.type=T.UnsignedByteType;smaa.weightsRT.texture.type=T.UnsignedByteType;smaa.clear=true}
      smaa.setSize(w,h);
      smaa.materialWeights.defines.SMAA_MAX_SEARCH_STEPS={Low:4,Medium:8,High:16}[s.aaQuality];smaa.materialWeights.needsUpdate=true;
    }
    if(quality!==s.aaQuality){quality=s.aaQuality;fxaa.fragmentShader=FXAAShader.fragmentShader.replace('0.0312',{Low:'0.07',Medium:'0.0312',High:'0.015'}[quality]);fxaa.needsUpdate=true}
    const guide=s.blurEnabled&&s.depthBlur;
    if(('DEPTH_GUIDE' in energyMaterial.defines)!==guide){energyMaterial.defines=guide?{DEPTH_GUIDE:1}:{};energyMaterial.needsUpdate=true}
    return true;
  }
  function render(){
    if(allocationChanged)used.clear();renderer.info.reset();
    if(s.aa==='TAA'){const i=1+(frame%8);camera.setViewOffset(w,h,halton(i,2)-.5,halton(i,3)-.5,w,h)}
    let body=null,eyes=null,soft=null,glow=null;
    if(s.volume||s.noise){body=target('body',nw,nh,{count:s.depthBlur&&s.blurEnabled?2:1});renderer.setRenderTarget(body);renderer.clear();renderer.render(energy,camera)}
    if(s.eyes){eyes=target('eyes',ew,eh,{depth:true,samples:s.aa==='MSAA'?+s.samples:0});renderer.setRenderTarget(eyes);renderer.clear();renderer.render(faces,camera)}
    if(body&&s.blurEnabled&&s.blur>0&&s.radius>0){
      soft=body;const bw=nw*s.blurScale,bh=nh*s.blurScale;
      set(filter,{guide:body.textures[1]||blank,guided:s.depthBlur,mode:s.kernel==='Gaussian'?0:1});
      function tap(id,div,x,y){
        const dest=target(id,bw/div,bh/div);set(filter,{src:soft.texture});filter.uniforms.axis.value.set(x/soft.width,y/soft.height);draw(filter,dest);soft=dest;
      }
      const x=s.radius*(1+s.direction),y=s.radius*(1-s.direction);
      if(s.kernel==='Dual Kawase'){
        for(let i=1;i<=s.iterations;i++)tap('down'+i,2**i,x,y);
        for(let i=s.iterations-1;i>=0;i--)tap('up'+i,2**i,x*.6,y*.6);
      }else for(let i=0;i<s.iterations;i++){
        if(s.kernel==='Gaussian'){tap('blurX',1,x,0);tap('blurY',1,0,y)}
        else tap('kawase'+(i%2),1,x*(i+1),y*(i+1));
      }
    }
    const combined=target('scene',cw,ch);renderer.setRenderTarget(combined);renderer.clear();if(s.decor&&decor.children.length)renderer.render(decor,camera);
    if(s.aa==='TAA')camera.clearViewOffset();
    set(combine,{body:body?.texture||blank,eyes:eyes?.texture||blank,soft:soft?.texture||blank,blurMix:soft?s.blur:0});draw(combine,combined,false);
    if(s.bloom){const bright=target('bright',cw/4,ch/4),horizontal=target('bloomX',cw/4,ch/4);glow=bright;
      set(extract,{src:combined.texture,threshold:s.threshold});draw(extract,bright);
      set(filter,{src:bright.texture,guide:blank,guided:false,mode:0});filter.uniforms.axis.value.set(s.bloomRadius/bright.width,0);draw(filter,horizontal);
      set(filter,{src:horizontal.texture});filter.uniforms.axis.value.set(0,s.bloomRadius/bright.height);draw(filter,glow);
    }
    const output=fieldScale>1?target('faceOutput',w,h,{byte:true}):null;
    const postAA=['FXAA','SMAA','TAA'].includes(s.aa),graded=postAA?target('graded',w,h,{byte:true}):output;
    grade.uniforms.pixel.value.set(1/cw,1/ch);
    set(grade,{src:combined.texture,glow:glow?.texture||blank,bloom:glow?s.bloomAmount:0,contrast:s.contrast,saturation:s.saturation,brightness:s.brightness,gammaValue:s.gamma,temperature:s.temperature,vignette:s.vignette,sharpen:s.sharpen,chroma:s.chroma,dither:s.dither,enabled:s.composition,tone:['Neutral','Linear','ACES Filmic','Reinhard','AgX'].indexOf(s.tone),toneMappingExposure:s.exposure,sampleSpan:cw/w});draw(grade,graded);
    if(s.aa==='FXAA'){fxaa.uniforms.resolution.value.set(1/w,1/h);set(fxaa,{tDiffuse:graded.texture});draw(fxaa,output)}
    if(smaa){smaa.renderToScreen=!output;smaa.render(renderer,output,graded)}
    if(s.aa==='TAA'){const old=target('history'+(frame%2),w,h,{byte:true}),next=target('history'+((frame+1)%2),w,h,{byte:true});
      temporal.uniforms.pixel.value.set(1/w,1/h);set(temporal,{src:graded.texture,history:old.texture,weight:historyValid?s.temporal:0});draw(temporal,next);set(copy,{src:next.texture});draw(copy,output);historyValid=true}
    if(output){
      const field=target('surroundLight',64,64,{byte:true});
      set(scatter,{body:body.texture,fieldScale,spread:T.MathUtils.clamp(s.surroundLight.spread,.08,.55),strength:s.surroundLight.strength});
      draw(scatter,field);
      set(surround,{face:output.texture,field:field.texture,fieldScale});
      draw(surround,null);
    }
    frame++;if(!allocationChanged)return;
    allocationChanged=false;estimate=smaa?w*h*8:0;
    for(const [k,rt] of pool){if(!used.has(k)){rt.dispose();pool.delete(k);continue}
      estimate+=rt.width*rt.height*((rt.texture.type===T.HalfFloatType?8:4)*rt.textures.length*(1+rt.samples)+(rt.depthBuffer?4*Math.max(1,rt.samples):0))}
  }
  return {resize,render,invalidate(){historyValid=false;lastSize=null},metrics(){return {output:w+'×'+h,eyes:s.eyes?ew+'×'+eh:'off',noise:s.volume||s.noise?nw+'×'+nh:'off',mib:estimate/1048576,limited:capRatio<.999}}};
}
