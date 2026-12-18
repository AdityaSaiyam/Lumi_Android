import * as T from './three.module.js';
import {Spring, clamp, rnd} from './util.js';

function createEye(sign, material, tuning) {
  // Extra rings along the straight cylinder allow it to bend into a smile.
  const radius=.112,halfBody=.145,profile=[];
  for(let i=0;i<=8;i++){
    const a=-Math.PI/2+i*Math.PI/16;
    profile.push(new T.Vector2(radius*Math.cos(a),-halfBody+radius*Math.sin(a)));
  }
  for(let i=1;i<17;i++)profile.push(new T.Vector2(radius,-halfBody+2*halfBody*i/17));
  for(let i=0;i<=8;i++){
    const a=i*Math.PI/16;
    profile.push(new T.Vector2(radius*Math.cos(a),halfBody+radius*Math.sin(a)));
  }
  const geometry = new T.LatheGeometry(profile,28);
  const mesh = new T.Mesh(geometry, material);
  const shape = Object.fromEntries(['width','height','arch','tilt','asym','lift','x','y'].map(name =>
    [name,new Spring(['width','height'].includes(name)?1:0,tuning.expressionHz,tuning.damping)]));
  return {mesh, sign, shape, springs:Object.values(shape), previous:new Float64Array(5).fill(NaN), rest:geometry.attributes.position.array.slice(), normals:geometry.attributes.normal.array.slice()};
}

export function createEyes(root, tuning) {
  const material = new T.MeshPhysicalMaterial({color:0xfff5d9,roughness:.29,emissive:0xffe5ba,emissiveIntensity:.32});
  const eyes = [-1,1].map(s=>createEye(s,material,tuning));
  eyes.forEach(e=>root.add(e.mesh));
  let blinkAt=rnd(...tuning.blinkIntervalSeconds), blinkStart=-4;
  let random=rnd;
  let think=0,orbit=0;
  function update(dt,t,mood,expression,pointer,eyeMotion,intensity,thinking) {
    think+=((thinking?1:0)-think)*(1-Math.exp(-dt/.22));
    if(thinking)orbit+=dt*3.6*think*intensity;
    else orbit=Math.atan2(Math.sin(orbit),Math.cos(orbit))*Math.exp(-dt/.22);
    const k=think*think*(3-2*think),mix=T.MathUtils.lerp;
    if(t>blinkAt){blinkStart=t;blinkAt=t+random(...tuning.blinkIntervalSeconds)*(mood==='Sleepy'?.67:1);}
    const {width,height,arch,angleDegrees,angleOffsetDegrees,lift,asymmetry:asym}=expression;
    for(const {mesh,sign,shape,springs,previous,rest,normals} of eyes){
      shape.width.t=width; shape.height.t=height*(1+sign*asym);
      shape.arch.t=arch; shape.tilt.t=T.MathUtils.degToRad(sign*angleDegrees+angleOffsetDegrees);
      shape.lift.t=lift; shape.asym.t=sign*asym;
      shape.x.t=eyeMotion*pointer.x*tuning.horizontalTravel;
      shape.y.t=eyeMotion*pointer.y*tuning.verticalTravel;
      for(const spring of springs)spring.step(dt);
      let x=sign*.405+shape.x.x, y=.09+shape.lift.x+shape.y.x+shape.asym.x*.19;
      // Thinking: the left eye settles in the middle, the right one circles the rim.
      const a=orbit*k;
      if(sign<0){x=mix(x,0,k);y=mix(y,.05,k);}
      else{const rx=mix(.405,.82,k),ry=mix(.405,.72,k);x=mix(x,rx*Math.cos(a),k);y=mix(y,.05+ry*Math.sin(a),k);}
      const z=.87*Math.sqrt(Math.max(.12,1-(x/1.26)**2-(y/1.13)**2));
      mesh.position.set(x,y,z+.035);
      mesh.rotation.set(-y*.48,x*.52,sign>0?a*k:0,'YXZ');
      const phase=clamp((t-blinkStart-(sign+1)*.009)/(mood==='Sleepy'?tuning.sleepyBlinkSeconds:tuning.blinkSeconds),0,1);
      const shut=Math.sin(Math.PI*Math.pow(phase,.72))**2*intensity;
      const bend=shape.arch.x*(1-k),angle=shape.tilt.x*(1-k);
      const wide=mix(shape.width.x,1,k),tall=mix(shape.height.x,sign<0?1:.85,k);
      // Translation and gaze rotate the mesh without deforming its vertices.
      if(previous[0]===wide&&previous[1]===tall&&previous[2]===angle&&previous[3]===bend&&previous[4]===shut)continue;
      previous[0]=wide;previous[1]=tall;previous[2]=angle;previous[3]=bend;previous[4]=shut;
      const {position,normal}=mesh.geometry.attributes;
      const sin=Math.sin(angle),cos=Math.cos(angle),sx=1+.32*shut,sy=1-.89*shut,sz=1-.42*shut;
      const xx=wide*cos*sx,xy=tall*sin*sx,yx=-wide*sin*sy;
      for(let i=0;i<rest.length;i+=3){
        const a=rest[i]*wide,b=rest[i+1],u=b/.257;
        const lateral=a*cos+b*tall*sin;
        const vertical=-a*sin+b*cos*tall+bend*(.5-u*u)*.19;
        position.array[i]=lateral*sx;
        position.array[i+1]=vertical*sy;
        position.array[i+2]=rest[i+2]*sz;
        // Inverse transpose of the bend Jacobian preserves smooth capsule seams.
        const yy=(cos*tall-2*bend*.19*u/.257)*sy,det=xx*yy-xy*yx;
        normal.array[i]=yy*normals[i]-yx*normals[i+1];
        normal.array[i+1]=-xy*normals[i]+xx*normals[i+1];
        normal.array[i+2]=det*normals[i+2]/sz;
      }
      position.needsUpdate=true;normal.needsUpdate=true;
    }
  }
  function reset(seed){
    let n=seed;
    random=seed===undefined?rnd:(a,b)=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return a+(b-a)*n/4294967296};
    blinkAt=random(...tuning.blinkIntervalSeconds);blinkStart=-4;
    for(const e of eyes)for(const [k,s] of Object.entries(e.shape)){s.x=s.t=['width','height'].includes(k)?1:0;s.v=0}
  }
  return {update,material,reset};
}
