export const clamp=(x,a,b)=>x<a?a:x>b?b:x;
export const lerp=(a,b,t)=>a+(b-a)*t;
export const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
export const rnd=(a=0,b=1)=>a+Math.random()*(b-a);
export const randn=()=>{let u=0;while(!u)u=Math.random();return Math.sqrt(-2*Math.log(u))*Math.cos(6.2831853*Math.random())};
// smooth quasi-random wobble in about [-1,1] (sum of incommensurate sines)
export const wob=(t,s=0)=>Math.sin(t*1.7+s)*.5+Math.sin(t*2.9+s*2.3+1.3)*.3+Math.sin(t*4.3+s*.7+2.1)*.2;
// damped harmonic oscillator: f = natural frequency (Hz), z = damping ratio (<1 overshoots)
export class Spring{
  constructor(x=0,f=3,z=.8){this.x=x;this.v=0;this.t=x;this.f=f;this.z=z}
  step(dt,m=1){
    const w=6.2831853*this.f*m,n=Math.min(12,Math.ceil(dt*w/.5)),h=dt/n;
    for(let i=0;i<n;i++){this.v+=(w*w*(this.t-this.x)-2*this.z*w*this.v)*h;this.x+=this.v*h}
    return this.x;
  }
}
export function hsv(h,s,v){h=(((h%360)+360)%360)/60;const i=Math.floor(h),f=h-i,p=v*(1-s),q=v*(1-s*f),t=v*(1-s*(1-f));return [[v,t,p],[q,v,p],[p,v,t],[p,q,v],[t,p,v],[v,p,q]][i%6]}
export const lin=c=>c.map(x=>Math.pow(x,2.2));
